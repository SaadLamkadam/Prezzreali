import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CANARY_ASINS, isPriceInRange } from './canaryCheck.js';

describe('CANARY_ASINS defaults', () => {
  it('covers all four monitored marketplaces', () => {
    assert.ok(CANARY_ASINS.DE, 'DE missing');
    assert.ok(CANARY_ASINS.ES, 'ES missing');
    assert.ok(CANARY_ASINS.FR, 'FR missing');
    assert.ok(CANARY_ASINS.IT, 'IT missing');
  });

  it('each market has distinct primary and fallback ASINs', () => {
    for (const [mp, { primary, fallback }] of Object.entries(CANARY_ASINS)) {
      assert.notEqual(
        primary,
        fallback,
        `${mp}: primary and fallback must be different ASINs so a delisted primary can fall back`
      );
    }
  });

  it('default primary ASINs are not all identical across markets', () => {
    const primaries = Object.values(CANARY_ASINS).map((v) => v.primary);
    const unique = new Set(primaries);
    assert.ok(
      unique.size > 1,
      `All four canary markets share the same default primary ASIN (${primaries[0]}). ` +
        'A single global delisting would kill all monitors simultaneously. ' +
        'Use distinct ASINs per market.'
    );
  });

  it('all ASIN values match the expected 10-character format', () => {
    const ASIN_RE = /^[A-Z0-9]{10}$/;
    for (const [mp, { primary, fallback }] of Object.entries(CANARY_ASINS)) {
      assert.match(primary, ASIN_RE, `${mp} primary ASIN invalid: ${primary}`);
      assert.match(fallback, ASIN_RE, `${mp} fallback ASIN invalid: ${fallback}`);
    }
  });

  it('every marketplace has a sane expectedPriceRange (min < max, both > 0)', () => {
    for (const [mp, { expectedPriceRange }] of Object.entries(CANARY_ASINS)) {
      assert.ok(expectedPriceRange, `${mp}: expectedPriceRange missing`);
      assert.ok(expectedPriceRange.min > 0, `${mp}: min must be > 0`);
      assert.ok(expectedPriceRange.max > expectedPriceRange.min, `${mp}: max must exceed min`);
    }
  });
});

describe('isPriceInRange', () => {
  const range = { min: 5, max: 30 };

  it('returns true for a basePrice within the range', () => {
    assert.equal(isPriceInRange(12.5, range), true);
  });

  it('returns true for a basePrice exactly at the min boundary', () => {
    assert.equal(isPriceInRange(5, range), true);
  });

  it('returns true for a basePrice exactly at the max boundary', () => {
    assert.equal(isPriceInRange(30, range), true);
  });

  it('returns false when basePrice is below the min — catches accessory or installment misparse', () => {
    // The canonical case: B0BKGT1DPT (55" QLED TV) scraped €24.84 because
    // the parser grabbed the Klarna installment widget. A €24.84 reading on
    // a Duracell battery canary (range 5..30) WOULD still pass; on a TV
    // canary with range 200..600 it would correctly fail.
    assert.equal(isPriceInRange(0.5, range), false);
  });

  it('returns false when basePrice is above the max — catches "shipping detected as base"', () => {
    assert.equal(isPriceInRange(150, range), false);
  });

  it('returns false for null / undefined / NaN basePrice', () => {
    assert.equal(isPriceInRange(null, range), false);
    assert.equal(isPriceInRange(undefined, range), false);
    assert.equal(isPriceInRange(NaN, range), false);
  });

  it('returns true (back-compat) when no range is configured', () => {
    assert.equal(isPriceInRange(12.5, undefined), true);
    assert.equal(isPriceInRange(0.0001, null), true);
  });
});
