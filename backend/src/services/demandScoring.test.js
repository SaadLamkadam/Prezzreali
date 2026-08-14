import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  demandSignalKey,
  needsDemandRefresh,
  rankRefreshCandidates,
  scoreRefreshCandidate,
} from './demandScoring.js';

const NOW = Date.parse('2026-07-28T10:00:00.000Z');

function candidate(overrides = {}) {
  return {
    asin: 'B0TEST0001',
    marketplace: 'DE',
    productIndex: 0,
    trafficScore: 0,
    price: null,
    ...overrides,
  };
}

describe('demand refresh scoring', () => {
  it('does not admit a resolved offer inside the freshness window', () => {
    assert.equal(needsDemandRefresh({
      lastChecked: new Date(NOW - 60_000),
      availabilityStatus: 'available',
      needsHydration: false,
    }, NOW), false);
  });

  it('admits missing, unresolved, and stale offers', () => {
    assert.equal(needsDemandRefresh(null, NOW), true);
    assert.equal(needsDemandRefresh({
      lastChecked: new Date(NOW),
      availabilityStatus: 'pending_hydration',
    }, NOW), true);
    assert.equal(needsDemandRefresh({
      lastChecked: new Date(0),
      availabilityStatus: 'available',
      needsHydration: false,
    }, NOW), true);
    assert.equal(needsDemandRefresh({
      lastChecked: new Date(NOW),
      availabilityStatus: 'available',
      source: 'search-scrape',
      needsHydration: false,
    }, NOW), true);
  });

  it('raises checkout intent for clicks and weighs explicit Malta checks twice', () => {
    const base = candidate();
    const clickScore = scoreRefreshCandidate(base, { clickCount: 1 }, NOW);
    const checkScore = scoreRefreshCandidate(base, { maltaCheckCount: 1 }, NOW);
    assert.ok(clickScore.components.checkoutIntent > 0);
    assert.ok(checkScore.components.checkoutIntent > clickScore.components.checkoutIntent);
  });

  it('selects only top N by recency, traffic, volatility, and checkout intent', () => {
    const candidates = [
      candidate({ asin: 'B000000001', marketplace: 'DE', productIndex: 0, trafficScore: 1 }),
      candidate({ asin: 'B000000002', marketplace: 'IT', productIndex: 1, trafficScore: 0 }),
      candidate({ asin: 'B000000003', marketplace: 'FR', productIndex: 2, trafficScore: 0 }),
    ];
    const signals = new Map([
      [demandSignalKey('B000000002', 'IT'), { clickCount: 5 }],
      [demandSignalKey('B000000003', 'FR'), { volatility: 1 }],
    ]);

    const ranked = rankRefreshCandidates(candidates, signals, { now: NOW, limit: 2 });
    assert.equal(ranked.length, 2);
    assert.deepEqual(
      new Set(ranked.map(({ asin }) => asin)),
      new Set(['B000000001', 'B000000002'])
    );
  });

  it('uses stable product and marketplace ordering to break equal scores', () => {
    const ranked = rankRefreshCandidates([
      candidate({ asin: 'B000000001', marketplace: 'IT', productIndex: 0 }),
      candidate({ asin: 'B000000001', marketplace: 'DE', productIndex: 0 }),
    ], new Map(), { now: NOW, limit: 2 });
    assert.deepEqual(ranked.map(({ marketplace }) => marketplace), ['DE', 'IT']);
  });
});
