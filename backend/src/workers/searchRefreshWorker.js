/**
 * Search-refresh worker — keeps the curated hot_queries list warm in
 * search_cache so user requests are served instantly instead of blocking
 * on a 4-marketplace live scrape.
 *
 * Loop shape:
 *   1. Pick the next stale hot query (highest priority, oldest refresh).
 *   2. Run refreshSearchCacheFor(q) — same pipeline as a cold user request.
 *   3. On success, mark the query refreshed.
 *   4. Sleep `tickMs`, repeat.
 *
 * Concurrency: ONE refresh in flight at a time. Hot queries don't need
 * parallelism — they need predictable, polite scrape pressure that keeps
 * us off Amazon's WAF radar. Hammering N queries in parallel is the
 * fastest route into a captcha gate.
 *
 * Trust contract: a failing refresh DOES NOT mark the query as refreshed.
 * The envelope in search_cache stays intact; the worker will retry on the
 * next tick after backoff. Better stale-but-served than fresh-but-empty.
 */

import * as hotQueriesService from '../services/hotQueries.js';
import * as searchRoute from '../routes/search.js';
import * as cacheMetrics from '../services/cacheMetrics.js';
import { recordSearchRefreshTick } from '../services/workerMetrics.js';
import {
  setSearchRefreshWorkerRunning,
  recordSearchRefreshTickState,
} from '../state/workerState.js';
import { logger } from '../utils/logger.js';

let shuttingDown = false;

const DEFAULT_REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 min
const DEFAULT_TICK_MS = 60 * 1000; // poll every 60 s
const DEFAULT_BACKOFF_MS = 5 * 60 * 1000; // back off 5 min on consecutive failures
const MAX_CONSECUTIVE_FAILURES = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Single iteration. Exported so it can be driven from a test, a one-shot
 * cron, or the long-running loop. Returns the result of the refresh
 * attempt or `null` if there was nothing stale to do.
 *
 * Dependencies are taken as opts so tests can substitute them. In
 * production we default to the real service / route imports.
 */
export async function tickOnce({
  refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
  pickNextStale = hotQueriesService.pickNextStale,
  markRefreshed = hotQueriesService.markRefreshed,
  refreshSearchCacheFor = searchRoute.refreshSearchCacheFor,
  metrics = cacheMetrics,
} = {}) {
  const next = await pickNextStale(refreshIntervalMs);
  if (!next) {
    // Record the tick even when nothing was stale, so /api/health/workers
    // can distinguish a healthy idle worker from a stalled one.
    recordSearchRefreshTickState({ ok: true, idle: true });
    return null;
  }

  // Per-query marketplace filter. Seeds (broad) keep all 4; derived (narrow)
  // skip FR+ES. A missing field on legacy rows falls back to scraping all
  // marketplaces — the safe default.
  const marketplaces = Array.isArray(next.marketplaces) && next.marketplaces.length > 0
    ? next.marketplaces
    : undefined;

  metrics.recordRefreshAttempt();
  const result = await refreshSearchCacheFor(next.query, marketplaces ? { marketplaces } : {});

  if (result.ok) {
    await markRefreshed(next.query);
    metrics.recordRefreshSuccess({ marketplaces: result.marketplacesRefreshed });
    recordSearchRefreshTick({ ok: true });
    recordSearchRefreshTickState({ ok: true });
    logger.info(
      {
        query: next.query,
        priority: next.priority,
        productCount: result.productCount,
        marketplacesRefreshed: result.marketplacesRefreshed,
        blockedMarketplaces: result.blockedMarketplaces,
        failedMarketplaces: result.failedMarketplaces,
      },
      'Search-refresh worker: cache warmed'
    );
  } else {
    metrics.recordRefreshFailure({ reason: result.skipped || result.error || 'unknown' });
    recordSearchRefreshTick({ ok: false, error: result.error });
    recordSearchRefreshTickState({ ok: false });
    logger.warn(
      {
        query: next.query,
        skipped: result.skipped,
        error: result.error,
        failedMarketplaces: result.failedMarketplaces,
      },
      'Search-refresh worker: refresh failed; cache left intact'
    );
  }

  return result;
}

export function stopSearchRefreshWorker() {
  shuttingDown = true;
}

/**
 * Long-running loop. Adaptive backoff: after MAX_CONSECUTIVE_FAILURES
 * failed ticks (Amazon down, scraper blocked, etc.) we sleep longer so a
 * stuck system doesn't spam logs and waste CPU.
 */
export async function runSearchRefreshForever({
  refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
  tickMs = DEFAULT_TICK_MS,
  backoffMs = DEFAULT_BACKOFF_MS,
} = {}) {
  shuttingDown = false;
  setSearchRefreshWorkerRunning(true);
  logger.info({ refreshIntervalMs, tickMs }, 'Search-refresh worker started');

  let consecutiveFailures = 0;
  while (!shuttingDown) {
    try {
      const result = await tickOnce({ refreshIntervalMs });
      if (result === null) {
        // Queue is fully fresh — sleep tick and check again.
        consecutiveFailures = 0;
        await sleep(tickMs);
        continue;
      }
      if (result.ok) {
        consecutiveFailures = 0;
        // Polite pacing — even when the queue has more stale entries we
        // wait one tick between refreshes so we don't burst-scrape.
        await sleep(tickMs);
      } else {
        consecutiveFailures += 1;
        const wait = consecutiveFailures >= MAX_CONSECUTIVE_FAILURES ? backoffMs : tickMs;
        await sleep(wait);
      }
    } catch (err) {
      consecutiveFailures += 1;
      logger.error({ err: err.message }, 'Search-refresh worker tick threw');
      await sleep(consecutiveFailures >= MAX_CONSECUTIVE_FAILURES ? backoffMs : tickMs);
    }
  }

  setSearchRefreshWorkerRunning(false);
  logger.info('Search-refresh worker stopped');
}
