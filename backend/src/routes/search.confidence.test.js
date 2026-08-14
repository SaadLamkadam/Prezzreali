/**
 * INV-PRICE-003: confidenceScore decay + band classification.
 *
 * Confidence is computed at response time in normalizeMarketplacePrice and
 * is display-only. It must NOT affect rankProducts (tier-first ranking
 * remains canonical).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConfidenceScore,
  bandForConfidenceScore,
  normalizeProductForResponse,
  rankProducts,
} from './search.js';

const NOW = new Date('2026-05-13T12:00:00Z');

function fresh() {
  return new Date(NOW.getTime());
}
function hoursAgo(h) {
  return new Date(NOW.getTime() - h * 3_600_000);
}

const FIXTURES = [
  {
    name: '1. Fresh, confirmed, session_verified',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      now: NOW,
    },
    expected: { score: 100, band: 'high' },
  },
  {
    name: '2. 1h old, confirmed, session_verified',
    input: {
      lastChecked: hoursAgo(1),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      now: NOW,
    },
    expected: { score: 99, band: 'high' },
  },
  {
    name: '3. 6h old, confirmed, session_verified',
    input: {
      lastChecked: hoursAgo(6),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      now: NOW,
    },
    expected: { score: 89, band: 'high' },
  },
  {
    name: '4. 30h old, confirmed, session_verified',
    input: {
      lastChecked: hoursAgo(30),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      now: NOW,
    },
    expected: { score: 41, band: 'low' },
  },
  {
    name: '5. Fresh, estimated shipping, session_verified',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'estimated',
      sessionConfidence: 'session_verified',
      now: NOW,
    },
    expected: { score: 50, band: 'medium' },
  },
  {
    name: '6. Fresh, confirmed, session_suspect',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_suspect',
      now: NOW,
    },
    expected: { score: 70, band: 'medium' },
  },
  {
    name: '7. Fresh, confirmed, session_verified, priceConsistencyWarning present',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      priceConsistencyWarning: { medianOtherMarkets: 100, deviationPct: 50 },
      now: NOW,
    },
    expected: { score: 75, band: 'medium' },
  },
  {
    name: '8. Fresh, confirmed, session_unverified',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_unverified',
      now: NOW,
    },
    expected: { score: 90, band: 'high' },
  },
  {
    name: '9. needsReverification short-circuits to 0',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      needsReverification: true,
      now: NOW,
    },
    expected: { score: 0, band: 'low' },
  },
  {
    name: '10. deliveryVerificationStatus implausible_delivery_time clamps to 0',
    input: {
      lastChecked: fresh(),
      shippingPriceSource: 'confirmed',
      sessionConfidence: 'session_verified',
      deliveryVerificationStatus: 'implausible_delivery_time',
      now: NOW,
    },
    expected: { score: 0, band: 'low' },
  },
];

for (const f of FIXTURES) {
  test(`computeConfidenceScore — ${f.name}`, () => {
    const score = computeConfidenceScore(f.input);
    assert.equal(score, f.expected.score, `score mismatch for ${f.name}`);
    assert.equal(bandForConfidenceScore(score), f.expected.band, `band mismatch for ${f.name}`);
  });
}

test('normalizeProductForResponse attaches confidenceScore and confidenceBand to each price', () => {
  const product = normalizeProductForResponse(
    {
      _id: { toString: () => 'mongo-id' },
      asin: 'b0test1234',
      title: 'Test Product',
      prices: [
        {
          marketplace: 'DE',
          basePrice: 10,
          shippingPrice: 2,
          currency: '€',
          availabilityStatus: 'available',
          shippingPriceSource: 'confirmed',
          sessionConfidence: 'session_verified',
          lastChecked: NOW,
        },
      ],
    },
    NOW
  );
  assert.ok(product, 'expected normalized product');
  const price = product.prices[0];
  assert.equal(typeof price.confidenceScore, 'number');
  assert.equal(price.confidenceScore, 100);
  assert.equal(price.confidenceBand, 'high');
});

test('rankProducts: Tier 0 with band low still beats Tier 1 with band high', () => {
  // Tier 0: confirmed Malta shipping. Score is low (very stale).
  const tier0Low = {
    asin: 'B0TIER0LOW',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 100,
        shippingPrice: 5,
        totalPrice: 105,
        currency: '€',
        availabilityStatus: 'available',
        shippingPriceSource: 'confirmed',
        confidenceBand: 'low',
        confidenceScore: 30,
      },
    ],
  };
  // Tier 1: needs hydration. Score artificially high (fresh, etc).
  const tier1High = {
    asin: 'B0TIER1HI',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 50,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'available',
        needsHydration: true,
        confidenceBand: 'high',
        confidenceScore: 100,
      },
    ],
  };

  const sorted = [tier1High, tier0Low].sort(rankProducts);
  assert.equal(sorted[0].asin, 'B0TIER0LOW', 'Tier 0 must rank before Tier 1 regardless of confidenceBand');
});
