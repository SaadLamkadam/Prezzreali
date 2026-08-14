/**
 * Daily data-quality aggregator.
 *
 * Reads yesterday's clickthrough_observations and writes a single row to
 * data_quality_daily. Backs the future /about/data-quality page and the
 * inferred-free-shipping false-positive alert.
 *
 * Day-boundary policy: UTC midnight. We aggregate the *completed* day so
 * the row is final by the time it's read; running the cron at 01:00 UTC
 * guarantees the previous day is sealed.
 *
 * The aggregator is read-only on the observations collection — it never
 * deletes raw rows. The TTL on observations (90 days) is the only cleanup.
 */

import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

function startOfUtcDay(d) {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

function dayBefore(d) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() - 1);
  return x;
}

/**
 * Compute the data-quality summary for [start, end). Returns a snapshot
 * the caller can write to data_quality_daily and/or use to decide whether
 * to fire the FP alert. Pure-ish — only reads the DB, never writes.
 */
export async function computeDailySummary({ db, start, end }) {
  const range = { $gte: start, $lt: end };
  const observations = db.collection('clickthrough_observations');

  const [
    total,
    withCacheAge,
    inferredFree,
    byMarketplace,
    byCacheAgeBucket,
    bySlotClass,
    bySurveyResponse,
  ] = await Promise.all([
    observations.countDocuments({ clickedAt: range }),
    observations.countDocuments({ clickedAt: range, cacheAgeSeconds: { $ne: null } }),
    observations.countDocuments({ clickedAt: range, 'seen.inferredFreeShipping': true }),
    observations
      .aggregate([
        { $match: { clickedAt: range } },
        { $group: { _id: '$marketplace', count: { $sum: 1 } } },
      ])
      .toArray(),
    observations
      .aggregate([
        { $match: { clickedAt: range, cacheAgeSeconds: { $ne: null } } },
        {
          $bucket: {
            groupBy: '$cacheAgeSeconds',
            boundaries: [0, 60, 300, 900, 1800, 3600, Number.MAX_SAFE_INTEGER],
            default: 'unknown',
            output: { count: { $sum: 1 } },
          },
        },
      ])
      .toArray(),
    observations
      .aggregate([
        { $match: { clickedAt: range } },
        { $group: { _id: '$slotClass', count: { $sum: 1 } } },
      ])
      .toArray(),
    // S15: count survey responses for the matchRate computation.
    observations
      .aggregate([
        { $match: { clickedAt: range, surveyResponse: { $ne: null } } },
        { $group: { _id: '$surveyResponse', count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const ageBuckets = {
    under_1m: 0, under_5m: 0, under_15m: 0, under_30m: 0, under_1h: 0, over_1h: 0,
  };
  for (const row of byCacheAgeBucket) {
    const k = row._id;
    if (k === 0) ageBuckets.under_1m = row.count;
    else if (k === 60) ageBuckets.under_5m = row.count;
    else if (k === 300) ageBuckets.under_15m = row.count;
    else if (k === 900) ageBuckets.under_30m = row.count;
    else if (k === 1800) ageBuckets.under_1h = row.count;
    else ageBuckets.over_1h = row.count;
  }

  const inferredFreeRate = total > 0 ? inferredFree / total : 0;

  // S15: matchRate from survey responses. "matched" / (matched +
  // different) — "not_sure" is excluded from the denominator because it
  // tells us nothing about accuracy. Until enough responses land we
  // return null so the public surface can render "in progress" copy
  // instead of a noisy 50%-with-N=2 figure.
  const surveyCounts = Object.fromEntries(bySurveyResponse.map((r) => [r._id, r.count]));
  const decisive = (surveyCounts.matched || 0) + (surveyCounts.different || 0);
  const matchRate =
    decisive >= MATCH_RATE_MIN_SAMPLE
      ? (surveyCounts.matched || 0) / decisive
      : null;

  return {
    day: start,
    total,
    withCacheAge,
    inferredFree,
    inferredFreeRate,
    byMarketplace: Object.fromEntries(byMarketplace.map((r) => [r._id, r.count])),
    bySlotClass: Object.fromEntries(bySlotClass.map((r) => [r._id, r.count])),
    cacheAgeAtClick: ageBuckets,
    surveyResponses: surveyCounts,
    matchRate,
    generatedAt: new Date(),
  };
}

/**
 * Run the aggregator for "yesterday" (UTC) and upsert the result. Returns
 * the summary so callers can chain alert logic.
 */
export async function runDailyAggregator({ now = new Date() } = {}) {
  const db = getDatabase();
  const yesterday = dayBefore(startOfUtcDay(now));
  const today = startOfUtcDay(now);

  const summary = await computeDailySummary({ db, start: yesterday, end: today });

  await db
    .collection('data_quality_daily')
    .updateOne({ day: yesterday }, { $set: summary }, { upsert: true });

  return summary;
}

/**
 * False-positive alert threshold for inferred-free-shipping. If yesterday's
 * inferredFreeRate exceeded this share of clicks AND the sample size is
 * meaningful, the cron caller fires a Slack/log warn so the regex can be
 * tightened before the trust hit lands.
 */
export const INFERRED_FREE_FP_THRESHOLD = 0.02; // 2 %
export const INFERRED_FREE_MIN_SAMPLE = 50;

// Minimum decisive survey responses (matched + different) before a daily
// matchRate is meaningful. With < 30 samples a single answer can swing
// the rate by 3-5 points; below that we publish "in progress" instead.
export const MATCH_RATE_MIN_SAMPLE = 30;

export function shouldAlertOnInferredFree(summary) {
  return (
    summary.total >= INFERRED_FREE_MIN_SAMPLE &&
    summary.inferredFreeRate > INFERRED_FREE_FP_THRESHOLD
  );
}
