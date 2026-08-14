import express from 'express';
import { statfs } from 'fs/promises';
import { logger } from '../utils/logger.js';
import {
  getBreakerSnapshot,
  getMetricsSnapshot,
  rankMarketplacesByHealth,
} from '../services/amazonSession.js';
import { getQueueStats } from '../services/refreshQueue.js';
import { CHECKS } from '../cron/cronHealthCheck.js';
import { getClient, getDatabase } from '../db/connection.js';
import { AFFILIATE_TAGS } from '../config/affiliate.js';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';
import { getSnapshotIndexStatus } from '../state/snapshotIndexStatus.js';
import { getWorkerState } from '../state/workerState.js';
import { getPoolStats as getSessionPoolStats } from '../services/sessionPool.js';
import { getPendingConsensusStats } from '../services/pendingConsensusQueue.js';
import { getGlobalMultiplier, scaleBatch } from '../services/throughputSchedule.js';
import { getPageContextStats } from '../services/maltaContextVerifier.js';
import { getMaltaContextSignalStats } from '../services/amazonSession.js';
import { getLastEgressCheck } from '../workers/refreshWorker.js';
import { readScheduleHints } from '../services/learnedSchedule.js';

const COMMIT_HASH =
  process.env.COMMIT_HASH ||
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  null;

function workerModeSnapshot() {
  const lifecycle = getWorkerLifecycleConfig();
  return {
    scraperEnabled: lifecycle.scraperEnabled,
    refreshWorkerEnabled: lifecycle.refreshWorkerEnabled,
    catalogCrawlerEnabled: lifecycle.catalogCrawlerEnabled,
    priceAlertsEnabled: lifecycle.priceAlertsEnabled,
    searchRefreshEnabled: lifecycle.searchRefreshEnabled,
    // Raw env flag (SKIP_CRON=true). Kept for backwards compatibility with
    // anything that reads it; effective state is in cronEffectivelyDisabled.
    cronDisabled: lifecycle.cronDisabled,
    cronEffectivelyDisabled: lifecycle.cronEffectivelyDisabled,
    backgroundDispatchEnabled: lifecycle.backgroundDispatchEnabled,
  };
}

const router = express.Router();

// TRUTH_REGISTRY O1 / R-002: a healthy backend must verify it can actually
// reach Mongo, not just that the process is up. Before this fix the API
// returned `status: healthy` for 33h while the DB connection was dead and
// the worker had silently halted. We cap the ping at 800ms so a slow DB
// degrades to "unhealthy" rather than hanging the health probe.
const DB_PING_TIMEOUT_MS = 800;

async function pingDatabase() {
  if (process.env.SKIP_DB === 'true') {
    return { ok: true, skipped: true };
  }
  try {
    const client = getClient();
    const ping = client.db('admin').command({ ping: 1 });
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('db ping timeout')), DB_PING_TIMEOUT_MS),
    );
    await Promise.race([ping, timeout]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || 'unknown' };
  }
}

/**
 * Write-probe for MongoDB. Unlike 'ping', this fails immediately when the
 * disk is full — a 'ping' is read-only and passes even after writes fail.
 * Inserts a doc then deletes all probe docs older than 60s (idempotent).
 */
async function probeMongoWrite() {
  if (process.env.SKIP_DB === 'true') return { ok: true, skipped: true };
  try {
    const probe = getClient().db('admin').collection('_health_probe');
    await probe.insertOne({ ts: new Date() });
    await probe.deleteMany({ ts: { $lt: new Date(Date.now() - 60_000) } });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || 'unknown' };
  }
}

/**
 * Check available disk on a filesystem path using Node.js statfs.
 * Returns ok=false when usage exceeds 90% — same threshold as the
 * MongoDB container's docker healthcheck.
 */
async function checkDisk(path) {
  try {
    const s = await statfs(path);
    const usedPercent = Math.round((1 - s.bfree / s.blocks) * 100);
    return { ok: usedPercent < 90, usedPercent, path };
  } catch (err) {
    logger.warn({ err, path }, 'checkDisk statfs failed — treating as degraded');
    return { ok: false, usedPercent: null, path, error: 'unavailable' };
  }
}

/**
 * Affiliate tag health summary. Shows the last 6 characters of each
 * configured tag so ops can verify the suffix pattern at a glance, and
 * flags any tag whose format doesn't match the Associates standard.
 */
function affiliateTagSummary() {
  const EXPECTED_FORMAT = /^[a-z0-9][a-z0-9-]*-\d+$/;
  return Object.fromEntries(
    Object.entries(AFFILIATE_TAGS).map(([mp, tag]) => [
      mp,
      {
        suffix: tag.slice(-6),
        format: EXPECTED_FORMAT.test(tag) ? 'ok' : 'warn',
      },
    ])
  );
}

/**
 * Health check endpoint. Pings Mongo, includes per-marketplace circuit
 * breaker state, rolling success/latency metrics (p50/p95 over the last 50
 * fetches), and a current health-ranking. Returns 503 when the DB is
 * unreachable — the registry's O1 invariant.
 */
router.get('/', async (req, res) => {
  // Per the Headless Worker Bootstrap contract: /health must respond
  // even if Mongo is unreachable. We still surface DB status in the body
  // for observability, but the HTTP code reflects process liveness +
  // the legacy DB-aware verdict only when DB is reachable.
  const db = await pingDatabase();
  const status = db.ok ? 'healthy' : 'degraded';
  // 200 even if DB is down — the API process is alive. Operators can
  // still see db.ok: false in the body. Use /health/ready (which returns
  // 503) for K8s readiness.
  res.status(200).json({
    status,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    version: '1.0.0',
    commitHash: COMMIT_HASH,
    workerMode: workerModeSnapshot(),
    snapshotIndexStatus: getSnapshotIndexStatus(),
    db,
    marketplaceBreakers: getBreakerSnapshot(),
    marketplaceMetrics: getMetricsSnapshot(),
    marketplaceRanking: rankMarketplacesByHealth(),
  });
});

/**
 * Deep health endpoint for external uptime monitors (UptimeRobot, etc.).
 *
 * Aggregates queue depth, circuit breaker states, last cron timestamps,
 * and marketplace success rates into a single status verdict:
 *
 *   critical  — any breaker open OR any cron gap exceeds its maxGapMs
 *   degraded  — queue.pending > 500 OR any marketplace successRate < 0.5
 *   ok        — everything within tolerances
 *
 * All data comes from already-computed in-memory snapshots + two fast
 * countDocuments calls. Must complete in < 200ms. Never exposes secrets.
 */
router.get('/deep', async (req, res) => {
  const now = Date.now();

  // In-memory snapshots — O(1), no DB round-trip
  const breakers = getBreakerSnapshot();
  const metrics = getMetricsSnapshot();

  // Disk and affiliate — run in parallel with DB queries
  const [diskBackend, mongoWriteProbe] = await Promise.all([
    checkDisk('/app'),
    probeMongoWrite(),
  ]);
  const affiliateTags = affiliateTagSummary();

  // Queue depth — two countDocuments (indexed on status)
  let queue = { pending: null, stuck: null };
  let cronData = {};

  if (process.env.SKIP_DB !== 'true') {
    try {
      [queue] = await Promise.all([getQueueStats()]);
    } catch (err) {
      logger.warn({ err }, 'getQueueStats failed in deep health check');
      queue = { pending: null, stuck: null, error: 'unavailable' };
    }

    // Cron last-run timestamps — query each collection that checks can live in.
    // Most checks use 'cron_runs'; backup uses 'backup_runs'. We batch per
    // collection to keep round-trips to 2 max (one per distinct collection).
    try {
      const db = getDatabase();

      // Group checks by their target collection
      const byCollection = new Map();
      for (const check of CHECKS) {
        const col = check.collection || 'cron_runs';
        if (!byCollection.has(col)) byCollection.set(col, []);
        byCollection.get(col).push(check);
      }

      const latestByName = new Map();
      for (const [collectionName, checksInCol] of byCollection) {
        const names = checksInCol.map((c) => c.name);
        const rows = await db
          .collection(collectionName)
          .find({ name: { $in: names }, status: 'success' })
          .sort({ finishedAt: -1 })
          .limit(names.length * 3)
          .toArray();
        for (const row of rows) {
          if (!latestByName.has(row.name)) {
            latestByName.set(row.name, row.finishedAt);
          }
        }
      }

      for (const check of CHECKS) {
        const finishedAt = latestByName.get(check.name);
        const gapMs = finishedAt ? now - new Date(finishedAt).getTime() : null;
        cronData[check.name] = {
          lastRun: finishedAt ? new Date(finishedAt).toISOString() : null,
          gapMs,
          ok: gapMs !== null && gapMs <= check.maxGapMs,
          maxGapMs: check.maxGapMs,
        };
      }
    } catch (err) {
      logger.warn({ err }, 'cron_runs query failed in deep health check');
      cronData = { error: 'unavailable' };
    }
  }

  // Status derivation
  const anyBreakerOpen = Object.values(breakers).some((b) => b.open);
  const anyCronStale = Object.values(cronData).some(
    (c) => typeof c.ok === 'boolean' && !c.ok,
  );
  const queueOverflow = queue.pending !== null && queue.pending > 500;
  const anyMarketplaceDegraded = Object.values(metrics).some(
    (m) => m.successRate !== null && m.sampleCount >= 10 && m.successRate < 0.5,
  );
  const diskCritical = !diskBackend.ok;
  const mongoWriteFailed = !mongoWriteProbe.ok && !mongoWriteProbe.skipped;
  const anyTagFormatWarn = Object.values(affiliateTags).some((t) => t.format === 'warn');

  let status = 'ok';
  if (anyBreakerOpen || anyCronStale || diskCritical || mongoWriteFailed) status = 'critical';
  else if (queueOverflow || anyMarketplaceDegraded || anyTagFormatWarn) status = 'degraded';

  const code = status === 'critical' ? 503 : 200;

  res.status(code).json({
    status,
    ts: new Date(now).toISOString(),
    queue,
    breakers,
    crons: cronData,
    marketplaces: metrics,
    disk: { backend: diskBackend },
    mongoWrite: mongoWriteProbe,
    affiliateTags,
  });
});

/**
 * GET /api/health/workers — actual runtime worker state.
 *
 * Distinct from workerMode in /api/health: workerMode reports config flags
 * (REFRESH_WORKER_ENABLED env var, etc.), this endpoint reports whether the
 * workers are *actually* running, when they started, how many jobs they've
 * drained since boot, and the current queue depth. Detects the silent
 * failure where config said the worker was on but it never started.
 */
router.get('/workers', async (req, res) => {
  try {
    const workerState = getWorkerState();
    let queue = null;
    try {
      queue = await getQueueStats();
    } catch (err) {
      // Queue stats can fail when Mongo isn't ready; surface but don't 500
      // the whole endpoint — worker state is still useful on its own.
      queue = { error: err?.message || 'queueStats failed' };
    }
    let sessionPool = null;
    try {
      sessionPool = getSessionPoolStats();
    } catch (err) {
      sessionPool = { error: err?.message || 'sessionPool stats failed' };
    }
    const hourUtc = new Date().getUTCHours();
    const throughput = {
      enabled: process.env.USE_THROUGHPUT_SCHEDULE === 'true',
      hourUtc,
      multiplier: getGlobalMultiplier(hourUtc),
      effectiveBatchAtBase16: scaleBatch(16, hourUtc),
    };
    let pageContext = null;
    try {
      pageContext = getPageContextStats();
    } catch (err) {
      pageContext = { error: err?.message || 'pageContextStats failed' };
    }
    let maltaContextSignals = null;
    try {
      maltaContextSignals = getMaltaContextSignalStats();
    } catch (err) {
      maltaContextSignals = { error: err?.message || 'maltaContextSignals failed' };
    }
    let pendingConsensus = null;
    try {
      pendingConsensus = await getPendingConsensusStats(getDatabase());
    } catch (err) {
      pendingConsensus = { error: err?.message || 'pendingConsensusStats failed' };
    }
    let egress = null;
    try {
      egress = getLastEgressCheck();
    } catch (err) {
      egress = { error: err?.message || 'egress check unavailable' };
    }
    const pageContextObj = (pageContext && typeof pageContext === 'object' && !pageContext.error) ? pageContext : null;
    const confirmedCount = pageContextObj?.confirmed ?? 0;
    const totalCount = pageContextObj?.total ?? 0;
    const degradedRate = pageContextObj?.degradedSessionRate ?? null;
    const egressStatus = {
      confirmedRate: totalCount > 0 ? confirmedCount / totalCount : null,
      degraded: degradedRate !== null ? degradedRate > 0.5 : null,
      alert: confirmedCount === 0 && process.env.ALLOW_NON_MALTA_EGRESS !== 'true'
        ? 'CRITICAL: zero Malta context confirmations'
        : null,
    };
    res.json({
      ...workerState,
      queue,
      sessionPool,
      sessionPoolEnabled: process.env.USE_SESSION_POOL === 'true',
      throughput,
      pendingConsensus,
      pageContext,
      maltaContextSignals,
      egress,
      egressCountry: egress?.country || 'unknown',
      egressStatus,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    logger.error({ err: err?.message }, '/api/health/workers failed');
    res.status(500).json({ error: err?.message || 'workers health failed' });
  }
});

/**
 * GET /api/health/schedule-hints — current learned scheduling hint set.
 *
 * Surfaces the contents of scrape_schedule_hints — the (marketplace, hourUtc)
 * lookup table produced by aggregating worker_metrics_hourly. Used by
 * operators to:
 *   - confirm the hourly refresh job has run
 *   - spot the worst (lowest-success-rate) hours per marketplace
 *   - verify hints exist before flipping the consumer flag in the scrape path
 *
 * Returns:
 *   { generatedAt, total, worst: [...top 10 by lowest successRate] }
 */
router.get('/schedule-hints', async (req, res) => {
  try {
    const hints = await readScheduleHints(getDatabase());
    const all = Array.from(hints.values());
    const worst = all
      .filter((h) => typeof h.successRate === 'number')
      .sort((a, b) => a.successRate - b.successRate)
      .slice(0, 10);
    res.json({
      total: all.length,
      worst,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    logger.error({ err: err?.message }, '/api/health/schedule-hints failed');
    res.status(500).json({ error: err?.message || 'schedule-hints health failed' });
  }
});

/**
 * GET /api/health/reverification — queue state for the reverification sweep.
 *
 * Reports how many price rows are currently flagged needsReverification (by
 * Phase 1 sanity guards) and when the hourly sweep last fired. Ops uses this
 * to detect a stuck sweep, a runaway backlog, or to confirm a migration's
 * effect.
 *
 * No auth (matches the rest of /api/health). Read-only aggregate query.
 */
/**
 * Compute the reverification queue snapshot. Pure data layer — accepts a `db`
 * and `now` for testability; the route handler wraps this with the live DB.
 * When SKIP_DB=true, returns the all-null shape so /api/health/reverification
 * stays responsive in headless dev runs.
 */
export async function getReverificationHealth({ db, now = new Date() } = {}) {
  if (process.env.SKIP_DB === 'true') {
    return {
      pending: 0,
      oldestAgeMinutes: null,
      lastSweepAt: null,
      lastSweepStatus: null,
      lastSweepEnqueuedCount: null,
    };
  }

  const pendingAgg = await db
    .collection('products')
    .aggregate([
      { $match: { 'prices.needsReverification': true } },
      { $unwind: '$prices' },
      { $match: { 'prices.needsReverification': true } },
      {
        $group: {
          _id: null,
          pending: { $sum: 1 },
          oldestLastChecked: { $min: '$prices.lastChecked' },
        },
      },
    ])
    .toArray();

  const pending = pendingAgg.length > 0 ? pendingAgg[0].pending : 0;
  const oldest = pendingAgg.length > 0 ? pendingAgg[0].oldestLastChecked : null;
  const oldestAgeMinutes =
    oldest instanceof Date
      ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 60000))
      : null;

  const lastSweep = await db
    .collection('cron_runs')
    .find({ name: 'reverification-sweep' })
    .sort({ finishedAt: -1 })
    .limit(1)
    .toArray();

  const sweep = lastSweep[0] || null;

  return {
    pending,
    oldestAgeMinutes,
    lastSweepAt:
      sweep?.finishedAt instanceof Date ? sweep.finishedAt.toISOString() : null,
    lastSweepStatus: sweep?.status ?? null,
    lastSweepEnqueuedCount:
      typeof sweep?.enqueuedCount === 'number' ? sweep.enqueuedCount : null,
  };
}

router.get('/reverification', async (req, res) => {
  try {
    const db = process.env.SKIP_DB === 'true' ? null : getDatabase();
    const snapshot = await getReverificationHealth({ db });
    res.json(snapshot);
  } catch (err) {
    logger.error({ err: err?.message }, '/api/health/reverification failed');
    res.status(500).json({ error: err?.message || 'reverification health failed' });
  }
});

/**
 * Liveness probe for Kubernetes — process is up. Stays cheap and never
 * fails on DB issues, so K8s doesn't restart the pod for a Mongo blip.
 */
router.get('/live', (req, res) => {
  res.status(200).json({
    status: 'alive',
  });
});

/**
 * Readiness probe for Kubernetes — only ready if we can serve real
 * requests, which requires Mongo.
 */
router.get('/ready', async (req, res) => {
  const db = await pingDatabase();
  if (!db.ok) {
    logger.warn({ db }, 'Readiness check failed — db not reachable');
    res.status(503).json({
      status: 'not-ready',
      reason: 'db',
      db,
      timestamp: new Date().toISOString(),
    });
    return;
  }
  res.status(200).json({
    status: 'ready',
    db,
    timestamp: new Date().toISOString(),
  });
});


/**
 * GET /api/health/catalog-coverage — coverage by sourceMethod and category.
 *
 * Returns a breakdown of catalog stubs by source method (SEED, SITEMAP,
 * CATEGORY_SEED, PA_API_NODE, etc.) and the top 20 categories by count.
 * Useful for verifying that category seeding runs landed correctly.
 *
 * No auth required (matches the rest of /api/health). Read-only aggregation.
 */
router.get('/catalog-coverage', async (req, res) => {
  try {
    if (process.env.SKIP_DB === 'true') {
      return res.json({ bySource: [], byCategory: [], generatedAt: new Date().toISOString() });
    }
    const db = getDatabase();
    const [bySource, byCategory] = await Promise.all([
      db.collection('products').aggregate([
        { $group: { _id: '$sourceMethod', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]).toArray(),
      db.collection('products').aggregate([
        { $match: { category: { $ne: null } } },
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 20 },
      ]).toArray(),
    ]);
    res.json({
      bySource: bySource.map((r) => ({ source: r._id ?? 'unknown', count: r.count })),
      byCategory: byCategory.map((r) => ({ category: r._id, count: r.count })),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    logger.warn({ err: err?.message }, '/api/health/catalog-coverage failed');
    res.status(500).json({ error: err?.message || 'catalog-coverage health failed' });
  }
});

/**
 * GET /api/health/pipeline — aggregate pipeline health for ops dashboards.
 * Requires x-scrape-secret auth to limit exposure of scrape metrics.
 */
router.get('/pipeline', async (req, res) => {
  const secret = process.env.SCRAPE_TRIGGER_SECRET;
  const provided = req.headers['x-scrape-secret'];
  if (!secret || provided !== secret) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    if (process.env.SKIP_DB === 'true') {
      return res.json({
        scrapeSuccessRate: null,
        queueBacklog: null,
        stuckJobs: null,
        marketplaceBreakers: null,
        catalogSize: null,
        freshCatalogPct: null,
        egressConfirmedPct: null,
        generatedAt: new Date().toISOString(),
      });
    }
    const db = getDatabase();
    const now = new Date();
    const freshThreshold = new Date(now.getTime() - 6 * 60 * 60 * 1000);
    const [catalogSize, freshCount, backlog] = await Promise.all([
      db.collection('products').estimatedDocumentCount(),
      db.collection('products').countDocuments({ updatedAt: { $gte: freshThreshold } }),
      db.collection('scrape_queue').countDocuments({ status: 'pending' }),
    ]);
    const freshCatalogPct = catalogSize > 0 ? Math.round((freshCount / catalogSize) * 100) : null;
    let egressConfirmedPct = null;
    try {
      const ctx = getPageContextStats();
      egressConfirmedPct = ctx.total > 0 ? Math.round((ctx.confirmed / ctx.total) * 100) : 0;
    } catch (_) {}
    res.json({
      scrapeSuccessRate: null,
      queueBacklog: backlog,
      stuckJobs: null,
      marketplaceBreakers: null,
      catalogSize,
      freshCatalogPct,
      egressConfirmedPct,
      generatedAt: now.toISOString(),
    });
  } catch (err) {
    logger.error({ err: err?.message }, '/api/health/pipeline failed');
    res.status(500).json({ error: err?.message || 'pipeline health failed' });
  }
});

router.get('/catalog', async (req, res) => {
  try {
    const db = getDatabase();
    const now = new Date();
    const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [stats] = await db.collection('products').aggregate([
      {
        $facet: {
          total: [{ $count: 'n' }],
          maltaDeliverable: [
            { $match: {
              maltaSuppressed: { $ne: true },
              prices: { $elemMatch: {
                availabilityStatus: 'available',
                needsHydration: { $ne: true },
                shippingPriceSource: { $in: ['confirmed', 'cart-simulated'] },
              }}
            }},
            { $count: 'n' }
          ],
          pendingHydration: [
            { $match: { 'prices.needsHydration': true } },
            { $count: 'n' }
          ],
          suppressed: [
            { $match: { maltaSuppressed: true } },
            { $count: 'n' }
          ],
          staleBeyond24h: [
            { $match: {
              maltaSuppressed: { $ne: true },
              'prices.lastChecked': { $lt: cutoff24h },
            }},
            { $count: 'n' }
          ],
          categoryBreakdown: [
            { $match: { maltaSuppressed: { $ne: true } } },
            { $group: { _id: '$category', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
          ],
        },
      },
    ]).toArray();

    const categoryBreakdown = Object.fromEntries(
      (stats.categoryBreakdown || []).map(r => [r._id || 'unknown', r.count])
    );

    res.json({
      total:            stats.total?.[0]?.n ?? 0,
      maltaDeliverable: stats.maltaDeliverable?.[0]?.n ?? 0,
      pendingHydration: stats.pendingHydration?.[0]?.n ?? 0,
      suppressed:       stats.suppressed?.[0]?.n ?? 0,
      staleBeyond24h:   stats.staleBeyond24h?.[0]?.n ?? 0,
      categoryBreakdown,
      checkedAt: now.toISOString(),
    });
  } catch (err) {
    logger.error(err, 'Catalog health check failed');
    res.status(500).json({ error: 'Catalog health unavailable' });
  }
});

export default router;
