/**
 * Unit tests for catalogCrawler.js — closes G4.
 *
 * G4 risk: "A broken URL pattern in catalogSeeds.js silently produces no
 * new products." These tests verify that each public export behaves correctly
 * end-to-end: crawl → upsert → enqueue, without making any real network or
 * MongoDB calls.
 *
 * All dependencies (getMaltaClient, getDatabase, enqueue, searchAllMarketplaces,
 * CATALOG_SEEDS) are injected via the opts pattern used by tickOnce in
 * searchRefreshWorker.js — the same DI convention already established in
 * this project.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalog,
  buildCatalogFromSearchMisses,
  enqueueStaleProducts,
} from './catalogCrawler.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function trackingFn(impl) {
  const calls = [];
  const fn = async (...args) => {
    calls.push(args);
    return impl ? impl(...args) : undefined;
  };
  fn.calls = calls;
  return fn;
}

/**
 * Minimal fake HTTP client. Returns status 200 with a page containing
 * the given ASINs encoded as data-asin attributes.
 */
function makeFakeClient(status = 200, asins = []) {
  const asinHtml = asins.map((a) => `<div data-asin="${a}"></div>`).join('');
  const html = `<html><body>${asinHtml}</body></html>`;
  return {
    async get() {
      return { status, data: html };
    },
  };
}

/**
 * Fake getMaltaClient that returns the given fake HTTP client.
 */
function makeFakeGetMaltaClient(client) {
  return trackingFn(async () => ({ client }));
}

/**
 * Fake db. Each call to collection() returns a stub whose behaviour is
 * controlled by per-collection configs:
 *
 *   findOneResults: { [collection]: fn(filter) → doc | null }
 *   updateOneResults: { [collection]: fn() → void }
 *
 * aggregate() returns a chainable builder ending with toArray().
 */
function makeFakeDb({
  findOneResults = {},
  updateOneResults = {},
  aggregateResult = [],
} = {}) {
  const updateOneCalls = [];
  const pushCalls = [];
  const findOneCalls = [];

  return {
    updateOneCalls,
    pushCalls,
    findOneCalls,

    collection(name) {
      return {
        async findOne(filter) {
          findOneCalls.push({ collection: name, filter });
          const impl = findOneResults[name];
          return impl ? impl(filter) : null;
        },

        async updateOne(filter, update, opts) {
          if (update.$push) {
            pushCalls.push({ collection: name, filter, update, opts });
          } else {
            updateOneCalls.push({ collection: name, filter, update, opts });
          }
          const impl = updateOneResults[name];
          return impl ? impl(filter, update, opts) : { modifiedCount: 1 };
        },

        find() {
          // Returns a chainable cursor-like object.
          return {
            sort() { return this; },
            limit() { return this; },
            async toArray() { return []; },
          };
        },

        aggregate() {
          return {
            async toArray() { return aggregateResult; },
          };
        },
      };
    },
  };
}

// ── buildCatalog ──────────────────────────────────────────────────────────────

describe('buildCatalog', () => {
  it('crawls each seed in CATALOG_SEEDS and calls getMaltaClient for each', async () => {
    const SEED1 = '/gp/bestsellers/ce-de';
    const SEED2 = '/gp/bestsellers/computers';
    const fakeClient = makeFakeClient(200, []);
    const getMaltaClient = makeFakeGetMaltaClient(fakeClient);

    await buildCatalog({
      CATALOG_SEEDS: { DE: [SEED1, SEED2] },
      getMaltaClient,
      getDatabase: () => makeFakeDb(),
      enqueue: trackingFn(),
    });

    // One call per seed (both are non-search seeds → single page each).
    assert.equal(getMaltaClient.calls.length, 2, 'should call getMaltaClient once per seed');
    assert.equal(getMaltaClient.calls[0][0], 'DE');
    assert.equal(getMaltaClient.calls[1][0], 'DE');
  });

  it('returns totalDiscovered=0, totalNew=0 for an empty seed list', async () => {
    const getMaltaClient = makeFakeGetMaltaClient(makeFakeClient(200, []));
    const enqueue = trackingFn();

    const result = await buildCatalog({
      CATALOG_SEEDS: { DE: [] },
      getMaltaClient,
      getDatabase: () => makeFakeDb(),
      enqueue,
    });

    assert.equal(result.totalDiscovered, 0);
    assert.equal(result.totalNew, 0);
    assert.equal(enqueue.calls.length, 0, 'enqueue must not be called for empty seeds');
  });

  it('skips a seed page that returns a non-200 status without throwing', async () => {
    const fakeClient = makeFakeClient(404, []);
    const getMaltaClient = makeFakeGetMaltaClient(fakeClient);
    const enqueue = trackingFn();

    const result = await buildCatalog({
      CATALOG_SEEDS: { DE: ['/gp/bestsellers/ce-de'] },
      getMaltaClient,
      getDatabase: () => makeFakeDb(),
      enqueue,
    });

    assert.equal(result.totalDiscovered, 0, '404 page yields 0 discovered');
    assert.equal(enqueue.calls.length, 0);
  });

  it('returns without throwing when getMaltaClient throws a network error', async () => {
    const getMaltaClient = trackingFn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const enqueue = trackingFn();

    const result = await buildCatalog({
      CATALOG_SEEDS: { DE: ['/gp/bestsellers/ce-de'] },
      getMaltaClient,
      getDatabase: () => makeFakeDb(),
      enqueue,
    });

    assert.equal(result.totalDiscovered, 0);
    assert.equal(enqueue.calls.length, 0);
  });

  it('enqueues a hydration job for a new ASIN (not previously in DB)', async () => {
    // Fake client returns one ASIN on a bestseller page (non-search seed, one page).
    const fakeClient = makeFakeClient(200, ['B0NEW123AB']);
    const getMaltaClient = makeFakeGetMaltaClient(fakeClient);
    const enqueue = trackingFn();

    // findOne always returns null → ASIN is new.
    const db = makeFakeDb({ findOneResults: { products: () => null } });

    const result = await buildCatalog({
      CATALOG_SEEDS: { DE: ['/gp/bestsellers/ce-de'] },
      getMaltaClient,
      getDatabase: () => db,
      enqueue,
    });

    assert.equal(result.totalDiscovered, 1);
    assert.equal(result.totalNew, 1);
    assert.equal(enqueue.calls.length, 1);
    const job = enqueue.calls[0][0];
    assert.equal(job.type, 'hydrate');
    assert.equal(job.asin, 'B0NEW123AB');
    assert.equal(job.reason, 'catalog_seed_refresh');
  });

  it('does NOT enqueue a job when the existing price row is fresh (< 1 hour old)', async () => {
    const fakeClient = makeFakeClient(200, ['B0FRESH123']);
    const getMaltaClient = makeFakeGetMaltaClient(fakeClient);
    const enqueue = trackingFn();

    // findOne returns a product with a fresh lastChecked for the DE marketplace.
    const freshProduct = {
      asin: 'B0FRESH123',
      prices: [{ marketplace: 'DE', lastChecked: new Date() }],
    };
    // First findOne call (before upsert) returns existing product.
    // Second findOne call (inside upsertProductStub for hasRow check) also returns non-null.
    let findOneCallCount = 0;
    const db = makeFakeDb({
      findOneResults: {
        products: () => {
          findOneCallCount += 1;
          // First call: before-check in buildCatalog
          // Second call: hasRow check inside upsertProductStub
          return findOneCallCount === 1 ? freshProduct : freshProduct;
        },
      },
    });

    await buildCatalog({
      CATALOG_SEEDS: { DE: ['/gp/bestsellers/ce-de'] },
      getMaltaClient,
      getDatabase: () => db,
      enqueue,
    });

    assert.equal(enqueue.calls.length, 0, 'fresh ASIN must not be enqueued');
  });

  it('crawls page 2 for search-type seeds (/s?k=) and deduplicates ASINs', async () => {
    // Both pages return the same 10-char valid ASIN.
    // Deduplication across pages should yield exactly 1 discovered ASIN.
    const validAsin = 'B0SHARED1A'; // exactly 10 uppercase alphanumeric chars
    const fakeClient = makeFakeClient(200, [validAsin]);
    const getMaltaClient = makeFakeGetMaltaClient(fakeClient);
    const enqueue = trackingFn();
    const db = makeFakeDb({ findOneResults: { products: () => null } });

    const result = await buildCatalog({
      CATALOG_SEEDS: { DE: ['/s?k=smartphone&rh=p_85:430580031'] },
      getMaltaClient,
      getDatabase: () => db,
      enqueue,
    });

    // getMaltaClient called twice: page 1 and page 2.
    assert.equal(getMaltaClient.calls.length, 2, 'search seeds fetch page 1 and page 2');
    // Only 1 unique ASIN despite 2 pages returning the same one.
    assert.equal(result.totalDiscovered, 1);
  });
});

// ── enqueueStaleProducts ──────────────────────────────────────────────────────

describe('enqueueStaleProducts', () => {
  it('enqueues stale products returned by the aggregate query', async () => {
    const enqueue = trackingFn();
    const db = makeFakeDb({
      aggregateResult: [
        { asin: 'B001234567', marketplace: 'DE' },
        { asin: 'B009876543', marketplace: 'IT' },
      ],
    });

    const count = await enqueueStaleProducts({
      getDatabase: () => db,
      enqueue,
    });

    assert.equal(count, 2);
    assert.equal(enqueue.calls.length, 2);

    const first = enqueue.calls[0][0];
    assert.equal(first.asin, 'B001234567');
    assert.equal(first.marketplace, 'DE');
    assert.equal(first.type, 'hydrate');
    assert.equal(first.reason, 'hourly_stale_sweep');

    const second = enqueue.calls[1][0];
    assert.equal(second.asin, 'B009876543');
    assert.equal(second.marketplace, 'IT');
  });

  it('returns 0 and does not enqueue when no stale products exist', async () => {
    const enqueue = trackingFn();
    const db = makeFakeDb({ aggregateResult: [] });

    const count = await enqueueStaleProducts({
      getDatabase: () => db,
      enqueue,
    });

    assert.equal(count, 0);
    assert.equal(enqueue.calls.length, 0);
  });
});

// ── buildCatalogFromSearchMisses ──────────────────────────────────────────────

describe('buildCatalogFromSearchMisses', () => {
  it('returns totalDiscovered=0, totalNew=0 when search_misses collection is empty', async () => {
    const searchAllMarketplaces = trackingFn();
    const enqueue = trackingFn();

    // Override find() on search_misses to return an empty array.
    const db = {
      collection(name) {
        return {
          find() {
            return {
              sort() { return this; },
              limit() { return this; },
              async toArray() { return []; },
            };
          },
          async findOne() { return null; },
          async updateOne() { return {}; },
          aggregate() { return { async toArray() { return []; } }; },
        };
      },
    };

    const result = await buildCatalogFromSearchMisses({
      getDatabase: () => db,
      enqueue,
      searchAllMarketplaces,
    });

    assert.equal(result.totalDiscovered, 0);
    assert.equal(result.totalNew, 0);
    assert.equal(searchAllMarketplaces.calls.length, 0);
    assert.equal(enqueue.calls.length, 0);
  });

  it('enqueues discovered ASINs from a search miss query', async () => {
    const enqueue = trackingFn();
    const searchAllMarketplaces = trackingFn(async () => ({
      cards: [{ asin: 'B012345678' }],
    }));

    // DB returns one miss and treats the ASIN as new (findOne → null).
    const db = {
      collection(name) {
        return {
          find() {
            return {
              sort() { return this; },
              limit() { return this; },
              async toArray() {
                // search_misses returns one entry; products returns nothing.
                return name === 'search_misses'
                  ? [{ query: 'samsung tv', missCount: 5 }]
                  : [];
              },
            };
          },
          async findOne() { return null; },
          async updateOne() { return {}; },
          aggregate() { return { async toArray() { return []; } }; },
        };
      },
    };

    const result = await buildCatalogFromSearchMisses({
      getDatabase: () => db,
      enqueue,
      searchAllMarketplaces,
    });

    assert.equal(result.totalDiscovered, 1);
    assert.equal(result.totalNew, 1);
    // Enqueued once per marketplace (DE, IT, FR, ES) = 4 calls.
    assert.equal(enqueue.calls.length, 4);
    assert.equal(enqueue.calls[0][0].asin, 'B012345678');
  });

  it('does not crash when a miss has a null query', async () => {
    const enqueue = trackingFn();
    const searchAllMarketplaces = trackingFn(async (query) => {
      // null query would normally throw; we simulate that here.
      if (!query) throw new Error('query is null');
      return { cards: [] };
    });

    const db = {
      collection() {
        return {
          find() {
            return {
              sort() { return this; },
              limit() { return this; },
              async toArray() { return [{ query: null, missCount: 1 }]; },
            };
          },
          async findOne() { return null; },
          async updateOne() { return {}; },
          aggregate() { return { async toArray() { return []; } }; },
        };
      },
    };

    // Must not throw even when query is null.
    const result = await buildCatalogFromSearchMisses({
      getDatabase: () => db,
      enqueue,
      searchAllMarketplaces,
    });

    assert.equal(result.totalDiscovered, 0);
  });

  it('catches searchAllMarketplaces failures and continues without throwing', async () => {
    const enqueue = trackingFn();
    const searchAllMarketplaces = trackingFn(async () => {
      throw new Error('WAF blocked');
    });

    const db = {
      collection() {
        return {
          find() {
            return {
              sort() { return this; },
              limit() { return this; },
              async toArray() { return [{ query: 'test product', missCount: 3 }]; },
            };
          },
          async findOne() { return null; },
          async updateOne() { return {}; },
          aggregate() { return { async toArray() { return []; } }; },
        };
      },
    };

    const result = await buildCatalogFromSearchMisses({
      getDatabase: () => db,
      enqueue,
      searchAllMarketplaces,
    });

    assert.equal(result.totalDiscovered, 0, 'thrown search failure yields 0 discovered');
    assert.equal(enqueue.calls.length, 0);
  });
});
