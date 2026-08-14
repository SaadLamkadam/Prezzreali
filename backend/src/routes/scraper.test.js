/**
 * Tests for the operator enqueue-pending helper.
 *
 * Validates the recovery path used when the refresh_jobs queue is starved:
 * scans products.prices for needsHydration:true or lastChecked:null and
 * enqueues a hydrate job per (asin, marketplace) pair via the refresh queue.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enqueuePendingHydration } from './scraper.js';

function makeFakeDb(products) {
  return {
    collection() {
      return {
        find() {
          return {
            project() {
              return {
                limit(n) {
                  return {
                    toArray: async () => products.slice(0, n),
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('enqueuePendingHydration', () => {
  it('enqueues one job per needsHydration price row', async () => {
    const calls = [];
    const db = makeFakeDb([
      {
        asin: 'B0AAA00001',
        prices: [
          { marketplace: 'DE', needsHydration: true },
          { marketplace: 'IT', needsHydration: false, lastChecked: new Date() },
        ],
      },
      {
        asin: 'B0AAA00002',
        prices: [{ marketplace: 'FR', needsHydration: true }],
      },
    ]);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
    });

    assert.equal(result.scanned, 2);
    assert.equal(result.enqueued, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].asin, 'B0AAA00001');
    assert.equal(calls[0].marketplace, 'DE');
    assert.equal(calls[0].type, 'hydrate');
    assert.equal(calls[1].asin, 'B0AAA00002');
    assert.equal(calls[1].marketplace, 'FR');
  });

  it('enqueues for lastChecked:null even without needsHydration flag', async () => {
    const calls = [];
    const db = makeFakeDb([
      {
        asin: 'B0BBB00001',
        prices: [{ marketplace: 'ES', lastChecked: null }],
      },
    ]);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
    });

    assert.equal(result.enqueued, 1);
    assert.equal(calls[0].marketplace, 'ES');
  });

  it('returns zero counts when nothing pending', async () => {
    const calls = [];
    const db = makeFakeDb([]);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
    });

    assert.equal(result.scanned, 0);
    assert.equal(result.enqueued, 0);
    assert.equal(calls.length, 0);
  });

  it('respects the limit parameter to cap scanned products', async () => {
    const calls = [];
    const products = Array.from({ length: 50 }, (_, i) => ({
      asin: `B0CCC${String(i).padStart(5, '0')}`,
      prices: [{ marketplace: 'DE', needsHydration: true }],
    }));
    const db = makeFakeDb(products);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
      limit: 10,
    });

    assert.equal(result.scanned, 10);
    assert.equal(result.enqueued, 10);
  });

  it('skips price rows that have a lastChecked timestamp and no needsHydration flag', async () => {
    const calls = [];
    const db = makeFakeDb([
      {
        asin: 'B0DDD00001',
        prices: [
          { marketplace: 'DE', lastChecked: new Date(), needsHydration: false },
          { marketplace: 'IT', lastChecked: new Date() },
        ],
      },
    ]);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
    });

    assert.equal(result.scanned, 1);
    assert.equal(result.enqueued, 0);
  });

  it('tolerates products with empty or missing prices array', async () => {
    const calls = [];
    const db = makeFakeDb([
      { asin: 'B0EEE00001', prices: [] },
      { asin: 'B0EEE00002' },
    ]);

    const result = await enqueuePendingHydration({
      db,
      enqueue: async (job) => calls.push(job),
    });

    assert.equal(result.enqueued, 0);
  });
});
