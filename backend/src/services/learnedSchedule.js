/**
 * Learned scheduling — pure aggregator + lookup over worker_metrics_hourly.
 *
 * Premise:
 *   The hydration worker fails more often in certain (marketplace, hourUTC)
 *   buckets — Amazon's WAF is tighter at peak hours, certain marketplaces
 *   harden faster, etc. We already record per-marketplace success/failure
 *   counts in worker_metrics_hourly. Aggregating that into a small lookup
 *   table lets the scraper back off in low-success windows without code
 *   changes.
 *
 *   This module is pure functions + storage. When USE_LEARNED_SCHEDULE=true,
 *   refreshWorker converts the delay multiplier into a conservative
 *   per-marketplace concurrency cap. Healthy marketplaces retain their normal
 *   cap while poor marketplace/hour buckets slow independently.
 *
 * Schema in scrape_schedule_hints:
 *   { marketplace, hourUtc, attempts, successes, successRate,
 *     recommendedDelayMultiplier, updatedAt }
 *
 * Trust semantics:
 *   This module never elevates shippingPriceSource and never gates
 *   user-visible results. It only adjusts the *pace* of background
 *   scraping.
 */

import { logger } from '../utils/logger.js';

export const SCHEDULE_HINTS_COLLECTION = 'scrape_schedule_hints';
export const DEFAULT_MIN_OBSERVATIONS = 50;
export const DEFAULT_TARGET_SUCCESS_RATE = 0.85;
export const DEFAULT_BACKOFF_FACTOR = 3;
export const MAX_DELAY_MULTIPLIER = 5;
const MARKETPLACES = ['DE', 'IT', 'FR', 'ES', 'UK'];

/**
 * Aggregate worker_metrics_hourly rollups into (marketplace, hourUtc) hints.
 *
 * Pure function — no IO. Input is the rollups array returned by
 * getRecentWorkerRollups. Output is the hint set ready to persist.
 *
 * Buckets with fewer than `minObservations` attempts are dropped — small
 * samples cannot reliably distinguish a bad hour from random noise.
 *
 * @param {Array<{
 *   hour: Date|string,
 *   byMarketplace: Record<string, { attempts?: number, successes?: number, failures?: number }>
 * }>} rollups
 * @param {{
 *   minObservations?: number,
 *   targetSuccessRate?: number,
 *   backoffFactor?: number,
 * }} [opts]
 * @returns {Array<{
 *   marketplace: string,
 *   hourUtc: number,
 *   attempts: number,
 *   successes: number,
 *   successRate: number,
 *   recommendedDelayMultiplier: number,
 * }>}
 */
export function aggregateHourlyRollups(rollups, opts = {}) {
  const {
    minObservations = DEFAULT_MIN_OBSERVATIONS,
    targetSuccessRate = DEFAULT_TARGET_SUCCESS_RATE,
    backoffFactor = DEFAULT_BACKOFF_FACTOR,
  } = opts;
  if (!Array.isArray(rollups)) return [];

  // Accumulator: { [`${mp}|${hour}`]: { mp, hour, attempts, successes } }
  const acc = new Map();

  for (const row of rollups) {
    if (!row || !row.hour) continue;
    const hour = row.hour instanceof Date ? row.hour : new Date(row.hour);
    if (Number.isNaN(hour.getTime())) continue;
    const hourUtc = hour.getUTCHours();

    const byMp = row.byMarketplace || {};
    for (const mp of MARKETPLACES) {
      const m = byMp[mp];
      if (!m) continue;
      const attempts = Number(m.attempts) || 0;
      const successes = Number(m.successes) || 0;
      if (attempts === 0) continue;

      const key = `${mp}|${hourUtc}`;
      const cur = acc.get(key) || { mp, hourUtc, attempts: 0, successes: 0 };
      cur.attempts += attempts;
      cur.successes += successes;
      acc.set(key, cur);
    }
  }

  const hints = [];
  for (const { mp, hourUtc, attempts, successes } of acc.values()) {
    if (attempts < minObservations) continue;
    const successRate = successes / attempts;
    const recommendedDelayMultiplier = computeDelayMultiplier(
      successRate,
      targetSuccessRate,
      backoffFactor
    );
    hints.push({
      marketplace: mp,
      hourUtc,
      attempts,
      successes,
      successRate,
      recommendedDelayMultiplier,
    });
  }
  return hints;
}

/**
 * Map a success rate to a delay multiplier. successRate >= target → 1.0
 * (no slowdown). Below target → 1 + (target - successRate) * factor,
 * capped at MAX_DELAY_MULTIPLIER. Pure function.
 *
 * @param {number} successRate     0..1
 * @param {number} targetSuccessRate
 * @param {number} backoffFactor
 * @returns {number}               1.0..MAX_DELAY_MULTIPLIER
 */
export function computeDelayMultiplier(
  successRate,
  targetSuccessRate = DEFAULT_TARGET_SUCCESS_RATE,
  backoffFactor = DEFAULT_BACKOFF_FACTOR
) {
  if (typeof successRate !== 'number' || Number.isNaN(successRate)) return 1;
  if (successRate >= targetSuccessRate) return 1;
  const gap = targetSuccessRate - successRate;
  const mult = 1 + gap * backoffFactor;
  return Math.min(MAX_DELAY_MULTIPLIER, mult);
}

/**
 * Lookup the delay multiplier for a (marketplace, hourUtc) from a hint set.
 * Pure function — no IO. Falls back to 1.0 when:
 *   - no matching hint
 *   - sample size below safety floor (defensive: even if persist layer
 *     somehow lets a small-sample hint through, we ignore it)
 *
 * Hints is the Map returned by readScheduleHints. Caller in production
 * holds it in process memory and refreshes periodically (cheap; the
 * lookup table is tiny — 24 hours × 5 marketplaces = 120 rows max).
 *
 * @param {Map<string, { successRate: number, recommendedDelayMultiplier: number, attempts: number }>} hints
 * @param {{ marketplace: string, hourUtc: number, minObservations?: number }} query
 * @returns {number}
 */
export function getDelayMultiplier(hints, { marketplace, hourUtc, minObservations = DEFAULT_MIN_OBSERVATIONS }) {
  if (!hints || typeof hints.get !== 'function') return 1;
  if (typeof marketplace !== 'string') return 1;
  if (typeof hourUtc !== 'number' || hourUtc < 0 || hourUtc > 23) return 1;
  const hint = hints.get(`${marketplace}|${hourUtc}`);
  if (!hint) return 1;
  if ((hint.attempts || 0) < minObservations) return 1;
  const mult = Number(hint.recommendedDelayMultiplier);
  if (!Number.isFinite(mult) || mult < 1) return 1;
  return Math.min(MAX_DELAY_MULTIPLIER, mult);
}

/**
 * Persist a hint set to scrape_schedule_hints. Replace-all semantics —
 * each refresh wipes the prior set and writes the new one in a single
 * batch. That matches operator mental model: "the hint set is whatever
 * the last refresh decided," not an append-only log.
 *
 * Returns the number of rows written. Never throws — DB errors log and
 * return 0.
 *
 * @param {object} db
 * @param {Array} hints  output of aggregateHourlyRollups
 */
export async function writeScheduleHints(db, hints) {
  if (!db || !Array.isArray(hints)) return 0;
  const col = db.collection(SCHEDULE_HINTS_COLLECTION);
  const now = new Date();
  try {
    await col.deleteMany({});
    if (hints.length === 0) return 0;
    const docs = hints.map((h) => ({
      marketplace: h.marketplace,
      hourUtc: h.hourUtc,
      attempts: h.attempts,
      successes: h.successes,
      successRate: h.successRate,
      recommendedDelayMultiplier: h.recommendedDelayMultiplier,
      updatedAt: now,
    }));
    await col.insertMany(docs);
    return docs.length;
  } catch (err) {
    logger.warn({ err: err.message }, 'writeScheduleHints failed');
    return 0;
  }
}

/**
 * Read all hints into a Map keyed by `${marketplace}|${hourUtc}`.
 * Returns an empty Map on DB error.
 *
 * @param {object} db
 * @returns {Promise<Map<string, object>>}
 */
export async function readScheduleHints(db) {
  const out = new Map();
  if (!db) return out;
  try {
    const rows = await db.collection(SCHEDULE_HINTS_COLLECTION).find({}).toArray();
    for (const row of rows) {
      out.set(`${row.marketplace}|${row.hourUtc}`, row);
    }
    return out;
  } catch (err) {
    logger.warn({ err: err.message }, 'readScheduleHints failed');
    return out;
  }
}
