/**
 * Local-dev seed catalog — pure data + safety guards.
 *
 * No Mongo, no network. Imported by:
 *   - seed-local-dev-catalog.js (writes)
 *   - clear-local-dev-catalog.js (reads marker)
 *   - seed-local-dev.test.js (asserts invariants)
 *
 * Safety contract (INV-SEED-001..007):
 *   - dev ASINs are 10-char A–Z 0–9 but use a `B0DEV` prefix so they are
 *     trivially distinguishable from real Amazon ASINs.
 *   - every row uses a non-confirmed shipping source (checkout-only or
 *     dev-seed) so classifyOfferConfidence cannot return CONFIRMED_TOTAL.
 *   - rows include a healthy mix of available / pending / unavailable so
 *     the UI exercises every truth state.
 */

export const SEED_MARKER = Object.freeze({
  source: 'DEV_SEED',
  seeded: true,
  seedVersion: 'local-dev-v1',
});

export const ALLOWED_LOCAL_MONGO_HOSTS = Object.freeze([
  'localhost',
  '127.0.0.1',
  'mongo', // docker-compose service name
  '::1',
]);

export const FORBIDDEN_DB_NAME_PATTERNS = Object.freeze([
  /^(prod|production)$/i,
  /-prod(uction)?$/i,
  /^prezzreali(-prod)?$/i,
  /atlas/i,
]);

export function isSafeLocalMongoUri(uri) {
  if (typeof uri !== 'string' || uri.length === 0) return false;
  // Atlas / SRV-style URIs are always rejected — they are remote by design.
  if (uri.startsWith('mongodb+srv://')) return false;
  if (!uri.startsWith('mongodb://')) return false;
  // Strip credentials before host parsing.
  const withoutScheme = uri.slice('mongodb://'.length);
  const afterAuth = withoutScheme.includes('@')
    ? withoutScheme.slice(withoutScheme.indexOf('@') + 1)
    : withoutScheme;
  // host[:port]/path?query
  const hostSegment = afterAuth.split('/')[0].split('?')[0];
  // Multiple comma-separated hosts (replica set) — every host must be local.
  const hosts = hostSegment.split(',').map((h) => h.split(':')[0]);
  return hosts.every((h) => ALLOWED_LOCAL_MONGO_HOSTS.includes(h));
}

export function isSafeDbName(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  return !FORBIDDEN_DB_NAME_PATTERNS.some((re) => re.test(name));
}

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

// Affiliate URLs use a clearly-labelled dev tag so a stray click never
// counts toward real associate revenue.
const DEV_AFFILIATE_TAG = 'devseed-99';

function affiliateUrl(marketplace, asin) {
  return `https://www.${MARKETPLACE_DOMAINS[marketplace]}/dp/${asin}?tag=${DEV_AFFILIATE_TAG}`;
}

const NOW = () => new Date('2026-05-09T00:00:00.000Z');

/**
 * Build a 4-marketplace price row set with a deterministic mix of states.
 *   pattern[0] → DE, [1] → IT, [2] → FR, [3] → ES
 * Each entry chooses one of:
 *   { kind: 'available', basePrice: number }
 *   { kind: 'pending',   basePrice: number | null }
 *   { kind: 'unavailable' }
 */
function buildPrices(asin, pattern) {
  const marketplaces = ['DE', 'IT', 'FR', 'ES'];
  return marketplaces.map((marketplace, i) => {
    const cell = pattern[i];
    const lastChecked = NOW();
    if (cell.kind === 'unavailable') {
      return {
        marketplace,
        basePrice: null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'no_malta_shipping',
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked,
        needsHydration: false,
        source: 'dev-seed',
        shippingPriceSource: 'dev-seed',
      };
    }
    if (cell.kind === 'pending') {
      return {
        marketplace,
        basePrice: cell.basePrice ?? null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: null,
        affiliateUrl: affiliateUrl(marketplace, asin),
        lastChecked,
        needsHydration: true, // → classifyOfferConfidence: HYDRATION_PENDING
        source: 'dev-seed',
        shippingPriceSource: 'dev-seed',
      };
    }
    // available — base price known, shipping deliberately unconfirmed.
    return {
      marketplace,
      basePrice: cell.basePrice,
      shippingPrice: null,
      totalPrice: null, // never set: rule is totalPrice nullable unless confirmed/cart-simulated
      currency: '€',
      availabilityStatus: 'available',
      deliveryEstimate: null,
      affiliateUrl: affiliateUrl(marketplace, asin),
      lastChecked,
      needsHydration: false,
      source: 'dev-seed',
      shippingPriceSource: 'checkout-only', // → classifyOfferConfidence: DELIVERY_NOT_CONFIRMED
    };
  });
}

export const SEED_PRODUCTS = Object.freeze([
  {
    asin: 'B0DEVIPH15',
    canonicalTitle: 'Dev Seed — iPhone 15 Pro 256GB (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+iPhone',
    category: 'Electronics',
    condition: 'new',
    featured: true,
    sourceQuery: 'iphone',
    prices: buildPrices('B0DEVIPH15', [
      { kind: 'available', basePrice: 1099 },
      { kind: 'available', basePrice: 1129 },
      { kind: 'pending', basePrice: 1145 },
      { kind: 'unavailable' },
    ]),
  },
  {
    asin: 'B0DEVTV001',
    canonicalTitle: 'Dev Seed — 55" QLED Smart TV 4K (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+TV',
    category: 'Electronics',
    condition: 'new',
    featured: true,
    sourceQuery: 'tv',
    prices: buildPrices('B0DEVTV001', [
      { kind: 'available', basePrice: 649 },
      { kind: 'pending', basePrice: 679 },
      { kind: 'available', basePrice: 689 },
      { kind: 'unavailable' },
    ]),
  },
  {
    asin: 'B0DEVHEAD1',
    canonicalTitle: 'Dev Seed — Wireless ANC Headphones (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+Headphones',
    category: 'Electronics',
    condition: 'new',
    featured: false,
    sourceQuery: 'headphones',
    prices: buildPrices('B0DEVHEAD1', [
      { kind: 'available', basePrice: 299 },
      { kind: 'available', basePrice: 309 },
      { kind: 'unavailable' },
      { kind: 'pending', basePrice: 315 },
    ]),
  },
  {
    asin: 'B0DEVCOFF1',
    canonicalTitle: 'Dev Seed — Espresso Coffee Machine (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+Coffee',
    category: 'Home',
    condition: 'new',
    featured: true,
    sourceQuery: 'coffee machine',
    prices: buildPrices('B0DEVCOFF1', [
      { kind: 'available', basePrice: 449 },
      { kind: 'pending', basePrice: null },
      { kind: 'available', basePrice: 469 },
      { kind: 'available', basePrice: 459 },
    ]),
  },
  {
    asin: 'B0DEVSHAV1',
    canonicalTitle: 'Dev Seed — Electric Shaver Series 9 (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+Shaver',
    category: 'Beauty',
    condition: 'new',
    featured: false,
    sourceQuery: 'shaver',
    prices: buildPrices('B0DEVSHAV1', [
      { kind: 'pending', basePrice: 199 },
      { kind: 'available', basePrice: 189 },
      { kind: 'available', basePrice: 195 },
      { kind: 'unavailable' },
    ]),
  },
  {
    asin: 'B0DEVCONS1',
    canonicalTitle: 'Dev Seed — Game Console Pro 1TB (LOCAL DEV ONLY)',
    canonicalImage: 'https://placehold.co/400x400/png?text=Dev+Seed+Console',
    category: 'Gaming',
    condition: 'new',
    featured: true,
    sourceQuery: 'console',
    prices: buildPrices('B0DEVCONS1', [
      { kind: 'available', basePrice: 549 },
      { kind: 'available', basePrice: 559 },
      { kind: 'pending', basePrice: 569 },
      { kind: 'available', basePrice: 555 },
    ]),
  },
]);
