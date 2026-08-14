/**
 * Regression tests for pagination on the search router.
 *
 * The bug these guard against: the main /api/search route used to ignore
 * `cursor` and `offset` entirely, so callers got the same first page back
 * forever with `nextCursor: "5:next"` regenerated on every request. The
 * cursor parser is now shared with /expand and exercised here directly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageProducts,
  parseOffsetFromQuery,
  relevanceScore,
  validateQuery,
  validateLimit,
  validateCursor,
  validateMarketplaces,
  normalizeProductForResponse,
  buildSearchStatusSnapshot,
  computeVerificationTier,
} from './search.js';

function makeProducts(count) {
  return Array.from({ length: count }, (_, i) => ({
    asin: `B0TEST${String(i).padStart(4, '0')}`,
    canonicalTitle: `Test product ${i}`,
    prices: [],
  }));
}

function makeProductWithPrices(prices) {
  return {
    asin: 'B0TEST0000',
    canonicalTitle: 'Test product',
    prices,
  };
}

test('parseOffsetFromQuery extracts numeric prefix from "<offset>:next" cursor', () => {
  assert.equal(parseOffsetFromQuery({ cursor: '5:next' }), 5);
  assert.equal(parseOffsetFromQuery({ cursor: '0:next' }), 0);
  assert.equal(parseOffsetFromQuery({ cursor: '47:next' }), 47);
});

test('parseOffsetFromQuery accepts bare numeric cursor (no suffix)', () => {
  assert.equal(parseOffsetFromQuery({ cursor: '10' }), 10);
});

test('parseOffsetFromQuery falls back to offset query param when cursor missing', () => {
  assert.equal(parseOffsetFromQuery({ offset: '5' }), 5);
  assert.equal(parseOffsetFromQuery({ offset: 12 }), 12);
});

test('parseOffsetFromQuery rejects garbage and negatives, returning 0', () => {
  assert.equal(parseOffsetFromQuery({}), 0);
  assert.equal(parseOffsetFromQuery({ cursor: '' }), 0);
  assert.equal(parseOffsetFromQuery({ cursor: 'abc' }), 0);
  assert.equal(parseOffsetFromQuery({ cursor: '-5:next' }), 0);
  assert.equal(parseOffsetFromQuery({ offset: 'NaN' }), 0);
});

test('pageProducts(offset=0) returns the first 6 ASINs and nextCursor "6:next"', () => {
  // Default page size is 6 — 3-up grid on desktop, 2-up on tablet,
  // no awkward orphan row.
  const products = makeProducts(18);
  const result = pageProducts(products, 0);

  assert.equal(result.products.length, 6);
  assert.deepEqual(
    result.products.map((p) => p.asin),
    ['B0TEST0000', 'B0TEST0001', 'B0TEST0002', 'B0TEST0003', 'B0TEST0004', 'B0TEST0005']
  );
  assert.equal(result.pagination.hasMore, true);
  assert.equal(result.pagination.nextCursor, '6:next');
  assert.equal(result.pagination.totalCandidates, 18);
});

test('pageProducts reports marketplace-slot hydration metrics, not product count', () => {
  const result = pageProducts([
    makeProductWithPrices([
      { marketplace: 'DE', needsHydration: false },
      { marketplace: 'IT', needsHydration: true },
      { marketplace: 'FR', needsHydration: true },
      { marketplace: 'ES', needsHydration: false },
    ]),
  ]);

  assert.equal(result.products.length, 1);
  assert.equal(result.pagination.totalMarketplaceSlots, 4);
  assert.equal(result.pagination.hydratedCount, 2);
  assert.equal(result.pagination.pendingCount, 2);
});

test('buildSearchStatusSnapshot returns the same filtered hydration cursor used by status and stream', async () => {
  const cachedAt = new Date();
  const latestChecked = new Date(cachedAt.getTime() + 1000);
  const db = {
    collection(name) {
      if (name === 'search_cache') {
        return {
          findOne: async () => ({
            query: 'iphone',
            cachedAt,
            version: 4,
            scrapedPages: 3,
            products: [
              { asin: 'B0SNAP0001', canonicalTitle: 'Apple iPhone', sourceRank: 0 },
            ],
          }),
        };
      }
      if (name === 'products') {
        return {
          find() {
            return {
              toArray: async () => [{
                asin: 'B0SNAP0001',
                canonicalTitle: 'Apple iPhone',
                prices: [
                  {
                    marketplace: 'DE',
                    basePrice: 900,
                    shippingPrice: 10,
                    totalPrice: 910,
                    needsHydration: false,
                    availabilityStatus: 'available',
                    lastChecked: latestChecked,
                  },
                  {
                    marketplace: 'IT',
                    basePrice: 920,
                    shippingPrice: null,
                    totalPrice: null,
                    needsHydration: true,
                    availabilityStatus: 'available',
                    lastChecked: cachedAt,
                  },
                  {
                    marketplace: 'FR',
                    basePrice: 930,
                    shippingPrice: 12,
                    totalPrice: 942,
                    needsHydration: false,
                    availabilityStatus: 'available',
                    lastChecked: cachedAt,
                  },
                ],
              }],
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const snapshot = await buildSearchStatusSnapshot(db, 'iphone', {
    offset: 0,
    limit: 12,
    marketplaces: ['DE', 'IT'],
  });

  assert.equal(snapshot.cached, true);
  assert.equal(snapshot.query, 'iphone');
  assert.equal(snapshot.pendingCount, 1);
  assert.equal(snapshot.hydratedCount, 1);
  assert.equal(snapshot.totalMarketplaceSlots, 2);
  assert.equal(snapshot.lastUpdated, latestChecked.toISOString());
});

test('pageProducts(offset=6) returns ASINs 6-11 and nextCursor "12:next" — the load-more hostage bug', () => {
  const products = makeProducts(18);
  const page1 = pageProducts(products, 0);
  const page2 = pageProducts(products, 6);

  // The original bug: page 2 was identical to page 1.
  assert.notDeepEqual(
    page2.products.map((p) => p.asin),
    page1.products.map((p) => p.asin),
    'page 2 must not return the same ASINs as page 1'
  );

  assert.deepEqual(
    page2.products.map((p) => p.asin),
    ['B0TEST0006', 'B0TEST0007', 'B0TEST0008', 'B0TEST0009', 'B0TEST0010', 'B0TEST0011']
  );
  assert.equal(page2.pagination.nextCursor, '12:next');
});

test('pageProducts advances cursor across the entire candidate set', () => {
  const products = makeProducts(18);
  const seen = new Set();
  let cursor = '0:next';
  let safety = 10;

  while (cursor && safety-- > 0) {
    const offset = parseOffsetFromQuery({ cursor });
    const page = pageProducts(products, offset);
    for (const p of page.products) {
      assert.ok(!seen.has(p.asin), `duplicate ASIN ${p.asin} returned across pages`);
      seen.add(p.asin);
    }
    cursor = page.pagination.hasMore ? page.pagination.nextCursor : null;
  }

  assert.equal(seen.size, 18, 'every candidate must be reachable via the cursor chain');
});

test('pageProducts caps hasMore correctly when no scraping budget remains', () => {
  const products = makeProducts(6);
  const result = pageProducts(products, 0, { scrapedPages: 5 });
  // 6 products, page size 6 → no more cached AND scrape budget exhausted.
  assert.equal(result.pagination.hasMore, false);
  assert.equal(result.pagination.nextCursor, undefined);
});

test('pageProducts returns hasMore=false when candidates exactly fill the page (no lazy scraping)', () => {
  const products = makeProducts(6);
  const result = pageProducts(products, 0, { scrapedPages: 1 });
  // Lazy scraping was removed — hasMore is strictly driven by candidate overflow.
  assert.equal(result.pagination.hasMore, false);
  assert.equal(result.pagination.nextCursor, undefined);
});

// ---------------------------------------------------------------------------
// Relevance ranking — accessory + condition guards
// ---------------------------------------------------------------------------

const APPLE_IPHONE_15 = { canonicalTitle: 'Apple iPhone 15 (128GB) - Black' };
const ANKER_IPHONE_CHARGER = { canonicalTitle: 'Anker iPhone Charger Fast Charge GAN 50W' };
const APPLE_IPHONE_14_REFURB = { canonicalTitle: 'Apple iPhone 14, 128GB, Midnight (Refurbished)' };
const SPIGEN_IPHONE_CASE = { canonicalTitle: 'Spigen Tough Armor iPhone 15 Case' };
const APPLE_IPHONE_15_PRO = { canonicalTitle: 'Apple iPhone 15 Pro Max 256GB Natural Titanium' };

test('iPhone search ranks Apple phone above Anker accessory (the showstopper bug)', () => {
  const apple = relevanceScore(APPLE_IPHONE_15, 'iphone');
  const anker = relevanceScore(ANKER_IPHONE_CHARGER, 'iphone');
  assert.ok(
    apple > anker,
    `Apple iPhone (score ${apple}) must outrank Anker iPhone Charger (score ${anker})`
  );
});

test('iPhone search ranks Apple phone above Spigen iPhone case', () => {
  const apple = relevanceScore(APPLE_IPHONE_15, 'iphone');
  const spigen = relevanceScore(SPIGEN_IPHONE_CASE, 'iphone');
  assert.ok(
    apple > spigen,
    `Apple iPhone (score ${apple}) must outrank Spigen iPhone Case (score ${spigen})`
  );
});

test('iPhone search ranks new unit above refurbished unit', () => {
  const fresh = relevanceScore(APPLE_IPHONE_15, 'iphone');
  const refurb = relevanceScore(APPLE_IPHONE_14_REFURB, 'iphone');
  assert.ok(
    fresh > refurb,
    `New iPhone (score ${fresh}) must outrank Refurbished iPhone (score ${refurb})`
  );
});

test('refurb-explicit query keeps refurbished competitive', () => {
  const fresh = relevanceScore(APPLE_IPHONE_15, 'iphone refurbished');
  const refurb = relevanceScore(APPLE_IPHONE_14_REFURB, 'iphone refurbished');
  // When the user explicitly types "refurbished", the refurb listing should
  // not be penalised.
  assert.ok(refurb >= fresh - 50, `Refurb (${refurb}) should not be penalised vs new (${fresh}) when user opts in`);
});

test('charger-explicit query keeps the charger result competitive', () => {
  const phone = relevanceScore(APPLE_IPHONE_15, 'iphone charger');
  const charger = relevanceScore(ANKER_IPHONE_CHARGER, 'iphone charger');
  assert.ok(
    charger > phone,
    `When user types "iphone charger", the Anker charger (${charger}) must outrank the Apple iPhone (${phone})`
  );
});

// ---------------------------------------------------------------------------
// Beauty-brand allowlist regression
//
// A query for a known beauty brand (e.g. "medicube") shouldn't punish results
// that happen to contain words like "case" or "cover" — those legitimately
// appear in skincare product names ("ampoule case of 4", "skin protector
// serum"). Without the allowlist bypass, the iPhone-defaults accessory
// penalty fires and buries the actual product the user typed.
// ---------------------------------------------------------------------------

const MEDICUBE_AMPOULE_CASE = { canonicalTitle: 'Medicube Zero Pore Pad Ampoule Case of 4' };
const MEDICUBE_SERUM = { canonicalTitle: 'Medicube Niacinamide Brightening Serum 30ml' };
const RANDOM_PHONE_CASE = { canonicalTitle: 'Spigen Tough Armor iPhone 15 Case' };
const PS5_CONSOLE = { canonicalTitle: 'Sony PlayStation 5 Console Slim Disc Edition' };
const PS5_CONTROLLER = { canonicalTitle: 'Sony DualSense Wireless Controller for PlayStation 5' };
const PS5_HEADSET = { canonicalTitle: 'PULSE 3D Wireless Headset for PS5' };

test('beauty-brand query: "medicube" does NOT penalise titles with "case"', () => {
  const ampouleCase = relevanceScore(MEDICUBE_AMPOULE_CASE, 'medicube');
  const serum = relevanceScore(MEDICUBE_SERUM, 'medicube');
  // Both should be highly positive; without the bypass, ampouleCase would
  // be ~−800 and rank below the serum by a large margin. With the bypass,
  // they should be in the same neighbourhood.
  assert.ok(ampouleCase > 0, `Medicube ampoule case (${ampouleCase}) should not be deeply negative`);
  assert.ok(
    Math.abs(ampouleCase - serum) < 800,
    `With beauty bypass, ampoule case (${ampouleCase}) and serum (${serum}) should be within accessory-penalty range of each other`
  );
});

test('beauty-brand bypass does NOT leak across queries — non-beauty query still penalises "case"', () => {
  // A search like "phone" or "tech" should still apply the accessory penalty
  // to phone cases, since the user didn't type a beauty brand.
  const tech = relevanceScore(RANDOM_PHONE_CASE, 'phone');
  assert.ok(tech < 0, `For a non-beauty query, an iPhone-case listing (${tech}) should still be penalised`);
});

test('full Sort: iPhone search produces phones-first, accessories-last order', () => {
  const products = [
    ANKER_IPHONE_CHARGER,
    SPIGEN_IPHONE_CASE,
    APPLE_IPHONE_15_PRO,
    APPLE_IPHONE_14_REFURB,
    APPLE_IPHONE_15,
  ];
  const sorted = [...products].sort((a, b) => relevanceScore(b, 'iphone') - relevanceScore(a, 'iphone'));
  const titles = sorted.map((p) => p.canonicalTitle);

  // Both real Apple iPhones must precede the Anker charger and Spigen case.
  const idxApple15 = titles.indexOf(APPLE_IPHONE_15.canonicalTitle);
  const idxApple15Pro = titles.indexOf(APPLE_IPHONE_15_PRO.canonicalTitle);
  const idxAnker = titles.indexOf(ANKER_IPHONE_CHARGER.canonicalTitle);
  const idxSpigen = titles.indexOf(SPIGEN_IPHONE_CASE.canonicalTitle);

  assert.ok(idxApple15 < idxAnker && idxApple15 < idxSpigen, 'Apple iPhone 15 must precede accessories');
  assert.ok(idxApple15Pro < idxAnker && idxApple15Pro < idxSpigen, 'Apple iPhone 15 Pro must precede accessories');
});

test('PS5 search ranks the console ahead of accessories', () => {
  const products = [PS5_CONTROLLER, PS5_HEADSET, PS5_CONSOLE];
  const sorted = [...products].sort((a, b) => relevanceScore(b, 'ps5') - relevanceScore(a, 'ps5'));

  assert.equal(sorted[0].canonicalTitle, PS5_CONSOLE.canonicalTitle);
});

test('PS5 controller query keeps controller accessories competitive', () => {
  const controller = relevanceScore(PS5_CONTROLLER, 'ps5 controller');
  const console = relevanceScore(PS5_CONSOLE, 'ps5 controller');

  assert.ok(controller > console, `Controller query should rank controller (${controller}) above console (${console})`);
});

// ---------------------------------------------------------------------------
// Input validation — guards against scrape-budget burn from junk traffic
// ---------------------------------------------------------------------------

test('validateQuery rejects undefined / empty / whitespace', () => {
  assert.equal(validateQuery(undefined).ok, false);
  assert.equal(validateQuery('').ok, false);
  assert.equal(validateQuery('   ').ok, false);
});

test('validateQuery rejects single-char queries (the q="a" repro)', () => {
  assert.equal(validateQuery('a').ok, false);
  assert.equal(validateQuery(' a ').ok, false);
});

test('validateQuery rejects emoji-only / pure-symbol queries (the q="emoji" repro)', () => {
  assert.equal(validateQuery('🎧').ok, false);
  assert.equal(validateQuery('🎧🎧').ok, false);
  assert.equal(validateQuery('!!').ok, false);
  assert.equal(validateQuery('---').ok, false);
});

test('validateQuery rejects HTML markup (the <script> injection repro)', () => {
  const r = validateQuery('<script>alert(1)</script>');
  assert.equal(r.ok, false);
  assert.match(r.error, /HTML/);
});

test('validateQuery accepts real product names with hyphens, accents and digits', () => {
  assert.equal(validateQuery('iphone').ok, true);
  assert.equal(validateQuery('iphone 15').ok, true);
  assert.equal(validateQuery('macbook-air').ok, true);
  assert.equal(validateQuery('café').ok, true);
  assert.equal(validateQuery('a1').ok, true);
  assert.equal(validateQuery('  iphone  ').q, 'iphone');
});

test('validateQuery rejects absurdly long inputs', () => {
  const long = 'a'.repeat(201);
  assert.equal(validateQuery(long).ok, false);
});

test('validateLimit defaults to 6 when absent / empty', () => {
  assert.deepEqual(validateLimit(undefined), { ok: true, limit: 6 });
  assert.deepEqual(validateLimit(''), { ok: true, limit: 6 });
});

test('validateLimit rejects 0, negatives, decimals, junk (the limit=0 / -5 repros)', () => {
  assert.equal(validateLimit('0').ok, false);
  assert.equal(validateLimit('-5').ok, false);
  assert.equal(validateLimit('5.5').ok, false);
  assert.equal(validateLimit('abc').ok, false);
});

test('validateLimit rejects values above the documented max (the limit=99999 repro)', () => {
  assert.equal(validateLimit('99999').ok, false);
  assert.equal(validateLimit('51').ok, false);
  assert.deepEqual(validateLimit('50'), { ok: true, limit: 50 });
});

test('validateLimit accepts mid-range values', () => {
  assert.deepEqual(validateLimit('1'), { ok: true, limit: 1 });
  assert.deepEqual(validateLimit('20'), { ok: true, limit: 20 });
});

test('validateCursor accepts the canonical "<offset>:next" form', () => {
  assert.deepEqual(validateCursor('5:next'), { ok: true, offset: 5 });
  assert.deepEqual(validateCursor('0:next'), { ok: true, offset: 0 });
  assert.deepEqual(validateCursor('100:next'), { ok: true, offset: 100 });
});

test('validateCursor accepts a bare numeric offset', () => {
  assert.deepEqual(validateCursor('20'), { ok: true, offset: 20 });
});

test('validateCursor treats absent cursor as offset 0', () => {
  assert.deepEqual(validateCursor(undefined), { ok: true, offset: 0 });
  assert.deepEqual(validateCursor(''), { ok: true, offset: 0 });
});

test('validateCursor rejects malformed cursors', () => {
  assert.equal(validateCursor('abc').ok, false);
  assert.equal(validateCursor('-5:next').ok, false);
  assert.equal(validateCursor('5:bad').ok, false);
  assert.equal(validateCursor('5:next:extra').ok, false);
  assert.equal(validateCursor('99999999').ok, false);
});

test('validateMarketplaces accepts tracked marketplace masks', () => {
  assert.deepEqual(validateMarketplaces(undefined), { ok: true, marketplaces: ['DE', 'IT', 'FR', 'ES'] });
  assert.deepEqual(validateMarketplaces('de,it,DE'), { ok: true, marketplaces: ['DE', 'IT'] });
});

test('validateMarketplaces rejects unknown marketplace masks', () => {
  assert.equal(validateMarketplaces('UK').ok, false);
  assert.equal(validateMarketplaces('DE,,UK').ok, false);
  assert.equal(validateMarketplaces(['DE']).ok, false);
});

test('normalizeProductForResponse guarantees route response contract', () => {
  const product = normalizeProductForResponse({
    _id: { toString: () => 'mongo-id' },
    asin: 'b0test1234',
    title: 'Test Product',
    prices: [{
      marketplace: 'DE',
      basePrice: 10,
      shippingPrice: 2,
      currency: '€',
      availabilityStatus: 'available',
      shippingPriceSource: 'confirmed',
      lastChecked: '2026-04-30T09:30:00Z',
    }],
  }, new Date('2026-04-30T10:00:00Z'));

  assert.equal(product.id, 'mongo-id');
  assert.equal(product.asin, 'B0TEST1234');
  assert.equal(product.canonicalTitle, 'Test Product');
  assert.equal(product.prices[0].totalPrice, 12);
  assert.equal(product.confidence, 1);
  assert.equal(product.stale, false);
  assert.equal(product.lastVerified.toISOString(), '2026-04-30T09:30:00.000Z');
});

test('pageProducts honours opts.limit (so ?limit=20 returns 20 items, not 5)', () => {
  const products = Array.from({ length: 50 }, (_, i) => ({ asin: `A${i}` }));
  const result = pageProducts(products, 0, { limit: 20 });
  assert.equal(result.products.length, 20);
  assert.equal(result.pagination.nextCursor, '20:next');
  assert.equal(result.pagination.pageSize, 20);
});

test('normalizeProductForResponse: availabilityStatus is never "available" when basePrice is null (non-pending)', () => {
  // Regression guard for Anti-Fake-Green bug: a hydrated product with no
  // price must not surface as available.
  const product = makeProductWithPrices([
    {
      marketplace: 'DE',
      basePrice: null,
      basePriceSource: 'missing',
      shippingPrice: null,
      totalPrice: null,
      currency: '€',
      availabilityStatus: 'available',
      needsHydration: false,
      lastChecked: new Date(),
    },
  ]);
  const result = normalizeProductForResponse(product);
  // Product may be filtered entirely or must not expose availabilityStatus: 'available'
  if (result !== null) {
    const price = result.prices.find((p) => p.marketplace === 'DE');
    if (price) {
      assert.notEqual(price.availabilityStatus, 'available',
        'a non-pending row with basePrice null must not have availabilityStatus "available"');
    }
  }
});

test('normalizeProductForResponse: pending hydration row with basePrice null may keep availabilityStatus "available"', () => {
  const product = makeProductWithPrices([
    {
      marketplace: 'DE',
      basePrice: null,
      shippingPrice: null,
      totalPrice: null,
      currency: '€',
      availabilityStatus: 'available',
      needsHydration: true,
      lastChecked: new Date(),
    },
  ]);
  const result = normalizeProductForResponse(product);
  if (result !== null) {
    const price = result.prices.find((p) => p.marketplace === 'DE');
    if (price) {
      assert.equal(price.availabilityStatus, 'available',
        'pending hydration row must keep availabilityStatus "available"');
    }
  }
});

test('pageProducts(limit=50) returns up to 50, advancing cursor by 50', () => {
  const products = Array.from({ length: 200 }, (_, i) => ({ asin: `A${i}` }));
  const page1 = pageProducts(products, 0, { limit: 50 });
  assert.equal(page1.products.length, 50);
  assert.equal(page1.pagination.nextCursor, '50:next');

  const page2 = pageProducts(products, 50, { limit: 50 });
  assert.equal(page2.products[0].asin, 'A50');
  assert.equal(page2.pagination.nextCursor, '100:next');
});

// ---------------------------------------------------------------------------
// T3: computeVerificationTier — verification tier derivation
// ---------------------------------------------------------------------------
import { describe, it } from 'node:test';

describe('computeVerificationTier', () => {
  it('returns pending when needsHydration=true', () => {
    assert.equal(computeVerificationTier({ needsHydration: true, shippingPriceSource: 'confirmed' }), 'pending');
  });
  it('returns unavailable for hard_unavailable', () => {
    assert.equal(computeVerificationTier({ availabilityStatus: 'hard_unavailable' }), 'unavailable');
  });
  it('returns unavailable for not_sold_here', () => {
    assert.equal(computeVerificationTier({ availabilityStatus: 'not_sold_here' }), 'unavailable');
  });
  it('returns confirmed for confirmed source', () => {
    assert.equal(computeVerificationTier({ shippingPriceSource: 'confirmed' }), 'confirmed');
  });
  it('returns confirmed for cart-simulated source', () => {
    assert.equal(computeVerificationTier({ shippingPriceSource: 'cart-simulated' }), 'confirmed');
  });
  it('returns estimated for inferred source', () => {
    assert.equal(computeVerificationTier({ shippingPriceSource: 'inferred' }), 'estimated');
  });
  it('returns checkout-only when totalPrice and shippingPrice are null', () => {
    assert.equal(computeVerificationTier({ totalPrice: null, shippingPrice: null }), 'checkout-only');
  });
});
