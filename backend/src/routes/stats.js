/**
 * Public stats endpoint — surfaces live numbers for the homepage trust line.
 *
 * The point: replace the static "4 stores" marketing claim with a verifiable
 * live count of what the cache actually holds. If the worker stops, the
 * numbers go stale and the homepage shows it. Truth First, all the way down.
 *
 * Cached aggressively (60s at steady state, 20s during active catalog growth)
 * because this hits two collection counts per call and the homepage hammers it.
 * Read-only — no DB writes, no scraping, safe to expose without auth.
 */

import express from 'express';
import rateLimit from 'express-rate-limit';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

// Process-local memo. Public endpoint, so we cap the recompute frequency to
// avoid a /stats DDoS amplifying into expensive Mongo aggregations.
// Dev: no cache so every page load reflects the live DB state.
const IS_DEV = process.env.NODE_ENV !== 'production';
const STATS_TTL_MS = IS_DEV ? 0 : 60 * 1000;
const STATS_TTL_GROWING_MS = IS_DEV ? 0 : 20 * 1000; // shorter TTL during active catalog growth
let cachedStats = null;
let cachedAt = 0;
let prevAsinCount = 0;

const statsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

async function computeStats() {
  const db = getDatabase();

  const [
    asinCount,
    cacheCount,
    latestProductUpdate,
    maltaDeliverableCount,
    productsWithDeliverableCount,
    pricesByMarketplaceRaw,
  ] = await Promise.all([
    db.collection('products').countDocuments(),
    db.collection('search_cache').estimatedDocumentCount(),
    // Use products.updatedAt as the freshness signal — reflects actual hydration
    // worker activity. search_cache.cachedAt only updates on search queries, so
    // it would show stale even while the worker is actively hydrating prices.
    db
      .collection('products')
      .find({}, { projection: { updatedAt: 1 } })
      .sort({ updatedAt: -1 })
      .limit(1)
      .toArray(),
    // Total price-row count: all rows with a non-null basePrice across all products.
    // V1 has no confirmed Malta shipping, so counting shippingPrice != null would
    // always return near-zero. basePrice != null is the correct V1 proxy for
    // "this row was actually scraped".
    db.collection('products')
      .aggregate([
        { $unwind: '$prices' },
        { $match: { 'prices.basePrice': { $ne: null } } },
        { $count: 'n' },
      ])
      .toArray()
      .then((rows) => rows[0]?.n || 0),
    // Unique products with at least one confirmed Malta-deliverable offer.
    // This is the correct denominator for a "X% deliverable" percentage.
    db.collection('products')
      .countDocuments({
        'prices': {
          $elemMatch: {
            availabilityStatus: 'available',
            shippingPrice: { $ne: null },
          },
        },
      }),
    // Per-marketplace price-row counts — rows with a non-null basePrice, grouped
    // by marketplace. Used in dev to measure catalog coverage per Amazon store.
    db.collection('products')
      .aggregate([
        { $unwind: '$prices' },
        { $match: { 'prices.basePrice': { $ne: null } } },
        { $group: { _id: '$prices.marketplace', count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const pricesByMarketplace = Object.fromEntries(
    pricesByMarketplaceRaw.map(({ _id, count }) => [_id, count]),
  );

  const lastRefreshIso = latestProductUpdate[0]?.updatedAt
    ? new Date(latestProductUpdate[0].updatedAt).toISOString()
    : null;
  const lastRefreshAgeSeconds = lastRefreshIso
    ? Math.max(0, Math.floor((Date.now() - new Date(lastRefreshIso).getTime()) / 1000))
    : null;

  // Derive truth labels from what we actually know about the underlying data.
  // - asinCount is a raw `products` collection count, including stale rows that
  //   have not been re-hydrated. It is "partial" — it represents tracked ASINs,
  //   not a verified Malta-deliverable catalog.
  // - maltaDeliverableOfferCount (V1) counts price rows with a non-null basePrice —
  //   i.e. rows that were actually scraped. Shipping is not confirmed in V1 so
  //   filtering on shippingPrice would always return near-zero.
  // - lastRefreshStatus: fresh < 600s, stale >= 600s, unknown when no timestamp.
  const STALE_THRESHOLD_SECONDS = 600;
  let lastRefreshStatus = 'unknown';
  if (lastRefreshAgeSeconds !== null) {
    lastRefreshStatus = lastRefreshAgeSeconds < STALE_THRESHOLD_SECONDS ? 'fresh' : 'stale';
  }

  const statsTruth = {
    asinCountSource: 'partial',
    offerCountSource: 'partial',
    deliveryCountMeaning: 'mixed',
    lastRefreshStatus,
    lastRefreshAgeSeconds,
  };

  // Detect active catalog growth so the UI can show a rising indicator and
  // so the TTL can drop from 60s to 20s while the count is climbing.
  const isGrowing = prevAsinCount > 0 && asinCount > prevAsinCount;
  const growthRate = prevAsinCount > 0 ? asinCount - prevAsinCount : 0;
  prevAsinCount = asinCount;

  return {
    asinCount,
    cachedQueriesCount: cacheCount,
    maltaDeliverableOfferCount: maltaDeliverableCount,
    productsWithDeliverableOffer: productsWithDeliverableCount,
    pricesByMarketplace,
    lastRefresh: lastRefreshIso,
    lastRefreshAgeSeconds,
    statsTruth,
    isGrowing,
    growthRate,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * GET /api/stats
 * Returns:
 *   {
 *     asinCount: 18432,
 *     cachedQueriesCount: 412,
 *     maltaDeliverableOfferCount: 13107,
 *     lastRefresh: "2026-04-29T08:14:02.123Z",
 *     lastRefreshAgeSeconds: 540,
 *     isGrowing: false,
 *     growthRate: 0,
 *     generatedAt: "2026-04-29T08:23:02.123Z"
 *   }
 */
router.get('/', statsLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const forceRefresh = req.query.nocache === '1';
    // During active catalog growth use a shorter TTL so the rising count stays
    // visible. At steady state 60s is fine to avoid hammering Mongo aggregations.
    const effectiveTtl = cachedStats?.isGrowing ? STATS_TTL_GROWING_MS : STATS_TTL_MS;
    if (!forceRefresh && cachedStats && now - cachedAt < effectiveTtl) {
      res.set('X-Stats-Cached', 'true');
      res.set('X-Stats-Generated-At', cachedStats.generatedAt);
      return res.json({ ...cachedStats, cached: true });
    }

    const stats = await computeStats();
    cachedStats = stats;
    cachedAt = now;
    res.set('X-Stats-Cached', 'false');
    res.set('X-Stats-Generated-At', stats.generatedAt);
    res.json({ ...stats, cached: false });
  } catch (error) {
    logger.error(error, 'Stats endpoint error');
    res.status(500).json({ error: 'Failed to compute stats' });
  }
});

export default router;
