import express from 'express';
import { getDatabase } from '../db/connection.js';
import { computeExperimentMetrics } from '../services/experimentMetrics.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

const ASIN_RE = /^[A-Z0-9]{10}$/;
const MARKETPLACE_RE = /^(DE|IT|FR|ES)$/;

/**
 * Detect a well-formed click_verify payload and shape it for the
 * click_verifications collection. Returns null when the payload is missing
 * a required field — the caller still records the raw event in
 * analytics_events, but does NOT create a click_verifications row.
 *
 * Exported only for unit tests.
 */
export function shapeClickVerification(body = {}) {
  if (body.type !== 'click_verify') return null;
  // Accept either top-level fields (frontend convenience) or nested under
  // `data` (matches the rest of the analytics event shape).
  const d = body.data && typeof body.data === 'object' ? body.data : {};
  const asin = typeof (body.asin ?? d.asin) === 'string' ? String(body.asin ?? d.asin).toUpperCase() : null;
  const marketplace = typeof (body.marketplace ?? d.marketplace) === 'string'
    ? String(body.marketplace ?? d.marketplace).toUpperCase()
    : null;
  if (!asin || !ASIN_RE.test(asin)) return null;
  if (!marketplace || !MARKETPLACE_RE.test(marketplace)) return null;
  const rawTotal = body.displayedTotal ?? d.displayedTotal;
  const rawBase = body.displayedBasePrice ?? d.displayedBasePrice;
  const displayedTotal = typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? rawTotal : null;
  const displayedBasePrice = typeof rawBase === 'number' && Number.isFinite(rawBase) ? rawBase : null;
  if (displayedTotal === null && displayedBasePrice === null) return null;
  return {
    asin,
    marketplace,
    displayedTotal,
    displayedBasePrice,
    observedAt: new Date(),
    sessionId: typeof body.sessionId === 'string' ? body.sessionId : null,
  };
}

/**
 * POST /api/analytics
 * Log a single analytics event
 *
 * Body:
 * {
 *   "type": "discovery_search",
 *   "timestamp": 1234567890,
 *   "sessionId": "session_...",
 *   "userId": "user_123", // optional
 *   "data": { query: "iphone", isGeneric: true }
 * }
 */
router.post('/', async (req, res) => {
  try {
    const { type, timestamp, sessionId, userId, data } = req.body;

    // Validate required fields
    if (!type || !sessionId) {
      return res.status(400).json({
        error: 'Missing required fields: type, sessionId',
      });
    }

    const db = getDatabase();
    const event = {
      type,
      timestamp: timestamp || Date.now(),
      sessionId,
      userId: userId || null,
      data: data || {},
      receivedAt: new Date(),
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    };

    // Insert event into MongoDB
    const result = await db.collection('analytics_events').insertOne(event);

    // Side-write: when the event is a click_verify with a sane payload,
    // copy it into click_verifications so the productHydrator resolver can
    // find user-witnessed prices without scanning the full analytics log.
    const clickVerification = shapeClickVerification(req.body);
    if (clickVerification) {
      try {
        await db.collection('click_verifications').insertOne(clickVerification);
      } catch (err) {
        logger.warn({ err: err.message, asin: clickVerification.asin }, 'click_verifications write failed (non-fatal)');
      }
    }

    logger.info(
      {
        eventId: result.insertedId,
        type,
        sessionId,
        userId,
      },
      'Analytics event logged'
    );

    res.status(201).json({
      ok: true,
      eventId: result.insertedId,
    });
  } catch (error) {
    logger.error(error, 'Failed to log analytics event');
    res.status(500).json({
      error: 'Failed to log event',
      message: error.message,
    });
  }
});

/**
 * POST /api/analytics/batch
 * Log multiple analytics events in one request
 *
 * Body:
 * {
 *   "events": [
 *     { type: "discovery_search", ... },
 *     { type: "discovery_exploration_view", ... }
 *   ]
 * }
 */
router.post('/batch', async (req, res) => {
  try {
    const { events } = req.body;

    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({
        error: 'Invalid request: events must be a non-empty array',
      });
    }

    if (events.length > 1000) {
      return res.status(400).json({
        error: 'Too many events: maximum 1000 per batch',
      });
    }

    const db = getDatabase();
    const now = new Date();

    // Enrich events with metadata
    const enrichedEvents = events.map((event) => ({
      ...event,
      timestamp: event.timestamp || Date.now(),
      receivedAt: now,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }));

    // Insert all events
    const result = await db
      .collection('analytics_events')
      .insertMany(enrichedEvents);

    logger.info(
      {
        insertedCount: result.insertedCount,
        firstSessionId: enrichedEvents[0]?.sessionId,
      },
      'Analytics batch logged'
    );

    res.status(201).json({
      ok: true,
      inserted: result.insertedCount,
      failed: events.length - result.insertedCount,
    });
  } catch (error) {
    logger.error(error, 'Failed to log analytics batch');
    res.status(500).json({
      error: 'Failed to log events',
      message: error.message,
    });
  }
});

/**
 * GET /api/analytics/metrics
 * Get funnel metrics and conversion rates
 */
router.get('/metrics', async (req, res) => {
  try {
    const db = getDatabase();
    const collection = db.collection('analytics_events');

    // Get all events from last 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const events = await collection
      .find({ receivedAt: { $gte: thirtyDaysAgo } })
      .toArray();

    // Calculate metrics
    const metrics = {
      totalEvents: events.length,
      searches: events.filter((e) => e.type === 'discovery_search').length,
      explorations: events.filter(
        (e) => e.type === 'discovery_exploration_view'
      ).length,
      modelSelections: events.filter(
        (e) => e.type === 'discovery_model_select'
      ).length,
      completions: events.filter(
        (e) => e.type === 'discovery_comparison_view'
      ).length,
      errors: events.filter((e) => e.type === 'discovery_error').length,
      cacheHits: events.filter((e) => e.type === 'discovery_cache_hit').length,
      cacheMisses: events.filter(
        (e) => e.type === 'discovery_cache_miss'
      ).length,
      uniqueSessions: new Set(events.map((e) => e.sessionId)).size,
      uniqueUsers: new Set(events.map((e) => e.userId).filter(Boolean)).size,
      period: '30 days',
    };

    // Calculate conversion rates
    metrics.conversionSearchToExploration =
      metrics.searches > 0
        ? ((metrics.explorations / metrics.searches) * 100).toFixed(2)
        : 0;

    metrics.conversionSearchToSelection =
      metrics.searches > 0
        ? ((metrics.modelSelections / metrics.searches) * 100).toFixed(2)
        : 0;

    metrics.conversionSearchToCompletion =
      metrics.searches > 0
        ? ((metrics.completions / metrics.searches) * 100).toFixed(2)
        : 0;

    metrics.cacheHitRate =
      metrics.cacheHits + metrics.cacheMisses > 0
        ? (
            (metrics.cacheHits / (metrics.cacheHits + metrics.cacheMisses)) *
            100
          ).toFixed(2)
        : 0;

    res.status(200).json(metrics);
  } catch (error) {
    logger.error(error, 'Failed to get analytics metrics');
    res.status(500).json({
      error: 'Failed to get metrics',
      message: error.message,
    });
  }
});

/**
 * GET /api/analytics/experiments
 * Returns exposure/conversion rates grouped by experiment and variant.
 */
router.get('/experiments', async (req, res) => {
  try {
    const db = getDatabase();
    const collection = db.collection('analytics_events');
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const events = await collection
      .find({
        receivedAt: { $gte: thirtyDaysAgo },
        type: { $in: ['experiment_exposure', 'experiment_conversion'] },
      })
      .toArray();

    res.status(200).json({
      period: '30 days',
      experiments: computeExperimentMetrics(events),
    });
  } catch (error) {
    logger.error(error, 'Failed to get experiment metrics');
    res.status(500).json({
      error: 'Failed to get experiment metrics',
      message: error.message,
    });
  }
});

/**
 * GET /api/analytics/top-searches
 * Get top 10 most searched queries
 */
router.get('/top-searches', async (req, res) => {
  try {
    const db = getDatabase();
    const collection = db.collection('analytics_events');

    const topSearches = await collection
      .aggregate([
        {
          $match: { type: 'discovery_search' },
        },
        {
          $group: {
            _id: '$data.query',
            count: { $sum: 1 },
            isGeneric: { $first: '$data.isGeneric' },
          },
        },
        {
          $sort: { count: -1 },
        },
        {
          $limit: 10,
        },
      ])
      .toArray();

    res.status(200).json({
      topSearches: topSearches.map((item) => ({
        query: item._id,
        count: item.count,
        isGeneric: item.isGeneric,
      })),
    });
  } catch (error) {
    logger.error(error, 'Failed to get top searches');
    res.status(500).json({
      error: 'Failed to get top searches',
      message: error.message,
    });
  }
});

export default router;
