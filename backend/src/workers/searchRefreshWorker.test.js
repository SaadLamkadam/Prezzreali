/**
 * Search-refresh worker — tickOnce contract.
 *
 * The worker is the load-bearing piece of cache-ahead-of-demand: every
 * production safety property below is locked here.
 *
 *   - Successful refresh ⇒ markRefreshed gets called.
 *   - Failed refresh    ⇒ markRefreshed is NOT called (so the worker
 *                          retries on the next tick, but the prior cache
 *                          envelope stays intact for users in the meantime).
 *   - Empty queue       ⇒ tickOnce returns null and does no work.
 *
 * tickOnce takes its dependencies as opts (DI) so tests can pass clean
 * stubs without touching Mongo, the Express router, or Amazon.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tickOnce } from './searchRefreshWorker.js';

function trackingFn(impl) {
  const calls = [];
  const fn = async (...args) => {
    calls.push(args);
    return impl ? impl(...args) : undefined;
  };
  fn.calls = calls;
  return fn;
}

describe('searchRefreshWorker.tickOnce', () => {
  it('returns null and does no work when the queue has no stale entries', async () => {
    const pickNextStale = trackingFn(() => null);
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({ ok: true }));

    const result = await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    assert.equal(result, null);
    assert.equal(pickNextStale.calls.length, 1);
    assert.equal(refreshSearchCacheFor.calls.length, 0);
    assert.equal(markRefreshed.calls.length, 0);
  });

  it('marks the query refreshed when refreshSearchCacheFor returns ok', async () => {
    const pickNextStale = trackingFn(() => ({
      query: 'iphone 15',
      priority: 100,
      marketplaces: ['DE', 'IT', 'FR', 'ES'],
    }));
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({
      ok: true,
      query: 'iphone 15',
      productCount: 12,
      blockedMarketplaces: [],
    }));

    const result = await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    assert.equal(result.ok, true);
    assert.equal(refreshSearchCacheFor.calls.length, 1);
    assert.equal(markRefreshed.calls.length, 1);
    assert.equal(markRefreshed.calls[0][0], 'iphone 15');
    // Marketplace mask must propagate end-to-end — that's the entire point
    // of Day 5. A regression here silently scrapes FR/ES on a derived query
    // and burns budget for nothing.
    assert.deepEqual(refreshSearchCacheFor.calls[0][1], { marketplaces: ['DE', 'IT', 'FR', 'ES'] });
  });

  it('forwards a narrow marketplace mask (DE+IT only) for derived queries', async () => {
    const pickNextStale = trackingFn(() => ({
      query: 'usb c hub',
      priority: 2,
      marketplaces: ['DE', 'IT'],
    }));
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({
      ok: true,
      query: 'usb c hub',
      productCount: 4,
      blockedMarketplaces: [],
    }));

    await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    assert.deepEqual(refreshSearchCacheFor.calls[0][1], { marketplaces: ['DE', 'IT'] });
  });

  it('omits the marketplaces option when the row has no mask (legacy rows)', async () => {
    const pickNextStale = trackingFn(() => ({ query: 'legacy', priority: 0 }));
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({
      ok: true,
      query: 'legacy',
      productCount: 1,
      blockedMarketplaces: [],
    }));

    await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    // Legacy rows must default to "scrape everything" — never silently drop
    // marketplaces just because the schema migration hasn't run yet.
    assert.deepEqual(refreshSearchCacheFor.calls[0][1], {});
  });

  it('does NOT mark refreshed when the refresh fails — cache stays intact, retry next tick', async () => {
    const pickNextStale = trackingFn(() => ({ query: 'kindle paperwhite', priority: 100 }));
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({
      ok: false,
      query: 'kindle paperwhite',
      productCount: 0,
      blockedMarketplaces: [],
      error: 'WAF blocked',
    }));

    const result = await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    assert.equal(result.ok, false);
    assert.equal(markRefreshed.calls.length, 0);
  });

  it('does NOT mark refreshed when the scrape returns empty (skipped) — preserves prior cache', async () => {
    const pickNextStale = trackingFn(() => ({ query: 'airpods 4', priority: 100 }));
    const markRefreshed = trackingFn(() => true);
    const refreshSearchCacheFor = trackingFn(() => ({
      ok: false,
      query: 'airpods 4',
      productCount: 0,
      blockedMarketplaces: [],
      skipped: 'empty-scrape',
    }));

    const result = await tickOnce({ pickNextStale, markRefreshed, refreshSearchCacheFor });

    assert.equal(result.skipped, 'empty-scrape');
    assert.equal(markRefreshed.calls.length, 0);
  });

  it('passes refreshIntervalMs through to pickNextStale', async () => {
    const pickNextStale = trackingFn(() => null);
    const markRefreshed = trackingFn();
    const refreshSearchCacheFor = trackingFn();

    await tickOnce({
      refreshIntervalMs: 15 * 60 * 1000,
      pickNextStale,
      markRefreshed,
      refreshSearchCacheFor,
    });

    assert.equal(pickNextStale.calls[0][0], 15 * 60 * 1000);
  });
});
