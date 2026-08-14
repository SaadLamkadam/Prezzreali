/**
 * Tests for the price-drift detection pass that backs the every-4h cron.
 *
 * Pure DB-and-enqueue test — no HTTP, no scraper. The function takes
 * `db` and `enqueue` as injected deps so we don't need Mongo running.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPriceDriftDetection } from './index.js';

function makeDb(products) {
  return {
    collection() {
      return {
        find() {
          return {
            project() {
              return { toArray: async () => products };
            },
          };
        },
      };
    },
  };
}

function recentRow(marketplace, basePrice) {
  return {
    marketplace,
    basePrice,
    lastChecked: new Date(),
  };
}

describe('runPriceDriftDetection', () => {
  it('flags a product whose CV across marketplaces exceeds the threshold', async () => {
    const db = makeDb([
      {
        asin: 'B0DRIFT0001',
        prices: [
          recentRow('DE', 100),
          recentRow('IT', 250),
          recentRow('FR', 100),
          recentRow('ES', 100),
        ],
      },
    ]);
    const enqueueCalls = [];
    const res = await runPriceDriftDetection({
      db,
      enqueue: async (job) => enqueueCalls.push(job),
      cvThreshold: 0.35,
    });
    assert.equal(res.flagged, 1);
    assert.equal(res.enqueued, 4);
    assert.equal(enqueueCalls.length, 4);
    assert.equal(enqueueCalls[0].type, 'hydrate');
    assert.ok(enqueueCalls[0].reason.startsWith('price_drift_cv_'));
  });

  it('does NOT flag a product whose CV is below the threshold', async () => {
    const db = makeDb([
      {
        asin: 'B0DRIFT0002',
        prices: [
          recentRow('DE', 100),
          recentRow('IT', 110),
          recentRow('FR', 105),
          recentRow('ES', 102),
        ],
      },
    ]);
    const enqueueCalls = [];
    const res = await runPriceDriftDetection({
      db,
      enqueue: async (j) => enqueueCalls.push(j),
      cvThreshold: 0.35,
    });
    assert.equal(res.flagged, 0);
    assert.equal(enqueueCalls.length, 0);
  });

  it('skips products with fewer than 2 recent non-null basePrice rows', async () => {
    const db = makeDb([
      { asin: 'B0DRIFT0003', prices: [recentRow('DE', 100)] },
      { asin: 'B0DRIFT0004', prices: [] },
    ]);
    const enqueueCalls = [];
    const res = await runPriceDriftDetection({
      db,
      enqueue: async (j) => enqueueCalls.push(j),
      cvThreshold: 0.35,
    });
    assert.equal(res.flagged, 0);
  });

  it('ignores rows older than the lookback window', async () => {
    const old = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const db = makeDb([
      {
        asin: 'B0DRIFT0005',
        prices: [
          { marketplace: 'DE', basePrice: 100, lastChecked: old },
          { marketplace: 'IT', basePrice: 250, lastChecked: old },
        ],
      },
    ]);
    const enqueueCalls = [];
    const res = await runPriceDriftDetection({
      db,
      enqueue: async (j) => enqueueCalls.push(j),
      cvThreshold: 0.35,
      lookbackMs: 48 * 60 * 60_000,
    });
    assert.equal(res.flagged, 0);
  });

  it('threshold knob actually changes the flag/no-flag decision', async () => {
    const db = makeDb([
      {
        asin: 'B0DRIFT0006',
        prices: [recentRow('DE', 100), recentRow('IT', 130), recentRow('FR', 110), recentRow('ES', 105)],
      },
    ]);
    const sharp = await runPriceDriftDetection({
      db,
      enqueue: async () => {},
      cvThreshold: 0.05,
    });
    assert.equal(sharp.flagged, 1, 'CV ~0.11 should trip threshold 0.05');
    const loose = await runPriceDriftDetection({
      db,
      enqueue: async () => {},
      cvThreshold: 0.35,
    });
    assert.equal(loose.flagged, 0, 'CV ~0.11 should not trip threshold 0.35');
  });
});
