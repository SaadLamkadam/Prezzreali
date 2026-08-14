/**
 * Sitemap watcher — polls Amazon's public sitemaps to detect which ASINs
 * have actually changed, then enqueues those into the refresh queue at
 * HIGH priority so the next worker tick scrapes them ahead of the normal
 * rotation without competing with user-triggered CRITICAL work.
 *
 * Why this exists:
 *   Every blind re-scrape consumes session risk + WAF tokens. Sitemap
 *   <lastmod> values are publicly published, free to fetch, and bump
 *   when the product page (and price) actually changes. Targeting the
 *   real changed set cuts scrape volume without losing freshness.
 *
 * Trust + Worker Lifecycle contract:
 *   - Headless background worker. Public routes must never trigger this.
 *   - Gated by SITEMAP_WATCHER_ENABLED=true (Worker Lifecycle Rule).
 *   - When disabled, logs one clear "disabled" line and exits.
 *   - On enable, ticks every WATCHER_INTERVAL_MS (default 2h).
 *
 * Loop shape (tickOnce):
 *   1. For each marketplace, fetch sitemap index → list of child sitemaps.
 *   2. Conditionally fetch each child using ETag/Last-Modified validators.
 *   3. Extract (ASIN, lastmod) entries, filter to tracked
 *      catalog.
 *   4. For each tracked entry: classifySitemapChange vs prior row in
 *      sitemap_state. Baseline first-seen values without enqueueing; only
 *      a later 'changed' verdict becomes a HIGH-priority hydration job with
 *      reason='sitemap-lastmod-changed'.
 *   5. Upsert sitemap_state for every observed entry.
 *   6. Return per-marketplace summary: { fetched, tracked, enqueued }.
 *
 * Filtering against the tracked catalog is critical: Amazon's sitemaps
 * cover tens of millions of ASINs; enqueueing all of them would be
 * pointless and immediately blow the queue.
 */

import { gotScraping } from 'got-scraping';

import {
  parseSitemapIndex,
  parseSitemapUrlset,
  extractAsinFromUrl,
  marketplaceFromSitemapUrl,
} from '../services/sitemapFetcher.js';
import {
  readSitemapStateStrict,
  upsertSitemapState,
  classifySitemapChange,
  readSitemapHttpState,
  upsertSitemapHttpState,
} from '../services/sitemapState.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import {
  setSitemapWatcherRunning,
  recordSitemapWatcherTick,
} from '../state/workerState.js';
import { logger as defaultLogger } from '../utils/logger.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

const SITEMAP_INDEX_URL = {
  DE: 'https://www.amazon.de/sitemap-br-sitemap_index.xml',
  IT: 'https://www.amazon.it/sitemap-br-sitemap_index.xml',
  FR: 'https://www.amazon.fr/sitemap-br-sitemap_index.xml',
  ES: 'https://www.amazon.es/sitemap-br-sitemap_index.xml',
};

const DEFAULT_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2h

/**
 * Fetch a sitemap URL and return its body as a string. Uses got-scraping
 * to pick up a realistic UA / accept-language so we look like a normal
 * sitemap crawler — but conservatively, no cookies, no glow setup.
 *
 * Returns null on any non-200 or error. Sitemap fetches are advisory:
 * a transient 503 just means we miss the signal this cycle, not that we
 * fail loudly.
 */
async function fetchSitemap(url, {
  db,
  logger = defaultLogger,
  fetcher = gotScraping,
} = {}) {
  const prior = await readSitemapHttpState(db, url);
  const headers = {};
  if (prior?.etag) headers['If-None-Match'] = prior.etag;
  if (prior?.lastModified) headers['If-Modified-Since'] = prior.lastModified;

  try {
    const res = await fetcher({
      url,
      method: 'GET',
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      throwHttpErrors: false,
      decompress: true,
      timeout: { request: 15000 },
      headerGeneratorOptions: {
        browsers: [{ name: 'chrome', minVersion: 120 }],
        devices: ['desktop'],
      },
    });
    if (res.statusCode === 304) {
      return { body: null, notModified: true, prior, responseHeaders: res.headers || {} };
    }
    if (res.statusCode !== 200) {
      logger.warn(
        { url, status: res.statusCode },
        'Sitemap fetch non-200; skipping this cycle'
      );
      return null;
    }
    return {
      body: res.body || null,
      notModified: false,
      prior,
      responseHeaders: res.headers || {},
    };
  } catch (err) {
    logger.warn({ url, err: err.message }, 'Sitemap fetch failed');
    return null;
  }
}

/**
 * Run one watcher tick. Returns a summary suitable for logging /
 * /api/health/workers. Never throws — all errors are caught and logged.
 *
 * @param {{
 *   db: object,
 *   isAsinTracked: (asin: string) => Promise<boolean>,
 *   logger?: object,
 *   fetcher?: function,
 *   enqueueFn?: function,
 *   marketplaces?: string[],
 * }} deps
 */
export async function tickOnce({
  db,
  isAsinTracked,
  logger = defaultLogger,
  fetcher = gotScraping,
  enqueueFn = enqueue,
  marketplaces = MARKETPLACES,
}) {
  const summary = {
    startedAt: new Date().toISOString(),
    perMarketplace: {},
    totalEnqueued: 0,
  };

  for (const mp of marketplaces) {
    const mpSummary = {
      fetched: 0,
      tracked: 0,
      enqueued: 0,
      skippedUnchanged: 0,
      errors: 0,
    };
    summary.perMarketplace[mp] = mpSummary;

    const indexUrl = SITEMAP_INDEX_URL[mp];
    if (!indexUrl) {
      logger.warn({ marketplace: mp }, 'No sitemap index URL configured');
      mpSummary.errors += 1;
      continue;
    }

    const indexResponse = await fetchSitemap(indexUrl, { db, logger, fetcher });
    if (!indexResponse) {
      mpSummary.errors += 1;
      continue;
    }
    if (indexResponse.notModified) {
      mpSummary.skippedUnchanged += 1;
      continue;
    }

    const childSitemaps = parseSitemapIndex(indexResponse.body);
    if (childSitemaps.length === 0) {
      logger.warn({ marketplace: mp, indexUrl }, 'Sitemap index parsed to zero children');
      mpSummary.errors += 1;
      continue;
    }
    let indexFullyProcessed = true;

    for (const child of childSitemaps) {
      const inferredMp = marketplaceFromSitemapUrl(child.loc) || mp;
      if (inferredMp !== mp) continue; // cross-marketplace link, skip

      // Child lastmod is only a hint. Always issue a conditional request so
      // an ETag/body change is observed even when lastmod is unchanged.
      const childResponse = await fetchSitemap(child.loc, { db, logger, fetcher });
      if (!childResponse) {
        indexFullyProcessed = false;
        mpSummary.errors += 1;
        continue;
      }
      if (childResponse.notModified) {
        mpSummary.skippedUnchanged += 1;
        continue;
      }

      const entries = parseSitemapUrlset(childResponse.body);
      if (entries.length === 0) {
        logger.warn({ marketplace: mp, url: child.loc }, 'Child sitemap parsed to zero entries');
        indexFullyProcessed = false;
        mpSummary.errors += 1;
        continue;
      }
      mpSummary.fetched += entries.length;
      let childFullyProcessed = true;

      for (const entry of entries) {
        const asin = extractAsinFromUrl(entry.loc);
        if (!asin) continue;

        let tracked = false;
        try {
          tracked = await isAsinTracked(asin);
        } catch (err) {
          logger.warn(
            { err: err.message, asin, marketplace: mp },
            'isAsinTracked threw — treating as untracked'
          );
          childFullyProcessed = false;
          mpSummary.errors += 1;
          tracked = false;
        }
        if (!tracked) continue;
        mpSummary.tracked += 1;

        let prior;
        try {
          prior = await readSitemapStateStrict(db, { asin, marketplace: mp });
        } catch (err) {
          logger.warn(
            { err: err.message, asin, marketplace: mp },
            'sitemap_state strict read failed; retaining change for retry'
          );
          childFullyProcessed = false;
          mpSummary.errors += 1;
          continue;
        }
        const verdict = classifySitemapChange(
          { lastmod: entry.lastmod },
          prior
        );

        // First observation is a baseline, not proof of a change. Enqueueing
        // it would flood an existing catalog when the watcher is enabled.
        if (verdict === 'changed') {
          try {
            await enqueueFn({
              type: 'hydrate',
              asin,
              marketplace: mp,
              priority: PRIORITY.HIGH,
              promote: true,
              reason: 'sitemap-lastmod-changed',
            });
            const statePersisted = await upsertSitemapState(db, {
              asin,
              marketplace: mp,
              lastmod: entry.lastmod,
            });
            if (statePersisted) {
              mpSummary.enqueued += 1;
              summary.totalEnqueued += 1;
            } else {
              childFullyProcessed = false;
              mpSummary.errors += 1;
            }
          } catch (err) {
            logger.warn(
              { err: err.message, asin, marketplace: mp },
              'Sitemap enqueue failed'
            );
            childFullyProcessed = false;
            mpSummary.errors += 1;
          }
        } else if (entry.lastmod !== null) {
          const statePersisted = await upsertSitemapState(db, {
            asin,
            marketplace: mp,
            lastmod: entry.lastmod,
          });
          if (!statePersisted) {
            childFullyProcessed = false;
            mpSummary.errors += 1;
          }
        }
      }

      // Commit the child resource validators only after every tracked entry
      // was safely processed. If anything failed, the next tick re-fetches the
      // child; already-enqueued jobs dedupe while missed changes retry.
      if (childFullyProcessed) {
        const childStatePersisted = await upsertSitemapHttpState(db, {
          url: child.loc,
          etag: childResponse.responseHeaders.etag ?? null,
          lastModified: childResponse.responseHeaders['last-modified'] ?? null,
          lastmod: child.lastmod,
        });
        if (!childStatePersisted) {
          indexFullyProcessed = false;
          mpSummary.errors += 1;
        }
      } else {
        indexFullyProcessed = false;
      }
    }

    if (indexFullyProcessed) {
      const indexStatePersisted = await upsertSitemapHttpState(db, {
        url: indexUrl,
        etag: indexResponse.responseHeaders.etag ?? null,
        lastModified: indexResponse.responseHeaders['last-modified'] ?? null,
        lastmod: null,
      });
      if (!indexStatePersisted) mpSummary.errors += 1;
    }
  }

  summary.completedAt = new Date().toISOString();
  logger.info({ summary }, 'Sitemap watcher tick complete');
  return summary;
}

let shuttingDown = false;

export function stopSitemapWatcher() {
  shuttingDown = true;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Long-running loop. Sleeps `intervalMs` between ticks. Calls tickOnce
 * with the same deps. Caller is responsible for stopping via
 * stopSitemapWatcher() on shutdown.
 *
 * If SITEMAP_WATCHER_ENABLED is unset/false at call time, logs a single
 * "disabled" line and returns immediately without starting the loop —
 * matches the contract of refreshWorker / catalogCrawler.
 */
export async function runSitemapWatcherForever({
  db,
  isAsinTracked,
  intervalMs = Math.max(
    60_000,
    Number.parseInt(process.env.SITEMAP_WATCHER_INTERVAL_MS, 10) || DEFAULT_INTERVAL_MS
  ),
  logger = defaultLogger,
  enabled = process.env.SITEMAP_WATCHER_ENABLED === 'true',
} = {}) {
  if (!enabled) {
    logger.info('Sitemap watcher disabled (SITEMAP_WATCHER_ENABLED!=true)');
    return;
  }
  shuttingDown = false;
  setSitemapWatcherRunning(true);
  logger.info({ intervalMs }, 'Sitemap watcher started');
  while (!shuttingDown) {
    try {
      const summary = await tickOnce({ db, isAsinTracked, logger });
      recordSitemapWatcherTick({ ok: true, summary });
    } catch (err) {
      logger.error({ err: err.message }, 'Sitemap watcher tick threw');
      recordSitemapWatcherTick({ ok: false, summary: null });
    }
    if (shuttingDown) break;
    await sleep(intervalMs);
  }
  setSitemapWatcherRunning(false);
  logger.info('Sitemap watcher stopped');
}
