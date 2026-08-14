/**
 * Time-of-day throughput scheduler.
 *
 * Amazon's WAF rules are adjusted dynamically based on traffic load. At
 * 03:00 UTC the ML model has fewer samples to compare against, so the
 * detection threshold for statistical anomalies is more permissive. At
 * 19:00 UTC, when real users flood the site, the threshold tightens.
 *
 * We exploit this by scaling our outbound batch size by hour of day:
 *
 *   - VALLEY hours (overnight): 2× normal throughput
 *   - PEAK hours (morning + evening): 0.3× normal throughput
 *   - other hours: 1.0× (no change)
 *
 * The window definitions are per-marketplace because Amazon's local
 * traffic profile follows the timezone of the marketplace's audience.
 * `getGlobalMultiplier` returns the MIN across all four marketplaces so
 * we throttle on the most-loaded market — never accelerate while ANY
 * market is at peak.
 *
 * All multipliers are env-tunable so ops can adjust without redeploy.
 * Opt-in via `USE_THROUGHPUT_SCHEDULE=true`; when off, refreshWorker
 * uses the fixed batchSize it was started with.
 */

const HOURS = (str) =>
  String(str)
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < 24);

// Windows are UTC. The marketplace's local audience peak corresponds to a
// 1-2h-offset UTC peak depending on the country's timezone (CET = UTC+1/+2).
export const WINDOWS = {
  DE: {
    peak: process.env.PEAK_HOURS_DE ? HOURS(process.env.PEAK_HOURS_DE) : [9, 11, 18, 21],
    valley: process.env.VALLEY_HOURS_DE ? HOURS(process.env.VALLEY_HOURS_DE) : [2, 3, 4, 5],
  },
  IT: {
    peak: process.env.PEAK_HOURS_IT ? HOURS(process.env.PEAK_HOURS_IT) : [9, 11, 18, 21],
    valley: process.env.VALLEY_HOURS_IT ? HOURS(process.env.VALLEY_HOURS_IT) : [2, 3, 4, 5],
  },
  FR: {
    peak: process.env.PEAK_HOURS_FR ? HOURS(process.env.PEAK_HOURS_FR) : [8, 10, 18, 20],
    valley: process.env.VALLEY_HOURS_FR ? HOURS(process.env.VALLEY_HOURS_FR) : [1, 2, 3, 4],
  },
  ES: {
    peak: process.env.PEAK_HOURS_ES ? HOURS(process.env.PEAK_HOURS_ES) : [10, 12, 19, 22],
    valley: process.env.VALLEY_HOURS_ES ? HOURS(process.env.VALLEY_HOURS_ES) : [2, 3, 4, 5],
  },
};

export const PEAK_MULTIPLIER = Number(process.env.THROUGHPUT_PEAK_MULTIPLIER) || 0.3;
export const VALLEY_MULTIPLIER = Number(process.env.THROUGHPUT_VALLEY_MULTIPLIER) || 2.0;
export const DEFAULT_MULTIPLIER = 1.0;

export const BATCH_FLOOR = Number(process.env.BATCH_FLOOR) || 3;
export const BATCH_CEILING = Number(process.env.BATCH_CEILING) || 32;

/**
 * Per-marketplace multiplier at a given UTC hour.
 * Unknown marketplace → 1.0 (defensive: never apply unexpected throttling).
 */
export function getThroughputMultiplier(marketplace, hourUtc) {
  const cfg = WINDOWS[marketplace];
  if (!cfg) return DEFAULT_MULTIPLIER;
  if (!Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > 23) return DEFAULT_MULTIPLIER;
  if (cfg.peak.includes(hourUtc)) return PEAK_MULTIPLIER;
  if (cfg.valley.includes(hourUtc)) return VALLEY_MULTIPLIER;
  return DEFAULT_MULTIPLIER;
}

/**
 * Global multiplier at a given hour: MIN across all four marketplaces.
 * Conservative — never accelerate while ANY market is at peak.
 */
export function getGlobalMultiplier(hourUtc) {
  const markets = Object.keys(WINDOWS);
  return Math.min(...markets.map((m) => getThroughputMultiplier(m, hourUtc)));
}

/**
 * Scale `baseBatch` by the current global multiplier, clamped to
 * [BATCH_FLOOR, BATCH_CEILING].
 */
export function scaleBatch(baseBatch, hourUtc, opts = {}) {
  const min = opts.min ?? BATCH_FLOOR;
  const max = opts.max ?? BATCH_CEILING;
  if (!Number.isFinite(baseBatch) || baseBatch <= 0) return min;
  const mult = getGlobalMultiplier(hourUtc);
  return Math.max(min, Math.min(max, Math.round(baseBatch * mult)));
}
