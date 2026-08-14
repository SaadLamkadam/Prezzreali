/**
 * Tests for the price row sanity gate (INV-SANITY-001).
 *
 * Locks in: every value that is "almost certainly a scrape error" is nulled
 * or flagged before the row is written to MongoDB. Trust-first display layer
 * never has to second-guess.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizePriceRow, __internals } from './priceSanity.js';

const { parseDeliveryUpperBoundDays, DELIVERY_DAYS_HARD_CAP } = __internals;

function baseRow(overrides = {}) {
  return {
    asin: 'B01TEST123',
    marketplace: 'DE',
    basePrice: 70.75,
    shippingPrice: 8.5,
    totalPrice: 79.25,
    currency: 'EUR',
    deliveryEstimate: '5-7 days',
    shippingPriceSource: 'confirmed',
    verificationTier: 'confirmed',
    ...overrides,
  };
}

describe('sanitizePriceRow', () => {
  it('delivery 54 days → null (parse error guard)', () => {
    const out = sanitizePriceRow(baseRow({ deliveryEstimate: '54-56 days' }));
    assert.equal(out.deliveryEstimate, null);
    // Other fields untouched
    assert.equal(out.basePrice, 70.75);
    assert.equal(out.shippingPrice, 8.5);
  });

  it('delivery 30 days → unchanged (legitimate)', () => {
    const out = sanitizePriceRow(baseRow({ deliveryEstimate: '20-30 days' }));
    assert.equal(out.deliveryEstimate, '20-30 days');
  });

  it('delivery upper bound exactly at 45-day cap → unchanged', () => {
    // Cap is strictly >45, so 45 itself stays.
    const out = sanitizePriceRow(baseRow({ deliveryEstimate: '40-45 days' }));
    assert.equal(out.deliveryEstimate, '40-45 days');
  });

  it('shipping 124.76 on base 70.75 → shipping nulled, verificationTier=suspect', () => {
    const out = sanitizePriceRow(baseRow({ basePrice: 70.75, shippingPrice: 124.76, totalPrice: 195.51 }));
    assert.equal(out.shippingPrice, null);
    assert.equal(out.totalPrice, null);
    assert.equal(out.shippingPriceSource, 'suspicious_high');
    assert.equal(out.verificationTier, 'suspect');
    // basePrice preserved — likely correct
    assert.equal(out.basePrice, 70.75);
  });

  it('shipping 8.50 on base 100 → unchanged (normal ratio)', () => {
    const out = sanitizePriceRow(baseRow({ basePrice: 100, shippingPrice: 8.5, totalPrice: 108.5 }));
    assert.equal(out.shippingPrice, 8.5);
    assert.equal(out.verificationTier, 'confirmed');
  });

  it('basePrice 0 → all price fields nulled', () => {
    const out = sanitizePriceRow(baseRow({ basePrice: 0, shippingPrice: 5, totalPrice: 5 }));
    assert.equal(out.basePrice, null);
    assert.equal(out.shippingPrice, null);
    assert.equal(out.totalPrice, null);
  });

  it('basePrice -5 → all price fields nulled', () => {
    const out = sanitizePriceRow(baseRow({ basePrice: -5, shippingPrice: 5, totalPrice: 0 }));
    assert.equal(out.basePrice, null);
    assert.equal(out.shippingPrice, null);
    assert.equal(out.totalPrice, null);
  });

  it('immutable — does not mutate input', () => {
    const input = baseRow({ deliveryEstimate: '54 days' });
    const inputSnapshot = JSON.stringify(input);
    sanitizePriceRow(input);
    assert.equal(JSON.stringify(input), inputSnapshot, 'input row must not be mutated');
  });

  it('handles null / undefined / non-object inputs without throwing', () => {
    assert.equal(sanitizePriceRow(null), null);
    assert.equal(sanitizePriceRow(undefined), undefined);
    assert.equal(sanitizePriceRow('not-an-object'), 'not-an-object');
  });

  it('null deliveryEstimate stays null (no false trigger)', () => {
    const out = sanitizePriceRow(baseRow({ deliveryEstimate: null }));
    assert.equal(out.deliveryEstimate, null);
  });

  it('non-numeric basePrice (string) does NOT trigger the <=0 rule', () => {
    // Rule only fires for typeof number — strings are pass-through. Guards
    // against accidental nulling of partially-typed inputs from upstream.
    const out = sanitizePriceRow(baseRow({ basePrice: '70.75' }));
    assert.equal(out.basePrice, '70.75');
  });

  it('logger callback fires once per rule triggered', () => {
    const calls = [];
    const logger = { warn: (ctx, msg) => calls.push(msg) };
    sanitizePriceRow(
      { asin: 'B01TEST', marketplace: 'DE', basePrice: 0, shippingPrice: 5, totalPrice: 5, deliveryEstimate: '54 days' },
      logger
    );
    // Both delivery-cap and base<=0 trigger
    assert.equal(calls.length, 2);
    assert.match(calls[0], /delivery.*45/i);
    assert.match(calls[1], /basePrice/);
  });
});

describe('parseDeliveryUpperBoundDays', () => {
  it('"5-7 days" → 7', () => {
    assert.equal(parseDeliveryUpperBoundDays('5-7 days'), 7);
  });
  it('"30 days" → 30', () => {
    assert.equal(parseDeliveryUpperBoundDays('30 days'), 30);
  });
  it('"54-56 days" → 56', () => {
    assert.equal(parseDeliveryUpperBoundDays('54-56 days'), 56);
  });
  it('"Tomorrow" → NaN', () => {
    assert.equal(Number.isNaN(parseDeliveryUpperBoundDays('Tomorrow')), true);
  });
  it('null → NaN', () => {
    assert.equal(Number.isNaN(parseDeliveryUpperBoundDays(null)), true);
  });
});
