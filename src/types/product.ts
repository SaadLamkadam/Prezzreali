export type Marketplace = 'DE' | 'IT' | 'FR' | 'ES';

/**
 * Availability states (ordered by purchasability):
 * 
 * - available: In stock and ships to Malta ✓
 * - restricted: Limited availability, may have shipping constraints ✓
 * - no_malta_shipping: In stock but won't ship to Malta (show price for transparency only)
 * - hard_unavailable: "Currently unavailable" - no stock on Amazon
 * - not_sold_here: ASIN does not exist in this marketplace ("Looking for something?" page)
 * 
 * CRITICAL RULE: Only 'available' and 'restricted' can be ranked or have affiliate links.
 * All others are informational only.
 */
export type AvailabilityStatus = 
  | 'available' 
  | 'no_malta_shipping' 
  | 'restricted' 
  | 'pending_hydration'
  | 'hard_unavailable'
  | 'not_sold_here';

/**
 * Detection patterns for Amazon page classification.
 * If ANY of these signals are present, classify as not_sold_here immediately.
 */
export const AMAZON_NOT_SOLD_SIGNALS = [
  "Looking for something?",
  "not a functioning page",
  "We're sorry. The Web address you entered",
  "Page Not Found",
  "couldn't find that page",
] as const;

/**
 * Detection patterns for hard unavailable state.
 */
export const AMAZON_HARD_UNAVAILABLE_SIGNALS = [
  "Currently unavailable",
  "We don't know when or if this item will be back in stock",
  "Actualmente no disponible",
  "Actuellement indisponible",
  "Attualmente non disponibile",
  "Derzeit nicht verfügbar",
] as const;

/**
 * Detection patterns for no Malta shipping.
 */
export const AMAZON_NO_MALTA_SHIPPING_SIGNALS = [
  "This item cannot be shipped to your selected delivery location",
  "cannot be delivered to",
  "does not ship to Malta",
  "Delivery to Malta not available",
] as const;

/**
 * Per-field confidence: where did this data come from?
 *  - 'confirmed'      — Amazon explicitly stated the value (parsed verbatim).
 *  - 'inferred'       — We deduced it from the absence of a contradicting signal.
 *                       E.g. shipping €0 because no shipping line was rendered.
 *                       Honest but soft — the UI must hedge claims that depend on it.
 *  - 'estimated'      — Computed from related data (e.g. last-known search price
 *                       used as a fallback for a missing buybox).
 *  - 'missing'        — No source produced a value at all.
 *  - 'stale'          — Last known good value, but past its freshness budget.
 *  - 'checkout-only'  — Amazon shows a delivery date but no postage line on
 *                       the PDP; the real cost only appears at checkout.
 *                       Specific to Maltese cross-border listings (€60+
 *                       postage hidden behind "see at checkout"). UI must
 *                       refuse to claim a delivered total for these rows.
 *  - 'cart-simulated' — Explicitly opt-in cart simulator produced the value.
 *  - 'marketplace-inferred' — Derived from confirmed sibling marketplaces.
 *  - 'weight-tariff-estimated' — Estimated from product weight/category tariff.
 *  - 'crowdsourced-click' — Recent user click-through evidence.
 */
export type DataConfidence =
  | 'confirmed'
  | 'inferred'
  | 'estimated'
  | 'missing'
  | 'stale'
  | 'checkout-only'
  | 'cart-simulated'
  | 'marketplace-inferred'
  | 'weight-tariff-estimated'
  | 'crowdsourced-click';

export type VerificationTier = 'confirmed' | 'inferred' | 'estimated' | 'checkout-only' | 'failed' | 'pending' | 'pa-api-only';

export interface MarketplacePrice {
  marketplace: Marketplace;
  /** Only set if availability is purchasable (available/restricted) */
  basePrice: number | null;
  /** Only set if availability === 'available' or 'restricted' */
  shippingPrice: number | null;
  /** Only computed if availability === 'available' or 'restricted' */
  totalPrice: number | null;
  currency: string;
  availabilityStatus: AvailabilityStatus;
  deliveryEstimate: string | null;
  /** Only generated if purchasable - constructed server-side */
  affiliateUrl: string | null;
  lastChecked: Date;
  /** Raw availability text from Amazon for diagnostics */
  rawAvailabilityText?: string;
  /** True when this row was scraped from search and Malta shipping is not yet known */
  needsHydration?: boolean;

  /** Per-field confidence: where did this data come from? */
  basePriceSource?: DataConfidence;
  shippingPriceSource?: DataConfidence;
  totalPriceSource?: DataConfidence;
  
  /** The strict verification tier for this row's shipping/total price */
  verificationTier?: VerificationTier;

  /** Fallback search/listed price when item price not yet confirmed */
  listedPrice?: number | null;
  /** Whether totalPrice includes estimated values */
  isPartialQuote?: boolean;

  /** Server-computed freshness band, derived from lastChecked at response time. */
  freshnessScore?: 'fresh' | 'ok' | 'stale' | 'expired';
  /** Age of the row in minutes at the moment the API responded. */
  ageMinutes?: number;

  /**
   * Buy-box sold/shipped by Amazon (vs a third-party marketplace seller).
   * true = Amazon-sold (preferred in ranking — predictable Malta shipping),
   * false = named 3rd-party seller, undefined/null = unknown (neutral).
   */
  soldByAmazon?: boolean | null;

  /**
   * INV-PRICE-003: server-computed confidence in [0..100], decays with age
   * and missing verification signals. Display-only — never affects ranking.
   * Absence means a legacy/cached response; treat as "no band" (existing UI).
   */
  confidenceScore?: number;
  confidenceBand?: 'high' | 'medium' | 'low';

  /** Seller name as Amazon shows it ("Sold by ..."). Only populated for offer-listing rows. */
  merchant?: string | null;
  /**
   * Whether the row's seller is Amazon-direct or a third-party marketplace seller.
   * `null` when undetermined (e.g. PDP buy-box rows where we don't extract the seller).
   * UI treats `null` like `undefined` — no badge.
   */
  sellerType?: 'amazon' | 'third_party' | null;
  /**
   * True when a third-party offer is priced implausibly below the rest of the listing
   * (likely scam / decoy / accessory misclassification). UI shows a warning and the
   * row never holds the "Cheapest" badge.
   */
  suspiciousPrice?: boolean;

  /**
   * Set by the hydrator's price-verification guards when a row failed a
   * sanity check (implausible basePrice, implausible delivery time, etc.).
   * UI must render "Reverifying…" with no price/total/CTA for these rows.
   */
  needsReverification?: boolean;
  /** "implausible_delivery_time" when the parsed delivery exceeds 45 days. */
  deliveryVerificationStatus?: 'implausible_delivery_time' | string;
  /** "implausible" when basePrice falls outside [€0.50, €50,000]. */
  basePriceVerificationStatus?: 'implausible' | string;
  /**
   * Canary-derived session confidence for the marketplace at hydration time.
   * "session_suspect" rows are still shown but UI must add a verify-on-amazon caveat.
   */
  sessionConfidence?:
    | 'session_verified'
    | 'session_suspect'
    | 'session_unverified'
    | 'unknown';
  /**
   * Populated when this row's basePrice deviates > 40% from the median of
   * other recent confirmed markets. UI shows a small "Price varies — check
   * Amazon" caveat.
   */
  priceConsistencyWarning?: {
    medianOtherMarkets: number;
    deviationPct: number;
  } | null;
}

export type ProductCategory =
  | 'Electronics'
  | 'Computers'
  | 'Gaming'
  | 'Home & Kitchen'
  | 'Clothing'
  | 'Beauty'
  | 'Sports'
  | 'Health'
  | 'Books'
  | 'Toys'
  | 'Baby'
  | 'Pets'
  | 'Watches'
  | 'Office';

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Electronics',
  'Computers',
  'Gaming',
  'Home & Kitchen',
  'Clothing',
  'Beauty',
  'Sports',
  'Health',
  'Books',
  'Toys',
  'Baby',
  'Pets',
  'Watches',
  'Office',
];

/** Detected from the listing title (refurbished/renewed/used/open-box markers). */
export type ProductCondition = 'new' | 'refurbished' | 'renewed' | 'used' | 'open-box';

export interface Product {
  id: string;
  asin: string;
  canonicalTitle: string;
  canonicalImage: string;
  category: ProductCategory;
  /** Optional — older catalog rows may not carry this; treat undefined as 'new'. */
  condition?: ProductCondition;
  prices: MarketplacePrice[];
  /** Server flag: true when the newest underlying check is >24h old. */
  stale?: boolean;
  /** Server-derived row-level confidence in [0,1]. */
  confidence?: number;
}

export interface AffiliateConfig {
  marketplace: Marketplace;
  affiliateId: string;
  enabled: boolean;
}

export const MARKETPLACE_FLAGS: Record<Marketplace, string> = {
  DE: '🇩🇪',
  IT: '🇮🇹',
  FR: '🇫🇷',
  ES: '🇪🇸',
};

export const MARKETPLACE_NAMES: Record<Marketplace, string> = {
  DE: 'Amazon.de',
  IT: 'Amazon.it',
  FR: 'Amazon.fr',
  ES: 'Amazon.es',
};

export const MARKETPLACE_DOMAINS: Record<Marketplace, string> = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};
