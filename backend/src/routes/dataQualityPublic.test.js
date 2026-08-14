import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeCatalogStats } from './dataQualityPublic.js';

function makeDb({ products = [], cronRuns = [] } = {}) {
  return {
    collection(name) {
      if (name === 'products') {
        return {
          async countDocuments(filter) {
            if (!filter) return products.length;
            const elem = filter?.prices?.$elemMatch;
            if (!elem) return products.length;
            return products.filter((p) =>
              (p.prices || []).some(
                (price) =>
                  elem.availabilityStatus.$in.includes(price.availabilityStatus) &&
                  price.basePrice !== null &&
                  price.basePrice !== undefined
              )
            ).length;
          },
          find() {
            const chain = {
              _sort: { 'prices.fetchedAt': -1 },
              _limit: undefined,
              project() { return chain; },
              sort(spec) { chain._sort = spec; return chain; },
              limit(n) { chain._limit = n; return chain; },
              async toArray() {
                const ranked = products
                  .filter((p) => (p.prices || []).some((px) => px.fetchedAt))
                  .map((p) => ({
                    ...p,
                    _maxFetched: Math.max(
                      ...p.prices.map((px) =>
                        px.fetchedAt ? new Date(px.fetchedAt).getTime() : -Infinity
                      )
                    ),
                  }));
                const dir = chain._sort?.['prices.fetchedAt'] === 1 ? 1 : -1;
                ranked.sort((a, b) =>
                  dir === -1
                    ? b._maxFetched - a._maxFetched
                    : a._maxFetched - b._maxFetched
                );
                return ranked.slice(0, chain._limit ?? ranked.length);
              },
            };
            return chain;
          },
        };
      }
      if (name === 'cron_runs') {
        return {
          async findOne(filter, opts) {
            const matches = cronRuns.filter(
              (r) => r.name === filter.name && r.status === filter.status
            );
            matches.sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt));
            return matches[0] ?? null;
          },
        };
      }
      throw new Error(`unexpected collection ${name}`);
    },
  };
}

describe('computeCatalogStats', () => {
  it('reports zero state cleanly when the catalog is empty', async () => {
    const db = makeDb({ products: [], cronRuns: [] });
    const now = new Date('2026-05-07T08:00:00Z').getTime();
    const stats = await computeCatalogStats({ db, now });

    assert.equal(stats.products.total, 0);
    assert.equal(stats.products.purchasable, 0);
    assert.equal(stats.products.purchasableRate, null);
    assert.equal(stats.freshness.newestPriceAt, null);
    assert.equal(stats.freshness.oldestPriceAt, null);
    assert.equal(stats.cron.dailyDeliveryRefreshLastSuccessAt, null);
    assert.equal(stats.cron.dailyDeliveryRefreshStale, true,
      'stale=true when cron has never run');
  });

  it('counts purchasable rows, picks freshness extremes, marks cron fresh', async () => {
    const now = new Date('2026-05-07T08:00:00Z').getTime();
    const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const yesterday = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const oldStamp = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const cronRunAt = new Date(now - 4 * 60 * 60 * 1000); // 4h ago

    const db = makeDb({
      products: [
        {
          asin: 'A',
          prices: [
            { marketplace: 'DE', availabilityStatus: 'available', basePrice: 10, fetchedAt: oneHourAgo },
            { marketplace: 'IT', availabilityStatus: 'unavailable', basePrice: null },
          ],
        },
        {
          asin: 'B',
          prices: [
            { marketplace: 'FR', availabilityStatus: 'restricted', basePrice: 20, fetchedAt: yesterday },
          ],
        },
        {
          asin: 'C',
          prices: [
            { marketplace: 'ES', availabilityStatus: 'unavailable', basePrice: null, fetchedAt: oldStamp },
          ],
        },
      ],
      cronRuns: [
        { name: 'daily-delivery-refresh', status: 'success', finishedAt: cronRunAt, enqueued: 42 },
      ],
    });

    const stats = await computeCatalogStats({ db, now });
    assert.equal(stats.products.total, 3);
    assert.equal(stats.products.purchasable, 2);
    assert.ok(Math.abs(stats.products.purchasableRate - 2 / 3) < 1e-9);
    assert.equal(stats.freshness.newestPriceAt, oneHourAgo);
    assert.equal(stats.freshness.oldestPriceAt, oldStamp);
    assert.equal(stats.cron.dailyDeliveryRefreshLastSuccessAt, cronRunAt.toISOString());
    assert.equal(stats.cron.dailyDeliveryRefreshLastEnqueued, 42);
    assert.equal(stats.cron.dailyDeliveryRefreshStale, false);
  });

  it('flags the cron stale when the last success is older than 26h', async () => {
    const now = new Date('2026-05-07T08:00:00Z').getTime();
    const longAgo = new Date(now - 30 * 60 * 60 * 1000); // 30h ago
    const db = makeDb({
      products: [],
      cronRuns: [
        { name: 'daily-delivery-refresh', status: 'success', finishedAt: longAgo, enqueued: 0 },
      ],
    });
    const stats = await computeCatalogStats({ db, now });
    assert.equal(stats.cron.dailyDeliveryRefreshStale, true);
  });
});
