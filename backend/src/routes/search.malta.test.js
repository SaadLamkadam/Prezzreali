/**
 * Malta delivery suppression — truth wall
 *
 * These tests guard the invariant that normalizeProductForResponse never
 * surfaces rows or products that are confirmed non-deliverable to Malta.
 * They use node:test + node:assert/strict to match the rest of the
 * backend test suite (see search.test.js).
 *
 * Test fixture notes:
 * - ASIN must be exactly 10 uppercase alphanumerics (regex enforced in search.js:462).
 * - normalizeMarketplacePrice recomputes verificationTier from availabilityStatus,
 *   so passing verificationTier in makePrice is informational only for the reader.
 * - needsHydration:true with null basePrice keeps the row alive as "pending".
 * - hard_unavailable → computeVerificationTier returns 'unavailable', which the
 *   malta filter at search.js:475 then drops.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProductForResponse } from './search.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeProduct(overrides = {}) {
  return {
    asin: 'B0TESTMALT',  // exactly 10 chars, all valid
    canonicalTitle: 'Test Product',
    prices: [],
    ...overrides,
  };
}

function makePrice(marketplace, availabilityStatus, opts = {}) {
  return {
    marketplace,
    basePrice: opts.basePrice !== undefined ? opts.basePrice : 29.99,
    shippingPrice: opts.shippingPrice ?? null,
    totalPrice: null,
    availabilityStatus,
    needsHydration: opts.needsHydration ?? false,
    shippingPriceSource: opts.shippingPriceSource ?? null,
    verificationTier: opts.verificationTier ?? 'unverified',
    lastChecked: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Malta delivery suppression — truth wall
// ---------------------------------------------------------------------------

describe('Malta delivery suppression — truth wall', () => {
  test('no_malta_shipping row is filtered from prices array', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'available', { basePrice: 29.99 }),
        makePrice('IT', 'no_malta_shipping'),
        makePrice('FR', 'available', { basePrice: 32.00 }),
        makePrice('ES', 'no_malta_shipping'),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with some available rows must not be suppressed');
    const statuses = result.prices.map(p => p.availabilityStatus);
    assert.ok(
      !statuses.includes('no_malta_shipping'),
      `no_malta_shipping must be absent from prices; got: ${JSON.stringify(statuses)}`
    );
    assert.equal(result.prices.length, 2, 'only the 2 available rows must survive');
  });

  test('product with ALL rows no_malta_shipping returns null', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'no_malta_shipping'),
        makePrice('IT', 'no_malta_shipping'),
        makePrice('FR', 'no_malta_shipping'),
        makePrice('ES', 'no_malta_shipping'),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.equal(result, null, 'product with all rows no_malta_shipping must be suppressed entirely');
  });

  test('product with ALL rows hard_unavailable returns null', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'hard_unavailable'),
        makePrice('IT', 'hard_unavailable'),
        makePrice('FR', 'hard_unavailable'),
        makePrice('ES', 'hard_unavailable'),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    // hard_unavailable → computeVerificationTier → 'unavailable' → filtered by malta wall
    assert.equal(result, null, 'product with all rows hard_unavailable must be suppressed entirely');
  });

  test('product with pending rows is kept even with no confirmed rows', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'available', { needsHydration: true, basePrice: null }),
        makePrice('IT', 'available', { needsHydration: true, basePrice: null }),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with pending rows must survive — worker may resolve them');
    assert.equal(result.maltaVerificationStatus, 'pending');
  });

  test('maltaVerificationStatus is verified when non-pending rows exist', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'available', {
          basePrice: 29.99,
          shippingPrice: 8.99,
          shippingPriceSource: 'confirmed',
        }),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with a confirmed available row must survive');
    assert.equal(result.maltaVerificationStatus, 'verified');
  });

  test('not_sold_here rows are filtered out', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'available', { basePrice: 29.99 }),
        makePrice('IT', 'not_sold_here'),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with one available row must survive');
    const statuses = result.prices.map(p => p.availabilityStatus);
    assert.ok(
      !statuses.includes('not_sold_here'),
      `not_sold_here must be absent from prices; got: ${JSON.stringify(statuses)}`
    );
  });

  test('aerosol product with no_malta on all rows returns null — regression', () => {
    // Aerosol hairsprays are rejected by all EU carriers for Malta delivery.
    // This guards the case where all four marketplaces confirm no_malta_shipping.
    const product = makeProduct({
      asin: 'B0HAIRSPRY',
      canonicalTitle: 'Schwarzkopf OSiS Hairspray Aerosol 500ml',
      prices: [
        makePrice('DE', 'no_malta_shipping'),
        makePrice('IT', 'no_malta_shipping'),
        makePrice('FR', 'no_malta_shipping'),
        makePrice('ES', 'no_malta_shipping'),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.equal(result, null, 'aerosol product with all rows no_malta_shipping must be suppressed');
  });

  test('mixed: one no_malta + one available — product kept with only the available row', () => {
    const product = makeProduct({
      prices: [
        makePrice('DE', 'no_malta_shipping'),
        makePrice('IT', 'available', { basePrice: 44.99 }),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with at least one available row must not be suppressed');
    assert.equal(result.prices.length, 1, 'only the IT (available) row must survive');
    assert.equal(result.prices[0].marketplace, 'IT');
  });

  test('mixed: all no_malta except pending — product kept for worker resolution', () => {
    // Worker might update FR from no_malta to available on next hydration run.
    const product = makeProduct({
      prices: [
        makePrice('DE', 'no_malta_shipping'),
        makePrice('IT', 'no_malta_shipping'),
        makePrice('FR', 'available', { needsHydration: true, basePrice: null }),
      ],
    });
    const result = normalizeProductForResponse(product, new Date());
    assert.notEqual(result, null, 'product with a pending row must survive for worker resolution');
    assert.equal(result.maltaVerificationStatus, 'pending');
  });
});
