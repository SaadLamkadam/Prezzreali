/**
 * Sitemap watcher — integration tests with stub fetcher + fake db +
 * stub enqueue. Locks the end-to-end flow:
 *   index XML → child XML → ASIN/lastmod → diff → enqueue.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { tickOnce, runSitemapWatcherForever } from './sitemapWatcher.js';
import {
  SITEMAP_STATE_COLLECTION,
  SITEMAP_HTTP_STATE_COLLECTION,
} from '../services/sitemapState.js';

const INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://www.amazon.de/sitemap-products-1.xml</loc>
    <lastmod>2026-05-14</lastmod>
  </sitemap>
</sitemapindex>`;

const INDEX_XML_T2 = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://www.amazon.de/sitemap-products-1.xml</loc>
    <lastmod>2026-05-15</lastmod>
  </sitemap>
</sitemapindex>`;

const URLSET_XML_T1 = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://www.amazon.de/dp/B0TRACKED1</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/dp/B0TRACKED2</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/dp/B0UNTRACK1</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/help/customer/display.html</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </url>
</urlset>`;

const URLSET_XML_T2 = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://www.amazon.de/dp/B0TRACKED1</loc>
    <lastmod>2026-05-14T18:00:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/dp/B0TRACKED2</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </url>
</urlset>`;

function makeFakeDb() {
  const collections = {
    [SITEMAP_STATE_COLLECTION]: [],
    [SITEMAP_HTTP_STATE_COLLECTION]: [],
  };
  function matches(doc, filter) {
    for (const k of Object.keys(filter || {})) if (doc[k] !== filter[k]) return false;
    return true;
  }
  return {
    collection(name) {
      if (!(name in collections)) collections[name] = [];
      const data = collections[name];
      return {
        async findOne(filter) {
          return data.find((d) => matches(d, filter)) || null;
        },
        async updateOne(filter, update, opts) {
          const i = data.findIndex((d) => matches(d, filter));
          if (i >= 0) {
            data[i] = { ...data[i], ...(update.$set || {}) };
            return { matchedCount: 1, upsertedCount: 0 };
          }
          if (opts?.upsert) {
            data.push({ ...filter, ...(update.$set || {}) });
            return { matchedCount: 0, upsertedCount: 1 };
          }
          return { matchedCount: 0, upsertedCount: 0 };
        },
      };
    },
    _state: () => collections,
  };
}

function makeFetcher(map, calls = []) {
  return async function fakeGotScraping(options) {
    const { url } = options;
    calls.push(options);
    if (url in map) {
      const v = map[url];
      if (typeof v === 'object' && 'status' in v) {
        return {
          statusCode: v.status,
          body: v.body || '',
          headers: v.headers || {},
        };
      }
      return { statusCode: 200, body: v, headers: {} };
    }
    return { statusCode: 404, body: '', headers: {} };
  };
}

function makeIsAsinTracked(set) {
  return async (asin) => set.has(asin);
}

function makeRecordingEnqueue() {
  const calls = [];
  async function enqueueFn(job) {
    calls.push(job);
  }
  return { enqueueFn, calls };
}

const QUIET_LOGGER = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

describe('sitemapWatcher.tickOnce', () => {
  let db, fetcher, isAsinTracked, recording;

  beforeEach(() => {
    db = makeFakeDb();
    fetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': INDEX_XML,
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T1,
    });
    isAsinTracked = makeIsAsinTracked(new Set(['B0TRACKED1', 'B0TRACKED2']));
    recording = makeRecordingEnqueue();
  });

  it('baselines only tracked ASINs without flooding the queue', async () => {
    const summary = await tickOnce({
      db,
      isAsinTracked,
      fetcher,
      enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER,
      marketplaces: ['DE'],
    });

    assert.equal(summary.perMarketplace.DE.tracked, 2);
    assert.equal(summary.perMarketplace.DE.enqueued, 0);
    assert.equal(summary.totalEnqueued, 0);
    assert.equal(recording.calls.length, 0);
  });

  it('idempotent: second tick with unchanged lastmod enqueues nothing', async () => {
    await tickOnce({
      db,
      isAsinTracked,
      fetcher,
      enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER,
      marketplaces: ['DE'],
    });
    recording.calls.length = 0;

    const summary2 = await tickOnce({
      db,
      isAsinTracked,
      fetcher,
      enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER,
      marketplaces: ['DE'],
    });

    assert.equal(summary2.totalEnqueued, 0);
    assert.equal(recording.calls.length, 0);
    assert.equal(summary2.perMarketplace.DE.skippedUnchanged, 0);
  });

  it('checks a child conditionally even when the index lastmod is unchanged', async () => {
    await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    recording.calls.length = 0;

    const fetcher2 = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': INDEX_XML,
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T2,
    });
    const summary = await tickOnce({
      db, isAsinTracked, fetcher: fetcher2, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });

    assert.equal(summary.totalEnqueued, 1);
    assert.equal(recording.calls[0].asin, 'B0TRACKED1');
  });

  it('second tick with changed lastmod enqueues the changed ASIN only', async () => {
    // First tick records baseline
    await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    recording.calls.length = 0;

    // Second tick: switch fetcher to T2 (B0TRACKED1 bumps, B0TRACKED2 stays)
    const fetcher2 = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': INDEX_XML_T2,
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T2,
    });
    const summary = await tickOnce({
      db, isAsinTracked, fetcher: fetcher2, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });

    assert.equal(summary.totalEnqueued, 1);
    assert.equal(recording.calls.length, 1);
    assert.equal(recording.calls[0].asin, 'B0TRACKED1');
    assert.equal(recording.calls[0].priority, 100); // PRIORITY.HIGH
    assert.equal(recording.calls[0].promote, true);
    assert.equal(recording.calls[0].reason, 'sitemap-lastmod-changed');
    assert.equal(recording.calls[0].type, 'hydrate');
    assert.equal(recording.calls[0].marketplace, 'DE');
  });

  it('failed sitemap fetch (non-200) increments errors and does not enqueue', async () => {
    const fetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': { status: 503, body: '' },
    });
    const summary = await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.equal(summary.perMarketplace.DE.errors, 1);
    assert.equal(summary.totalEnqueued, 0);
    assert.equal(recording.calls.length, 0);
  });

  it('uses ETag validators and stops the tick on a 304 index response', async () => {
    const calls = [];
    const firstFetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': {
        status: 200,
        body: INDEX_XML,
        headers: { etag: '"index-v1"' },
      },
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T1,
    });
    await tickOnce({
      db, isAsinTracked, fetcher: firstFetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });

    const conditionalFetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': {
        status: 304,
        headers: { etag: '"index-v1"' },
      },
    }, calls);
    const summary = await tickOnce({
      db, isAsinTracked, fetcher: conditionalFetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers['If-None-Match'], '"index-v1"');
    assert.equal(summary.perMarketplace.DE.skippedUnchanged, 1);
  });

  it('isAsinTracked throwing is treated as untracked, never crashes the tick', async () => {
    const summary = await tickOnce({
      db,
      isAsinTracked: async () => { throw new Error('catalog db down'); },
      fetcher,
      enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER,
      marketplaces: ['DE'],
    });
    assert.equal(summary.totalEnqueued, 0);
    assert.equal(recording.calls.length, 0);
  });

  it('enqueue throwing increments errors but tick continues', async () => {
    let shouldFail = true;
    const retryingEnqueue = async (job) => {
      if (shouldFail) throw new Error('queue down');
      recording.enqueueFn(job);
    };
    await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    const changedFetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': INDEX_XML_T2,
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T2,
    });
    const summary = await tickOnce({
      db, isAsinTracked, fetcher: changedFetcher, enqueueFn: retryingEnqueue,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.equal(summary.perMarketplace.DE.errors, 1);
    assert.equal(summary.totalEnqueued, 0);

    shouldFail = false;
    const retrySummary = await tickOnce({
      db, isAsinTracked, fetcher: changedFetcher, enqueueFn: retryingEnqueue,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.equal(retrySummary.totalEnqueued, 1);
    assert.equal(recording.calls.at(-1).asin, 'B0TRACKED1');
  });

  it('retries a change after a transient sitemap_state read failure', async () => {
    await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });

    let failNextStateRead = true;
    const flakyDb = {
      ...db,
      collection(name) {
        const collection = db.collection(name);
        if (name !== SITEMAP_STATE_COLLECTION) return collection;
        return {
          ...collection,
          async findOne(filter) {
            if (failNextStateRead) {
              failNextStateRead = false;
              throw new Error('transient mongo read');
            }
            return collection.findOne(filter);
          },
        };
      },
    };
    const changedFetcher = makeFetcher({
      'https://www.amazon.de/sitemap-br-sitemap_index.xml': INDEX_XML_T2,
      'https://www.amazon.de/sitemap-products-1.xml': URLSET_XML_T2,
    });

    const failedSummary = await tickOnce({
      db: flakyDb, isAsinTracked, fetcher: changedFetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.equal(failedSummary.totalEnqueued, 0);
    assert.equal(failedSummary.perMarketplace.DE.errors, 1);

    const retrySummary = await tickOnce({
      db, isAsinTracked, fetcher: changedFetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.equal(retrySummary.totalEnqueued, 1);
    assert.equal(recording.calls.at(-1).asin, 'B0TRACKED1');
  });

  it('returns a structured summary suitable for /api/health/workers', async () => {
    const summary = await tickOnce({
      db, isAsinTracked, fetcher, enqueueFn: recording.enqueueFn,
      logger: QUIET_LOGGER, marketplaces: ['DE'],
    });
    assert.ok(summary.startedAt);
    assert.ok(summary.completedAt);
    assert.ok(summary.perMarketplace.DE);
    assert.equal(typeof summary.totalEnqueued, 'number');
  });
});

describe('runSitemapWatcherForever — lifecycle', () => {
  it('logs disabled and returns immediately when SITEMAP_WATCHER_ENABLED is not set', async () => {
    const logs = [];
    const logger = {
      info: (...args) => logs.push(args),
      warn: () => {},
      error: () => {},
    };
    await runSitemapWatcherForever({
      db: makeFakeDb(),
      isAsinTracked: async () => false,
      logger,
      enabled: false,
    });
    // The first info call should mention disabled.
    assert.ok(
      logs.some((l) => JSON.stringify(l).toLowerCase().includes('disabled')),
      'expected disabled log line'
    );
  });
});
