import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueHydrationForProducts } from './search.js';
import { PRIORITY } from '../services/refreshQueue.js';

describe('search route hydration enqueue guarantee', () => {
  let enqueuedJobs;

  beforeEach(() => {
    enqueuedJobs = [];
  });

  it('enqueues all 4 marketplaces even when scraper only returned IT cards', async () => {
    const scrapedProducts = [{
      asin: 'B0TEST00001',
      canonicalTitle: 'Test Product',
      prices: [{ marketplace: 'IT', basePrice: 99.99, source: 'search-scrape' }],
    }];

    await enqueueHydrationForProducts(scrapedProducts, async (job) => {
      enqueuedJobs.push(job);
    });

    const marketplaces = enqueuedJobs.map((job) => job.marketplace);
    assert.deepEqual(marketplaces.sort(), ['DE', 'ES', 'FR', 'IT']);
  });

  it('does not duplicate-enqueue when all 4 scraped successfully', async () => {
    const scrapedProducts = [{
      asin: 'B0TEST00002',
      canonicalTitle: 'Test Product 2',
      prices: ['DE', 'IT', 'FR', 'ES'].map((marketplace) => ({
        marketplace,
        basePrice: 50,
        source: 'search-scrape',
      })),
    }];

    await enqueueHydrationForProducts(scrapedProducts, async (job) => {
      enqueuedJobs.push(job);
    });

    assert.equal(enqueuedJobs.length, 4);
    assert.deepEqual(enqueuedJobs.map((job) => job.marketplace).sort(), ['DE', 'ES', 'FR', 'IT']);
  });

  it('assigns HIGH priority to marketplaces missing from scrape results', async () => {
    const scrapedProducts = [{
      asin: 'B0TEST00003',
      canonicalTitle: 'Test 3',
      prices: [{ marketplace: 'IT', basePrice: 80, source: 'search-scrape' }],
    }];

    await enqueueHydrationForProducts(scrapedProducts, async (job) => {
      enqueuedJobs.push(job);
    });

    const missingJobs = enqueuedJobs.filter((job) => job.marketplace !== 'IT');
    assert.ok(missingJobs.every((job) => job.priority === PRIORITY.HIGH));
    assert.equal(enqueuedJobs.find((job) => job.marketplace === 'IT').priority, PRIORITY.HIGH);
  });

  it('marks only admitted top-N offers pending and leaves deferred work absent', async () => {
    const products = [
      { asin: 'B000000001', prices: [] },
      { asin: 'B000000002', prices: [] },
      { asin: 'B000000003', prices: [] },
    ];

    const jobs = await enqueueHydrationForProducts(
      products,
      async (job) => enqueuedJobs.push(job),
      {
        maxRefreshJobs: 2,
        demandSignalsLoader: async () => new Map(),
      }
    );

    assert.equal(jobs.length, 2);
    assert.equal(enqueuedJobs.length, 2);
    const priceRows = products.flatMap((product) => product.prices);
    assert.equal(priceRows.length, 2);
    assert.ok(priceRows.every((price) => price.needsHydration === true));
    assert.deepEqual(
      new Set(priceRows.map((price) => `${price.marketplace}:${price.source}`)),
      new Set(['DE:demand-swr-queued', 'IT:demand-swr-queued'])
    );
  });

  it('does not spend top-N capacity on an already-fresh resolved offer', async () => {
    const products = [{
      asin: 'B000000004',
      prices: [{
        marketplace: 'DE',
        basePrice: 100,
        lastChecked: new Date(),
        availabilityStatus: 'available',
        needsHydration: false,
      }],
    }];

    await enqueueHydrationForProducts(
      products,
      async (job) => enqueuedJobs.push(job),
      {
        maxRefreshJobs: 1,
        demandSignalsLoader: async () => new Map(),
      }
    );

    assert.equal(enqueuedJobs.length, 1);
    assert.notEqual(enqueuedJobs[0].marketplace, 'DE');
  });
});
