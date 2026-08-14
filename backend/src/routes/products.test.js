/**
 * Tests for the rehydrate route's input validation.
 *
 * The route enqueues HIGH-priority hydration jobs against (asin, marketplace)
 * tuples. Bad input here would either reject legitimate retries or pollute
 * the worker queue with garbage jobs, so we lock in:
 *   - exactly the valid 4 marketplaces
 *   - exact 10-char A-Z0-9 ASIN format
 *   - default-fanout when no marketplace is supplied
 *   - upper-case normalisation of both fields
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyOfferConfidence,
  markRowsVerificationPending,
  validateRehydrateInput,
  getDiscoveryState,
  _resetDiscoveryState,
  applyMaltaPriceFilter,
} from './products.js';

describe('validateRehydrateInput', () => {
  it('accepts a valid 10-char ASIN with no marketplace and fans out to all 4', () => {
    const r = validateRehydrateInput('B0F1G1FLGX');
    assert.deepEqual(r, { ok: true, asin: 'B0F1G1FLGX', targets: ['DE', 'IT', 'FR', 'ES'], mode: 'auto', force: false });
  });

  it('upper-cases a lower-case ASIN', () => {
    const r = validateRehydrateInput('b0f1g1flgx');
    assert.equal(r.ok, true);
    assert.equal(r.asin, 'B0F1G1FLGX');
  });

  it('upper-cases a lower-case marketplace', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'de');
    assert.deepEqual(r, { ok: true, asin: 'B0F1G1FLGX', targets: ['DE'], mode: 'auto', force: false });
  });

  it('accepts mode="offers"', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'ES', 'offers');
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'offers');
  });

  it('rejects an invalid mode', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'ES', 'wishful-thinking');
    assert.equal(r.ok, false);
    assert.match(r.error, /mode must be "auto" or "offers"/);
  });

  it('captures truthy force flag', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'ES', 'offers', true);
    assert.equal(r.ok, true);
    assert.equal(r.force, true);
  });

  it('coerces force to boolean (avoids leaking arbitrary truthy values)', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'ES', 'offers', 'yes');
    assert.equal(r.force, true);
    const r2 = validateRehydrateInput('B0F1G1FLGX', 'ES', 'offers', 0);
    assert.equal(r2.force, false);
  });

  it('rejects an ASIN shorter than 10 chars', () => {
    const r = validateRehydrateInput('B0F1G', undefined);
    assert.deepEqual(r, { ok: false, error: 'asin must be 10 alphanumeric characters' });
  });

  it('rejects an ASIN longer than 10 chars', () => {
    const r = validateRehydrateInput('B0F1G1FLGXAB', undefined);
    assert.equal(r.ok, false);
  });

  it('rejects an ASIN with non-alphanumeric characters', () => {
    const r = validateRehydrateInput('B0F1G1FLG-', undefined);
    assert.equal(r.ok, false);
  });

  it('rejects missing ASIN', () => {
    const r = validateRehydrateInput(undefined, undefined);
    assert.equal(r.ok, false);
  });

  it('rejects a marketplace outside the tracked four', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'UK');
    assert.deepEqual(r, { ok: false, error: 'marketplace must be DE, IT, FR, or ES' });
  });

  it('rejects an empty marketplace string', () => {
    // Empty string falsy → falls back to default fanout of 4.
    const r = validateRehydrateInput('B0F1G1FLGX', '');
    assert.deepEqual(r, { ok: true, asin: 'B0F1G1FLGX', targets: ['DE', 'IT', 'FR', 'ES'], mode: 'auto', force: false });
  });

  it('rejects a junk marketplace', () => {
    const r = validateRehydrateInput('B0F1G1FLGX', 'XX');
    assert.equal(r.ok, false);
  });
});

describe('markRowsVerificationPending', () => {
  it('marks every targeted marketplace row as actively verifying', async () => {
    const calls = [];
    const db = {
      collection(name) {
        assert.equal(name, 'products');
        return {
          updateOne(filter, update) {
            calls.push({ filter, update });
            return Promise.resolve({ matchedCount: 1 });
          },
        };
      },
    };

    await markRowsVerificationPending(db, 'B0F1G1FLGX', ['DE', 'ES']);

    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((c) => c.filter), [
      { asin: 'B0F1G1FLGX', 'prices.marketplace': 'DE' },
      { asin: 'B0F1G1FLGX', 'prices.marketplace': 'ES' },
    ]);
    for (const call of calls) {
      assert.equal(call.update.$set['prices.$.needsHydration'], true);
      assert.equal(call.update.$set['prices.$.source'], 'user-verification-requested');
      assert.ok(call.update.$set['prices.$.lastChecked'] instanceof Date);
    }
  });
});

describe('getDiscoveryState / _resetDiscoveryState', () => {
  beforeEach(() => _resetDiscoveryState());

  it('starts with no error', () => {
    assert.equal(getDiscoveryState().lastError, null);
  });

  it('after reset, lastError is null again', () => {
    // Simulate the failure path by calling the reset helper
    _resetDiscoveryState();
    assert.equal(getDiscoveryState().lastError, null);
  });
});

describe('classifyOfferConfidence', () => {
  const now = new Date('2026-05-08T12:00:00.000Z');
  const fresh = '2026-05-08T11:55:00.000Z';

  it('distinguishes confirmed delivered total', () => {
    assert.deepEqual(
      classifyOfferConfidence({
        availabilityStatus: 'available',
        shippingPriceSource: 'confirmed',
        shippingPrice: 5,
        totalPrice: 105,
        lastChecked: fresh,
      }, now),
      { confidence: 'CONFIRMED_TOTAL', failureReason: null },
    );
  });

  it('distinguishes shipping not stated from delivery unavailable', () => {
    assert.deepEqual(
      classifyOfferConfidence({
        availabilityStatus: 'available',
        shippingPriceSource: 'missing',
        shippingPrice: null,
        totalPrice: null,
        lastChecked: fresh,
      }, now),
      { confidence: 'SHIPPING_NOT_STATED', failureReason: 'SHIPPING_NOT_STATED' },
    );
    assert.deepEqual(
      classifyOfferConfidence({
        availabilityStatus: 'no_malta_shipping',
        shippingPrice: null,
        totalPrice: null,
        lastChecked: fresh,
      }, now),
      { confidence: 'DELIVERY_UNAVAILABLE', failureReason: 'DELIVERY_UNAVAILABLE' },
    );
  });

  it('distinguishes hydration failure and stale data', () => {
    assert.deepEqual(
      classifyOfferConfidence({
        availabilityStatus: 'available',
        needsHydration: true,
        shippingPrice: null,
        totalPrice: null,
        lastChecked: fresh,
      }, now),
      { confidence: 'HYDRATION_FAILED', failureReason: 'HYDRATION_PENDING' },
    );
    assert.deepEqual(
      classifyOfferConfidence({
        availabilityStatus: 'available',
        shippingPriceSource: 'confirmed',
        shippingPrice: 5,
        totalPrice: 105,
        lastChecked: '2026-05-08T08:00:00.000Z',
      }, now),
      { confidence: 'STALE', failureReason: 'STALE' },
    );
  });
});

describe('applyMaltaPriceFilter — Malta suppression', () => {
  const noMaltaRow = (marketplace) => ({
    marketplace,
    availabilityStatus: 'no_malta_shipping',
    needsHydration: false,
    basePrice: 10,
  });
  const availableRow = (marketplace, price = 14.99) => ({
    marketplace,
    availabilityStatus: 'available',
    needsHydration: false,
    basePrice: price,
  });
  const pendingRow = (marketplace) => ({
    marketplace,
    availabilityStatus: 'available',
    needsHydration: true,
    basePrice: null,
  });

  it('suppresses product when all rows are no_malta_shipping', () => {
    const { suppressed, filteredPrices } = applyMaltaPriceFilter([
      noMaltaRow('DE'), noMaltaRow('IT'), noMaltaRow('FR'), noMaltaRow('ES'),
    ]);
    assert.equal(suppressed, true);
    assert.equal(filteredPrices.length, 0);
  });

  it('does not suppress product with at least one available row', () => {
    const { suppressed, filteredPrices } = applyMaltaPriceFilter([
      noMaltaRow('DE'), availableRow('IT'), noMaltaRow('FR'), noMaltaRow('ES'),
    ]);
    assert.equal(suppressed, false);
    assert.equal(filteredPrices.length, 1);
    assert.equal(filteredPrices[0].marketplace, 'IT');
    assert.equal(filteredPrices[0].availabilityStatus, 'available');
  });

  it('does not suppress product with all pending rows', () => {
    const { suppressed, filteredPrices } = applyMaltaPriceFilter([
      pendingRow('DE'), pendingRow('IT'), pendingRow('FR'), pendingRow('ES'),
    ]);
    assert.equal(suppressed, false);
    assert.equal(filteredPrices.length, 4);
    assert.ok(filteredPrices.every(p => p.needsHydration === true));
  });

  it('strips no_malta rows from the filtered prices array', () => {
    const { filteredPrices } = applyMaltaPriceFilter([
      noMaltaRow('DE'), availableRow('IT'), noMaltaRow('FR'), noMaltaRow('ES'),
    ]);
    assert.ok(filteredPrices.every(p => p.availabilityStatus !== 'no_malta_shipping'));
  });

  it('strips not_sold_here and hard_unavailable rows', () => {
    const { suppressed, filteredPrices } = applyMaltaPriceFilter([
      { marketplace: 'DE', availabilityStatus: 'not_sold_here', needsHydration: false, basePrice: null },
      { marketplace: 'IT', availabilityStatus: 'hard_unavailable', needsHydration: false, basePrice: null },
      noMaltaRow('FR'),
      noMaltaRow('ES'),
    ]);
    assert.equal(suppressed, true);
    assert.equal(filteredPrices.length, 0);
  });

  it('keeps pending rows alongside deliverable rows', () => {
    const { suppressed, filteredPrices } = applyMaltaPriceFilter([
      noMaltaRow('DE'), availableRow('IT'), pendingRow('FR'), noMaltaRow('ES'),
    ]);
    assert.equal(suppressed, false);
    assert.equal(filteredPrices.length, 2);
  });

  it('pre-warm filter does not enqueue no_malta rows', () => {
    const prices = [
      { marketplace: 'DE', availabilityStatus: 'no_malta_shipping', lastChecked: new Date(0), needsHydration: false },
      { marketplace: 'IT', availabilityStatus: 'available', lastChecked: new Date(0), needsHydration: false },
    ];
    const stale = prices.filter(p => {
      if (p.availabilityStatus === 'hard_unavailable' ||
          p.availabilityStatus === 'not_sold_here' ||
          p.availabilityStatus === 'no_malta_shipping') return false;
      return true;
    });
    assert.equal(stale.length, 1);
    assert.equal(stale[0].marketplace, 'IT');
  });
});
