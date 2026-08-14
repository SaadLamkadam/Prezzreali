import express from 'express';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';
import { TruthFirstEngine } from '../engines/truth-first-engine.js';
import { enqueue as enqueueJob, PRIORITY } from '../services/refreshQueue.js';

const router = express.Router();

const ENQUEUE_PENDING_MAX_PRODUCTS = 500;

/**
 * Scan products for any price row marked needsHydration:true OR lastChecked:null
 * and enqueue a hydrate job per (asin, marketplace) pair. Idempotent — the
 * refresh queue's upsert prevents duplicate pending jobs.
 *
 * Pure helper extracted for unit testing. Injects db + enqueue so tests
 * don't require a live Mongo or queue.
 *
 * @param {Object} opts
 * @param {Object} opts.db - mongo db handle
 * @param {Function} opts.enqueue - refreshQueue.enqueue
 * @param {number} [opts.limit=500] - max products scanned per call
 * @returns {Promise<{scanned: number, enqueued: number}>}
 */
export async function enqueuePendingHydration({ db, enqueue, limit = ENQUEUE_PENDING_MAX_PRODUCTS }) {
  const rows = await db
    .collection('products')
    .find({
      $or: [
        { 'prices.needsHydration': true },
        { 'prices.lastChecked': null },
      ],
    })
    .project({ asin: 1, prices: 1 })
    .limit(limit)
    .toArray();

  let enqueued = 0;
  for (const row of rows) {
    for (const price of row.prices || []) {
      const needsRefresh =
        price.needsHydration === true || price.lastChecked == null;
      if (!needsRefresh) continue;
      await enqueue({
        type: 'hydrate',
        asin: row.asin,
        marketplace: price.marketplace,
        priority: PRIORITY.NORMAL,
        reason: 'operator_enqueue_pending',
      });
      enqueued += 1;
    }
  }

  return { scanned: rows.length, enqueued };
}

// Initialize Truth-First Engine singleton
let truthFirstInstance = null;

function getTruthFirstEngine() {
  if (!truthFirstInstance) {
    const db = getDatabase();
    truthFirstInstance = new TruthFirstEngine(db);
  }
  return truthFirstInstance;
}

/**
 * POST /api/discover/search
 *
 * PHASE 1: DISCOVERY
 * Find potentially relevant products
 * These are CANDIDATES, not verified products
 *
 * Body:
 * {
 *   "query": "iphone",
 *   "marketplaces": ["uk", "de", "it", "fr", "es"]
 * }
 *
 * Response:
 * {
 *   "query": "iphone",
 *   "marketplaces": ["uk", "de", "it", "fr", "es"],
 *   "candidates": [
 *     {
 *       "asin": "B0DHF4Z89H",
 *       "title": "Apple iPhone 15 Pro Max",
 *       "image": "...",
 *       "specHints": "6.7\" display, 48MP camera",
 *       "discoveredAt": "2026-02-07T...",
 *       "status": "candidate",
 *       "note": "This is a discovery candidate. Prices/availability are unverified."
 *     }
 *   ],
 *   "discoveredAt": "2026-02-07T...",
 *   "isFresh": true,
 *   "note": "These are discovery candidates. Prices/availability are unverified."
 * }
 */
router.post('/search', async (req, res) => {
  try {
    const { query, marketplaces = ['uk', 'de', 'it', 'fr', 'es'] } = req.body;

    if (!query || query.trim().length === 0) {
      return res.status(400).json({
        error: 'Missing required field: query',
        code: 'MISSING_QUERY',
      });
    }

    if (!Array.isArray(marketplaces) || marketplaces.length === 0) {
      return res.status(400).json({
        error: 'marketplaces must be a non-empty array',
        code: 'INVALID_MARKETPLACES',
      });
    }

    logger.info({ query, marketplaces }, 'Discovery search request');

    const engine = getTruthFirstEngine();
    const result = await engine.discover(query, marketplaces);

    res.status(200).json(result);
  } catch (error) {
    logger.error(error, 'Discovery search failed');
    res.status(500).json({
      error: 'Discovery search failed',
      message: error.message,
      code: 'DISCOVERY_FAILED',
    });
  }
});

/**
 * POST /api/discover/resolve
 *
 * PHASE 2: RESOLUTION
 * Verify discovered products are actually purchasable
 * Fetch actual prices, availability, MALTA DELIVERABILITY
 *
 * Body (either format):
 * {
 *   "asins": ["B0DHF4Z89H", "B0CHXFT2Z8"],
 *   "marketplaces": ["uk", "de", "it", "fr", "es"]
 * }
 *
 * OR
 *
 * {
 *   "candidates": [
 *     { "asin": "B0DHF4Z89H", "marketplace": "de" },
 *     { "asin": "B0CHXFT2Z8", "marketplace": "co.uk" }
 *   ]
 * }
 *
 * Response:
 * {
 *   "resolved": [
 *     {
 *       "asin": "B0DHF4Z89H",
 *       "marketplace": "uk",
 *       "discovered": { "timestamp": "...", "query": "iphone" },
 *       "resolved": {
 *         "timestamp": "2026-02-07T...",
 *         "title": "Apple iPhone 15 Pro Max",
 *         "price": { "amount": 999.99, "currency": "£" },
 *         "availability": "In Stock",
 *         "deliverableToMalta": true,
 *         "shippingInfo": { "estimatedDays": 5, "includedInPrime": true },
 *         "verificationStatus": "verified"
 *       },
 *       "lastVerified": "2026-02-07T...",
 *       "isFresh": true
 *     }
 *   ],
 *   "errors": [],
 *   "completeness": { "total": 2, "successful": 2, "failed": 0 },
 *   "note": "Only products with deliverableToMalta: true should be shown to users."
 * }
 */
router.post('/resolve', async (req, res) => {
  try {
    const { asins, candidates, marketplaces = ['uk', 'de', 'it', 'fr', 'es'] } = req.body;
    const hasCandidatePairs = Array.isArray(candidates) && candidates.length > 0;

    if (!hasCandidatePairs) {
      if (!Array.isArray(asins) || asins.length === 0) {
        return res.status(400).json({
          error: 'Provide either a non-empty candidates array or non-empty asins array',
          code: 'MISSING_RESOLUTION_INPUT',
        });
      }

      if (!Array.isArray(marketplaces) || marketplaces.length === 0) {
        return res.status(400).json({
          error: 'marketplaces must be a non-empty array',
          code: 'INVALID_MARKETPLACES',
        });
      }
    }

    const engine = getTruthFirstEngine();
    const result = hasCandidatePairs
      ? await engine.resolveCandidates(candidates)
      : await engine.resolve(asins, marketplaces);

    logger.info(
      hasCandidatePairs
        ? { candidateCount: candidates.length }
        : { asinCount: asins.length, marketplaces },
      'Resolution request complete'
    );

    res.status(200).json(result);
  } catch (error) {
    logger.error(error, 'Resolution request failed');
    res.status(500).json({
      error: 'Resolution request failed',
      message: error.message,
      code: 'RESOLUTION_FAILED',
    });
  }
});

/**
 * GET /api/discover/product/{asin}
 *
 * Get resolved product information for a specific ASIN
 * Includes resolution status and Malta deliverability
 */
router.get('/product/:asin', async (req, res) => {
  try {
    const { asin } = req.params;
    const { marketplace = 'uk' } = req.query;

    if (!asin || asin.length !== 10) {
      return res.status(400).json({
        error: 'Invalid ASIN format',
        code: 'INVALID_ASIN',
      });
    }

    logger.info({ asin, marketplace }, 'Product info request');

    const db = getDatabase();
    const cached = await db
      .collection('resolution_cache')
      .findOne({ _id: `${asin}_${marketplace}` });

    if (!cached) {
      return res.status(404).json({
        error: 'Product not found in cache',
        code: 'PRODUCT_NOT_FOUND',
        asin,
        marketplace,
        hint: 'Run /api/discover/resolve first to fetch product data',
      });
    }

    const isFresh = new Date(cached.expiresAt) > new Date();

    res.status(200).json({
      asin,
      marketplace,
      resolved: cached.resolved,
      isFresh,
      timeUntilExpiry: Math.max(
        0,
        new Date(cached.expiresAt).getTime() - Date.now()
      ),
      note: isFresh
        ? 'Data is fresh'
        : 'Data is stale - consider re-resolving',
    });
  } catch (error) {
    logger.error(error, 'Product info request failed');
    res.status(500).json({
      error: 'Product info request failed',
      message: error.message,
      code: 'LOOKUP_FAILED',
    });
  }
});

/**
 * GET /api/discover/stats
 * Get statistics on discovery and resolution cache
 */
router.get('/stats', async (req, res) => {
  try {
    const db = getDatabase();

    // Get discovery stats
    const discoveryStats = await db
      .collection('discovery_cache')
      .aggregate([
        {
          $group: {
            _id: null,
            totalQueries: { $sum: 1 },
            totalCandidates: { $sum: { $size: '$candidates' } },
            oldestDiscovery: { $min: '$discoveredAt' },
            newestDiscovery: { $max: '$discoveredAt' },
          },
        },
      ])
      .toArray();

    // Get resolution stats
    const resolutionStats = await db
      .collection('resolution_cache')
      .aggregate([
        {
          $group: {
            _id: null,
            totalResolved: { $sum: 1 },
            deliverableToMalta: {
              $sum: {
                $cond: ['$resolved.deliverableToMalta', 1, 0],
              },
            },
            notDeliverable: {
              $sum: {
                $cond: ['$resolved.deliverableToMalta', 0, 1],
              },
            },
            verified: {
              $sum: {
                $cond: [
                  { $eq: ['$resolved.verificationStatus', 'verified'] },
                  1,
                  0,
                ],
              },
            },
            failed: {
              $sum: {
                $cond: [
                  { $eq: ['$resolved.verificationStatus', 'failed'] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray();

    const discovery = discoveryStats[0] || {
      totalQueries: 0,
      totalCandidates: 0,
    };
    const resolution = resolutionStats[0] || {
      totalResolved: 0,
      deliverableToMalta: 0,
      notDeliverable: 0,
      verified: 0,
      failed: 0,
    };

    res.status(200).json({
      discovery,
      resolution,
      timestamp: new Date().toISOString(),
      note: 'Discovery: how many queries we searched | Resolution: how many found+verified',
    });
  } catch (error) {
    logger.error(error, 'Failed to get stats');
    res.status(500).json({
      error: 'Failed to get stats',
      message: error.message,
      code: 'STATS_FAILED',
    });
  }
});

/**
 * GET /api/discover/health
 * Health check for discovery engine
 */
router.get('/health', async (req, res) => {
  try {
    const db = getDatabase();

    // Check if collections exist
    const collections = await db
      .listCollections()
      .toArray();
    const collectionNames = collections.map((c) => c.name);

    const hasDiscoveryCache = collectionNames.includes('discovery_cache');
    const hasResolutionCache = collectionNames.includes(
      'resolution_cache'
    );

    const healthy =
      hasDiscoveryCache && hasResolutionCache;

    res.status(healthy ? 200 : 503).json({
      healthy,
      discoveryCache: hasDiscoveryCache,
      resolutionCache: hasResolutionCache,
      timestamp: new Date().toISOString(),
      engine: 'Truth-First Amazon Product Engine',
      phases: 'Discovery → Resolution → Validation (Malta)',
    });
  } catch (error) {
    logger.error(error, 'Health check failed');
    res.status(503).json({
      healthy: false,
      error: error.message,
      code: 'HEALTH_CHECK_FAILED',
    });
  }
});

/**
 * POST /api/discover/clear-cache
 * Clear discovery and resolution caches
 * ADMIN ONLY in production
 */
router.post('/clear-cache', async (req, res) => {
  try {
    const db = getDatabase();

    const discoveryResult = await db
      .collection('discovery_cache')
      .deleteMany({});
    const resolutionResult = await db
      .collection('resolution_cache')
      .deleteMany({});

    logger.info(
      {
        discoveryDeleted: discoveryResult.deletedCount,
        resolutionDeleted: resolutionResult.deletedCount,
      },
      'Caches cleared'
    );

    res.status(200).json({
      success: true,
      discoveryCleared: discoveryResult.deletedCount,
      resolutionCleared: resolutionResult.deletedCount,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error(error, 'Cache clear failed');
    res.status(500).json({
      error: 'Cache clear failed',
      message: error.message,
      code: 'CLEAR_FAILED',
    });
  }
});

/**
 * POST /trigger
 * Operator trigger for the catalog crawler. Intended for Supabase pg_cron.
 * Auth: x-scrape-secret header must match SCRAPE_TRIGGER_SECRET.
 * Gated by SCRAPER_ENABLED to honor Worker Lifecycle Rule.
 */
router.post('/trigger', async (req, res) => {
  const secret = req.headers['x-scrape-secret'];
  if (!process.env.SCRAPE_TRIGGER_SECRET || secret !== process.env.SCRAPE_TRIGGER_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (process.env.SCRAPER_ENABLED !== 'true') {
    return res.status(503).json({ error: 'scraper disabled' });
  }
  setImmediate(async () => {
    try {
      const { buildCatalog } = await import('../workers/catalogCrawler.js');
      await buildCatalog();
    } catch (e) {
      logger.error(e, 'scrape trigger failed');
    }
  });
  res.json({ ok: true, triggered: new Date().toISOString() });
});

/**
 * POST /trigger-category-refresh
 * Operator trigger to immediately refresh category tree seeds from Amazon's
 * department sidebar. Runs refreshCategorySeeds() async (fire-and-forget).
 * Auth: x-scrape-secret header. Gated by SCRAPER_ENABLED.
 */
router.post('/trigger-category-refresh', async (req, res) => {
  const secret = req.headers['x-scrape-secret'];
  if (!process.env.SCRAPE_TRIGGER_SECRET || secret !== process.env.SCRAPE_TRIGGER_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (process.env.SCRAPER_ENABLED !== 'true') {
    return res.status(503).json({ error: 'scraper disabled' });
  }
  setImmediate(async () => {
    try {
      const { refreshCategorySeeds } = await import('../services/categoryTreeCrawler.js');
      await refreshCategorySeeds();
    } catch (e) {
      logger.error(e, 'category-refresh trigger failed');
    }
  });
  res.json({ ok: true, triggered: new Date().toISOString() });
});

/**
 * POST /enqueue-pending
 * Operator endpoint to bulk-enqueue hydration jobs for every product row
 * with `prices.needsHydration: true` or `prices.lastChecked: null`. Used to
 * recover from queue starvation when cron-based sweeps have not run or
 * when the catalog grows faster than the periodic sweep cadence.
 *
 * Auth: x-scrape-secret header must match SCRAPE_TRIGGER_SECRET.
 * Cap: ENQUEUE_PENDING_MAX_PRODUCTS products per call (idempotent — safe to re-call).
 */
router.post('/enqueue-pending', async (req, res) => {
  const secret = req.headers['x-scrape-secret'];
  if (!process.env.SCRAPE_TRIGGER_SECRET || secret !== process.env.SCRAPE_TRIGGER_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    const db = getDatabase();
    const result = await enqueuePendingHydration({ db, enqueue: enqueueJob });
    logger.info(result, 'enqueue-pending complete');
    res.json({ ok: true, ...result, triggered: new Date().toISOString() });
  } catch (e) {
    logger.error(e, 'enqueue-pending failed');
    res.status(500).json({ error: 'enqueue-pending failed', message: e.message });
  }
});

/**
 * POST /sitemap-ingest
 *
 * Trigger bulk ASIN discovery via Amazon XML sitemaps. Runs on the server
 * so the request comes from Railway's IP (which Amazon allows), not a local
 * machine (which Amazon blocks for sitemap access).
 *
 * Query params:
 *   dry=true          — count only, no DB writes or hydration enqueue
 *   marketplace=DE    — restrict to one marketplace
 *   maxFiles=N        — sitemap files per marketplace (default 15, max 100)
 *   hydrationCap=N    — max hydration jobs enqueued (default 10000)
 *
 * Auth: x-scrape-secret header must match SCRAPE_TRIGGER_SECRET.
 */
router.post('/sitemap-ingest', async (req, res) => {
  const secret = req.headers['x-scrape-secret'];
  if (!process.env.SCRAPE_TRIGGER_SECRET || secret !== process.env.SCRAPE_TRIGGER_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const dryRun = req.query.dry === 'true';
  const marketplace = req.query.marketplace?.toUpperCase() || null;
  const maxFiles = req.query.maxFiles ? Math.min(100, Math.max(1, parseInt(req.query.maxFiles, 10))) : undefined;
  const hydrationCap = req.query.hydrationCap ? parseInt(req.query.hydrationCap, 10) : undefined;

  try {
    const { runSitemapIngest } = await import('../scripts/sitemap-ingest.js');
    logger.info({ dryRun, marketplace, maxFiles, hydrationCap }, 'sitemap-ingest triggered via API');

    // Run async — respond immediately with 202 so the request doesn't time out
    // on large runs (15 files × 4 marketplaces can take several minutes).
    res.status(202).json({
      ok: true,
      message: 'Sitemap ingest started — check server logs for progress',
      params: { dryRun, marketplace, maxFiles, hydrationCap },
      triggeredAt: new Date().toISOString(),
    });

    const opts = { dryRun };
    if (marketplace) opts.marketplaces = [marketplace];
    if (maxFiles !== undefined) opts.maxFiles = maxFiles;
    // hydrationCap is env-driven inside the script; override via env for this run
    if (hydrationCap !== undefined) process.env.SITEMAP_HYDRATION_CAP = String(hydrationCap);

    const summary = await runSitemapIngest(opts);
    logger.info(summary.totals, 'sitemap-ingest API run complete');
  } catch (e) {
    logger.error(e, 'sitemap-ingest failed');
    // Response already sent as 202 — log only
  }
});

export default router;
