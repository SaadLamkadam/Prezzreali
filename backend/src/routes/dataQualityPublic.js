/**
 * Public data-quality endpoint — backs the /about/data-quality page.
 *
 * Strategic note: this is the single most important read endpoint we
 * have. The trust-loop architecture (S10) only matters if its results
 * are visible. The whole point of publishing this is "the act of
 * measuring is the credibility moat".
 *
 * Aggregates the last N days from data_quality_daily and returns a
 * shape the frontend can render directly. Strips operational fields
 * (per-marketplace breakdowns are public; raw observation samples are
 * not) so a single endpoint serves every public consumer.
 *
 * Cached aggressively (60s) to absorb a thundering-herd from the
 * homepage trust line. Read-only — no DB writes, safe to expose.
 */

import express from 'express';
import rateLimit from 'express-rate-limit';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

// Whitelist of survey response values. Three responses, all meaningful:
//   matched  — Amazon checkout matched the figure we showed.
//   different — Amazon showed a different figure.
//   not_sure — user dismissed without comparing. Counted but excluded
//              from matchRate (denominator).
const VALID_SURVEY_RESPONSES = new Set(['matched', 'different', 'not_sure']);

const surveyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const PUBLIC_TTL_MS = 60 * 1000;
const MAX_DAYS = 90;

const dataQualityLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

let cached = null;
let cachedAt = 0;
let cachedDays = 0;

function startOfUtcDay(d) {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

function emptyAgeBuckets() {
  return { under_1m: 0, under_5m: 0, under_15m: 0, under_30m: 0, under_1h: 0, over_1h: 0 };
}

async function compute({ db, days }) {
  const since = new Date(startOfUtcDay(new Date()).getTime() - days * 24 * 60 * 60 * 1000);
  const rows = await db
    .collection('data_quality_daily')
    .find({ day: { $gte: since } })
    .sort({ day: 1 })
    .toArray();

  let totalClicks = 0;
  let totalInferredFree = 0;
  let totalMatched = 0;
  let totalDifferent = 0;
  let totalNotSure = 0;
  const byMarketplace = { DE: 0, IT: 0, FR: 0, ES: 0 };
  const ageAtClick = emptyAgeBuckets();

  const series = rows.map((r) => {
    totalClicks += r.total || 0;
    totalInferredFree += r.inferredFree || 0;
    totalMatched += (r.surveyResponses && r.surveyResponses.matched) || 0;
    totalDifferent += (r.surveyResponses && r.surveyResponses.different) || 0;
    totalNotSure += (r.surveyResponses && r.surveyResponses.not_sure) || 0;
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      byMarketplace[mp] += (r.byMarketplace && r.byMarketplace[mp]) || 0;
    }
    if (r.cacheAgeAtClick) {
      for (const k of Object.keys(ageAtClick)) {
        ageAtClick[k] += r.cacheAgeAtClick[k] || 0;
      }
    }
    return {
      day: r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day).slice(0, 10),
      total: r.total || 0,
      inferredFreeRate: r.total > 0 ? r.inferredFree / r.total : null,
      matchRate: r.matchRate ?? null,
    };
  });

  const inferredFreeRate = totalClicks > 0 ? totalInferredFree / totalClicks : null;

  // Rolling matchRate over the entire window — uses the same minimum-
  // sample-size guard as the daily aggregator so the public number is
  // never noisy with low-N drama.
  const decisive = totalMatched + totalDifferent;
  const matchRate = decisive >= 30 ? totalMatched / decisive : null;
  const surveyResponses = {
    matched: totalMatched,
    different: totalDifferent,
    not_sure: totalNotSure,
    decisive,
  };

  return {
    days,
    sinceDay: since.toISOString().slice(0, 10),
    totalClicks,
    inferredFreeRate,
    matchRate,
    surveyResponses,
    byMarketplace,
    cacheAgeAtClick: ageAtClick,
    series,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * GET /api/data-quality/last-30-days?days=30
 *   - days: 1..90, defaults to 30.
 *
 * Returns the rolling summary backing the public trust page.
 */
router.get('/last-30-days', dataQualityLimiter, async (req, res) => {
  const requested = Number.parseInt(req.query.days, 10);
  const days =
    Number.isFinite(requested) && requested > 0
      ? Math.min(requested, MAX_DAYS)
      : 30;

  try {
    const now = Date.now();
    if (cached && cachedDays === days && now - cachedAt < PUBLIC_TTL_MS) {
      return res.json({ ...cached, cached: true });
    }
    const db = getDatabase();
    const summary = await compute({ db, days });
    cached = summary;
    cachedAt = now;
    cachedDays = days;
    res.json({ ...summary, cached: false });
  } catch (error) {
    logger.error(error, 'Public data-quality endpoint failed');
    res.status(500).json({ error: 'Failed to compute data quality' });
  }
});

/**
 * POST /api/data-quality/survey
 * Body: { clickId, response }
 *
 * Records the user's answer to the post-click "did the price match?"
 * survey. Idempotent — re-submitting the same clickId is silently
 * accepted (latest answer wins). Idempotency lets us recover from a
 * flaky network without forcing the user to answer twice.
 */
router.post('/survey', surveyLimiter, async (req, res) => {
  const { clickId, response } = req.body || {};

  if (typeof clickId !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(clickId)) {
    return res.status(400).json({ error: 'invalid clickId' });
  }
  if (typeof response !== 'string' || !VALID_SURVEY_RESPONSES.has(response)) {
    return res.status(400).json({ error: 'invalid response' });
  }

  try {
    const db = getDatabase();
    const result = await db.collection('clickthrough_observations').updateOne(
      { clickId },
      {
        $set: {
          surveyResponse: response,
          surveyAnsweredAt: new Date(),
        },
      }
    );
    if (result.matchedCount === 0) {
      // Unknown clickId. Don't 404 — that leaks "this clickId doesn't
      // exist" to a hostile client and clutters logs for stale local-
      // storage entries. Treat as accepted no-op; the caller's UX moves
      // on either way.
      logger.info({ clickId }, 'Survey response for unknown clickId — accepted as no-op');
      return res.json({ ok: true, recorded: false });
    }
    return res.json({ ok: true, recorded: true });
  } catch (error) {
    logger.error(error, 'Survey submit failed');
    res.status(500).json({ error: 'Failed to record survey' });
  }
});

/**
 * GET /api/data-quality/queue-stats
 *
 * Public hydration-queue gauge. Surfaces operational signal users care
 * about ("is the verifier alive?") without leaking sensitive operator
 * data (per-marketplace block events, ASIN lists, error strings). Cached
 * for 10s — refreshing once per page load is plenty.
 */
let qsCached = null;
let qsCachedAt = 0;
const QS_TTL_MS = 10 * 1000;

router.get('/queue-stats', dataQualityLimiter, async (req, res) => {
  try {
    const now = Date.now();
    if (qsCached && now - qsCachedAt < QS_TTL_MS) {
      return res.json({ ...qsCached, cached: true });
    }
    const db = getDatabase();
    const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
    const [pending, inProgress, failedToday, completedToday] = await Promise.all([
      db.collection('refresh_jobs').countDocuments({ status: 'pending' }),
      db.collection('refresh_jobs').countDocuments({ status: 'in_progress' }),
      db.collection('refresh_jobs').countDocuments({
        status: 'failed_terminal',
        finishedAt: { $gte: oneDayAgo },
      }),
      db.collection('refresh_jobs').countDocuments({
        status: 'completed',
        finishedAt: { $gte: oneDayAgo },
      }),
    ]);
    const decisiveToday = completedToday + failedToday;
    const successRate24h = decisiveToday > 0 ? completedToday / decisiveToday : null;
    const summary = {
      pending,
      inProgress,
      completedToday,
      failedToday,
      successRate24h,
      generatedAt: new Date().toISOString(),
    };
    qsCached = summary;
    qsCachedAt = now;
    res.json({ ...summary, cached: false });
  } catch (error) {
    logger.error(error, 'queue-stats endpoint failed');
    res.status(500).json({ error: 'Failed to read queue stats' });
  }
});

/**
 * GET /api/data-quality/catalog-stats
 *
 * Public catalog-health gauge. Answers the four questions a product
 * developer needs to trust the system without shell access:
 *   - How big is the catalog?
 *   - How much of it is purchasable right now?
 *   - When did the freshest / oldest price last refresh?
 *   - When did the daily delivery refresh last enqueue?
 *
 * Cached 60s. Read-only.
 */
const STALE_DAILY_REFRESH_MS = 26 * 60 * 60 * 1000;

function extractMaxFetchedAt(rows) {
  const row = rows?.[0];
  if (!row?.prices?.length) return null;
  const stamps = row.prices
    .map((p) => p.fetchedAt)
    .filter(Boolean)
    .map((d) => new Date(d).getTime())
    .filter((n) => Number.isFinite(n));
  if (stamps.length === 0) return null;
  return new Date(Math.max(...stamps)).toISOString();
}

export async function computeCatalogStats({ db, now = Date.now() } = {}) {
  const products = db.collection('products');
  const [total, purchasable, freshest, oldest] = await Promise.all([
    products.countDocuments(),
    products.countDocuments({
      prices: {
        $elemMatch: {
          availabilityStatus: { $in: ['available', 'restricted'] },
          basePrice: { $ne: null },
        },
      },
    }),
    products
      .find({ 'prices.fetchedAt': { $exists: true } })
      .project({ 'prices.fetchedAt': 1 })
      .sort({ 'prices.fetchedAt': -1 })
      .limit(1)
      .toArray(),
    products
      .find({ 'prices.fetchedAt': { $exists: true } })
      .project({ 'prices.fetchedAt': 1 })
      .sort({ 'prices.fetchedAt': 1 })
      .limit(1)
      .toArray(),
  ]);

  const lastDailyRefresh = await db
    .collection('cron_runs')
    .findOne(
      { name: 'daily-delivery-refresh', status: 'success' },
      { sort: { finishedAt: -1 } }
    )
    .catch(() => null);

  const lastSuccessMs = lastDailyRefresh?.finishedAt
    ? new Date(lastDailyRefresh.finishedAt).getTime()
    : null;
  const dailyRefreshStale =
    lastSuccessMs === null ? true : now - lastSuccessMs > STALE_DAILY_REFRESH_MS;

  return {
    products: {
      total,
      purchasable,
      purchasableRate: total > 0 ? purchasable / total : null,
    },
    freshness: {
      newestPriceAt: extractMaxFetchedAt(freshest),
      oldestPriceAt: extractMaxFetchedAt(oldest),
    },
    cron: {
      dailyDeliveryRefreshLastSuccessAt: lastSuccessMs
        ? new Date(lastSuccessMs).toISOString()
        : null,
      dailyDeliveryRefreshLastEnqueued: lastDailyRefresh?.enqueued ?? null,
      dailyDeliveryRefreshStale: dailyRefreshStale,
    },
    generatedAt: new Date(now).toISOString(),
  };
}

let csCached = null;
let csCachedAt = 0;
const CS_TTL_MS = 60 * 1000;

router.get('/catalog-stats', dataQualityLimiter, async (req, res) => {
  try {
    const now = Date.now();
    if (csCached && now - csCachedAt < CS_TTL_MS) {
      return res.json({ ...csCached, cached: true });
    }
    const summary = await computeCatalogStats({ db: getDatabase(), now });
    csCached = summary;
    csCachedAt = now;
    res.json({ ...summary, cached: false });
  } catch (error) {
    logger.error(error, 'catalog-stats endpoint failed');
    res.status(500).json({ error: 'Failed to read catalog stats' });
  }
});

export default router;
