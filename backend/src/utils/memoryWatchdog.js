/**
 * Heap watchdog — converts a hard OOM crash into a clean, scheduled recycle.
 *
 * WHY: the always-on hydration workers (refresh / catalog / search-refresh) run
 * in the same process as the API and leak slowly (retained got-scraping agents,
 * cheerio trees, Amazon session objects). With NODE_OPTIONS=--max-old-space-size
 * capped at 768MB the process reaches V8's heap limit after a few hours and dies
 * with FATAL "Reached heap limit". A hard FATAL can crash-loop and take the
 * public API down (Railway 502/000), as happened 2026-06-11.
 *
 * This watchdog watches heapUsed and, when it crosses a safe threshold BELOW the
 * V8 limit, drains the workers and exits non-zero so Railway restarts a fresh
 * process. The API is unavailable only for the few seconds of a restart instead
 * of a hard crash-loop. It is a safety net, not a substitute for fixing the
 * leak — but it keeps the site up.
 *
 * Disabled by default in non-worker processes: only start it where the leaky
 * workers actually run.
 */

import { logger } from './logger.js';

const DEFAULT_THRESHOLD_MB = 620; // headroom below the 768MB V8 limit
const CHECK_INTERVAL_MS = 30_000;
const MB = 1024 * 1024;

let timer = null;

/**
 * @param {Object} opts
 * @param {number} [opts.thresholdMb] heapUsed ceiling before recycle
 * @param {() => void | Promise<void>} [opts.onDrain] graceful worker stop hook
 * @returns {() => void} stop function
 */
export function startMemoryWatchdog({ thresholdMb, onDrain } = {}) {
  const limit = Number(process.env.HEAP_RESTART_MB) || thresholdMb || DEFAULT_THRESHOLD_MB;
  let recycling = false;

  logger.info({ thresholdMb: limit, intervalMs: CHECK_INTERVAL_MS }, 'Memory watchdog started');

  timer = setInterval(async () => {
    if (recycling) return;
    const { heapUsed, rss } = process.memoryUsage();
    const heapMb = Math.round(heapUsed / MB);
    if (heapMb < limit) return;

    recycling = true;
    logger.warn(
      { heapMb, rssMb: Math.round(rss / MB), thresholdMb: limit },
      'Heap above threshold — recycling process to avoid hard OOM',
    );

    try {
      if (onDrain) await onDrain();
    } catch (err) {
      logger.warn({ err: err?.message || String(err) }, 'Watchdog drain hook failed — exiting anyway');
    }

    // Give in-flight requests/logs a moment to flush, then exit non-zero so the
    // platform restart policy brings up a fresh process.
    setTimeout(() => process.exit(1), 2_000);
  }, CHECK_INTERVAL_MS);

  if (timer.unref) timer.unref();
  return () => { if (timer) clearInterval(timer); timer = null; };
}
