import type { MarketplacePrice, AvailabilityStatus, Product } from '@/types/product';

/**
 * Coerces a Date or ISO string into a Date.
 * Returns null for unparseable inputs so callers don't have to try/catch.
 */
export function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatTime(value: Date | string | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

// Map our currency glyphs to ISO 4217 codes for Intl.NumberFormat.
const CURRENCY_CODE: Record<string, string> = { '€': 'EUR', '£': 'GBP', '$': 'USD' };

/**
 * Format a price for display using the user's locale conventions.
 * Falls back to the legacy `${symbol}${value}` form on environments without Intl.
 *
 * `locale` is BCP-47 ("fr-FR", "de-DE", "en-GB"). Pass undefined to use browser default.
 */
export function formatPrice(
  price: number | null | undefined,
  currency: string,
  locale?: string
): string {
  if (price === null || price === undefined) return '—';
  const code = CURRENCY_CODE[currency] || 'EUR';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(price);
  } catch {
    return `${currency}${price.toFixed(2)}`;
  }
}

const PURCHASABLE_STATUSES: AvailabilityStatus[] = ['available', 'restricted'];

function hasConfirmedMaltaDelivery(price: MarketplacePrice): boolean {
  const shippingSource = price.shippingPriceSource || price.verificationTier;
  const hasTrustedShippingSource =
    shippingSource === undefined ||
    shippingSource === 'confirmed' ||
    shippingSource === 'cart-simulated';

  return (
    PURCHASABLE_STATUSES.includes(price.availabilityStatus) &&
    !price.needsHydration &&
    typeof price.shippingPrice === 'number' &&
    typeof price.totalPrice === 'number' &&
    hasTrustedShippingSource
  );
}

/**
 * Returns the cheapest marketplace that actually delivers to Malta.
 * Skips items that are out of stock, not sold in that marketplace,
 * or won't ship to Malta.
 */
// TRUTH_REGISTRY I7 / R-001: outlier guard. The scraper occasionally
// extracts a wildly-low price from the wrong DOM node (e.g. an accessory
// listing on the same page) — see B0BDJ6QBTL AirPods 3 at €11.95 against
// a real ~€140 market price. When one candidate is < 1/OUTLIER_RATIO of
// the median of the others, treat it as scrape noise and exclude it from
// "cheapest" claims rather than rank it as the deal.
const OUTLIER_RATIO = 4;

// V1 base-price outlier band — tighter than the confirmed-total guard above.
// For the SAME ASIN across EU marketplaces, a base price below 0.4x or above
// 2.5x the median of its siblings is almost always a wrong-DOM-node scrape
// (an accessory/coupon/installment value), not a real cross-border deal.
// "Better tight than false": we'd rather suppress a real-but-cheap outlier
// (it still shows in the per-marketplace rows) than headline a fake price.
const BASE_OUTLIER_RATIO = 2.5;
const STALE_MINUTES = 1440; // 24h — matches the product page's freshness warning

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function medianOfTotals(rows: MarketplacePrice[]): number | null {
  return medianOf(rows.map((r) => r.totalPrice).filter((v): v is number => typeof v === 'number'));
}

function medianOfBase(rows: MarketplacePrice[]): number | null {
  return medianOf(rows.map((r) => r.basePrice).filter((v): v is number => typeof v === 'number'));
}

// A row is "fresh enough" to be the headline cheapest. Unknown freshness is
// treated as fresh (don't penalise rows the server didn't annotate).
function isFreshEnough(price: MarketplacePrice): boolean {
  if (price.freshnessScore === 'stale' || price.freshnessScore === 'expired') return false;
  if (typeof price.ageMinutes === 'number') return price.ageMinutes <= STALE_MINUTES;
  return true;
}

export function findCheapestAvailable(prices: MarketplacePrice[]): MarketplacePrice | null {
  // V2 path: confirmed total price (shipping confirmed)
  const confirmed = prices.filter(hasConfirmedMaltaDelivery);
  if (confirmed.length > 0) {
    if (confirmed.length < 3) {
      return confirmed.reduce((min, p) => (p.totalPrice! < min.totalPrice!) ? p : min);
    }
    const filtered = confirmed.filter((candidate) => {
      const others = confirmed.filter((p) => p !== candidate);
      const med = medianOfTotals(others);
      if (med === null || med === 0) return true;
      return candidate.totalPrice! >= med / OUTLIER_RATIO;
    });
    const pool = filtered.length > 0 ? filtered : confirmed;
    return pool.reduce((min, p) => (p.totalPrice! < min.totalPrice!) ? p : min);
  }

  // V1 path: base price only (no shipping confirmation available)
  let basePriceRows = prices.filter(hasUsableBasePrice);
  if (basePriceRows.length === 0) return null;

  // Tight outlier guard: never headline a base price far from its siblings.
  if (basePriceRows.length >= 2) {
    const guarded = basePriceRows.filter((candidate) => {
      const others = basePriceRows.filter((p) => p !== candidate);
      const med = medianOfBase(others);
      if (med === null || med === 0) return true;
      return candidate.basePrice! >= med / BASE_OUTLIER_RATIO
        && candidate.basePrice! <= med * BASE_OUTLIER_RATIO;
    });
    if (guarded.length > 0) basePriceRows = guarded;
  }

  // Amazon choice first: a third-party seller almost always has higher, less
  // predictable Malta shipping, so a marginally-cheaper 3rd-party item often
  // costs more delivered. When any marketplace's buy-box is Amazon-sold, only
  // those are eligible to headline; otherwise fall back to all.
  const amazonSold = basePriceRows.filter((p) => p.soldByAmazon === true);
  if (amazonSold.length > 0) basePriceRows = amazonSold;

  // Prefer fresh rows as the "cheapest" claim; fall back to all so a product
  // with only stale prices still shows something (behind its freshness badge).
  const fresh = basePriceRows.filter(isFreshEnough);
  const pool = fresh.length > 0 ? fresh : basePriceRows;
  return pool.reduce((min, p) => (p.basePrice! < min.basePrice!) ? p : min);
}

/**
 * Returns the price spread between the cheapest and most expensive
 * purchasable marketplace. Used to highlight "biggest savings" deals.
 * Returns null if there's only one purchasable option, or currencies mismatch.
 */
export function findPriceSpread(prices: MarketplacePrice[]): {
  cheapest: MarketplacePrice;
  worst: MarketplacePrice;
  savings: number;
} | null {
  // V2: use confirmed total prices; V1: fall back to base prices
  const confirmed = prices.filter(hasConfirmedMaltaDelivery);
  if (confirmed.length >= 2) {
    const cheapest = confirmed.reduce((min, p) => (p.totalPrice! < min.totalPrice!) ? p : min);
    const worst = confirmed.reduce((max, p) => (p.totalPrice! > max.totalPrice!) ? p : max);
    if (cheapest.currency !== worst.currency) return null;
    return { cheapest, worst, savings: worst.totalPrice! - cheapest.totalPrice! };
  }

  // V1: base price spread
  const basePriceRows = prices.filter(hasUsableBasePrice);
  if (basePriceRows.length < 2) return null;
  const cheapest = basePriceRows.reduce((min, p) => (p.basePrice! < min.basePrice!) ? p : min);
  const worst = basePriceRows.reduce((max, p) => (p.basePrice! > max.basePrice!) ? p : max);
  if (cheapest.currency !== worst.currency) return null;
  const savings = worst.basePrice! - cheapest.basePrice!;
  if (savings <= 0) return null;
  return { cheapest, worst, savings };
}

/**
 * Progressive-paint companion to findCheapestAvailable. Returns the
 * lowest *base price* across rows that have a price but whose Malta
 * shipping is still being verified. The UI uses this to render a
 * "from €X" preview while the user waits for the full delivered total.
 *
 * Honesty rule: we only consider rows where the marketplace looked
 * available in the search result (status 'available') — otherwise we'd
 * be showing the user a base price for a row that isn't actually
 * purchasable for them.
 */
export function findCheapestPending(prices: MarketplacePrice[]): MarketplacePrice | null {
  const candidates = prices.filter(
    (p) =>
      typeof p.basePrice === 'number' &&
      (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted') &&
      // No need to show "from" if the row is already fully confirmed —
      // findCheapestAvailable handles that case.
      !hasConfirmedMaltaDelivery(p),
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((min, p) => (p.basePrice! < min.basePrice!) ? p : min);
}

/**
 * V1: A row has a usable base price if it has a numeric basePrice and
 * is in a purchasable availability status. Does not require shipping confirmation.
 * Used for affiliate links and card display in V1 (base-price-only mode).
 */
export function hasUsableBasePrice(price: MarketplacePrice): boolean {
  return (
    PURCHASABLE_STATUSES.includes(price.availabilityStatus) &&
    !price.needsHydration &&
    typeof price.basePrice === 'number' &&
    price.basePrice > 0
  );
}

export function canHaveAffiliateLink(price: MarketplacePrice): boolean {
  // V1: affiliate links work for any row with a usable base price.
  // We earn commission on clicks, not on confirmed delivery.
  // V2: restrict to hasConfirmedMaltaDelivery when totalPrice is available.
  return hasUsableBasePrice(price);
}

export function shouldShowBasePrice(price: MarketplacePrice): boolean {
  return (
    PURCHASABLE_STATUSES.includes(price.availabilityStatus) ||
    price.availabilityStatus === 'no_malta_shipping'
  );
}

export function getStatusCategory(
  status: AvailabilityStatus
): 'purchasable' | 'informational' | 'unavailable' {
  if (PURCHASABLE_STATUSES.includes(status)) return 'purchasable';
  if (status === 'no_malta_shipping') return 'informational';
  if (status === 'pending_hydration') return 'informational';
  return 'unavailable';
}

export function hasMaltaDelivery(product: Product): boolean {
  // V1: returns true if any price row has usable base price (for affiliate links)
  return product.prices.some(p => hasConfirmedMaltaDelivery(p) || hasUsableBasePrice(p));
}

/**
 * Canonical freshness labels per CLAUDE.md UX Copy Rules.
 * ageMinutes is the number of minutes since the price was last checked.
 */
export function formatFreshnessLabel(ageMinutes: number | undefined | null): string {
  if (ageMinutes == null) return 'Price age unknown';
  if (ageMinutes < 30) return 'Just updated';
  if (ageMinutes < 180) return 'Updated recently';
  if (ageMinutes < 720) return 'May be outdated';
  return 'Outdated — click to recheck';
}

/**
 * Returns a short price-type label for UI display.
 * Uses the V1 truth contract: only show "Confirmed total" when shippingPriceSource
 * is 'confirmed' or 'cart-simulated'.
 */
export function formatPriceTypeLabel(price: MarketplacePrice): string {
  const confirmed = price.shippingPriceSource === 'confirmed' || price.shippingPriceSource === 'cart-simulated';
  if (confirmed && price.totalPrice != null) return 'Confirmed total';
  if (price.shippingPrice != null) return 'Estimated total';
  return 'Listed price';
}

/**
 * Humanize a stored category for display. The catalog uses a granular scheme
 * with camelCase keys (CoffeeMachines, SmartHome, HealthDevices…); split those
 * into words so the UI never shows "CoffeeMachines". A handful of keys need an
 * explicit label where naive splitting would read wrong.
 */
const CATEGORY_LABEL_OVERRIDES: Record<string, string> = {
  'Home & Kitchen': 'Home & Kitchen',
  TVs: 'TVs',
  SmartHome: 'Smart Home',
  CoffeeMachines: 'Coffee Machines',
  HealthDevices: 'Health Devices',
  PersonalCare: 'Personal Care',
  AirConditioning: 'Air Conditioning',
  AirPurifiers: 'Air Purifiers',
  PowerTools: 'Power Tools',
  HomeAppliances: 'Home Appliances',
};

export function formatCategoryLabel(category: string | null | undefined): string {
  if (!category) return '';
  if (CATEGORY_LABEL_OVERRIDES[category]) return CATEGORY_LABEL_OVERRIDES[category];
  return category.replace(/([a-z])([A-Z])/g, '$1 $2');
}
