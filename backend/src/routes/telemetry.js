/**
 * /api/admin/telemetry — operator dashboard for cache-ahead-of-demand.
 *
 * Returns the in-process snapshot from cacheMetrics: search hit rate,
 * cache age distribution, and worker success rate. Admin-only because the
 * data is operational (e.g. "what's our scrape success rate right now")
 * not user-facing — exposing it publicly would tip our hand to anyone
 * watching for WAF block events.
 */

import express from 'express';
import { requireAdmin } from '../utils/auth.js';
import { getSnapshot, getRecentRollups } from '../services/cacheMetrics.js';
import {
  getSnapshot as getWorkerSnapshot,
  getRecentWorkerRollups,
} from '../services/workerMetrics.js';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

router.get('/cache', requireAdmin, (req, res) => {
  try {
    res.json(getSnapshot());
  } catch (error) {
    logger.error(error, 'Telemetry snapshot error');
    res.status(500).json({ error: 'Failed to read telemetry' });
  }
});

/**
 * GET /api/admin/telemetry/cache/history?hours=24
 *
 * Persistent hourly rollups out of cache_metrics_hourly. Backed by the
 * 5-min flush cron. Useful for the operator graph "did the cache hit
 * rate dip when we deployed at 14:00 yesterday?".
 */
router.get('/cache/history', requireAdmin, async (req, res) => {
  try {
    const hours = Number.parseInt(req.query.hours, 10);
    const safeHours = Number.isFinite(hours) ? hours : 24;
    const db = getDatabase();
    const rows = await getRecentRollups({ db, hours: safeHours });
    res.json({ hours: safeHours, rows });
  } catch (error) {
    logger.error(error, 'Telemetry history error');
    res.status(500).json({ error: 'Failed to read telemetry history' });
  }
});

/**
 * GET /api/admin/telemetry/worker
 *
 * In-process worker telemetry snapshot — per-marketplace hydration
 * success/failure rates, p50/p95 latency, last-success/last-failure
 * timestamps, search-refresh tick health.
 */
router.get('/worker', requireAdmin, (req, res) => {
  try {
    res.json(getWorkerSnapshot());
  } catch (error) {
    logger.error(error, 'Worker telemetry snapshot error');
    res.status(500).json({ error: 'Failed to read worker telemetry' });
  }
});

/**
 * GET /api/admin/telemetry/worker/history?hours=24
 *
 * Persistent hourly rollups out of worker_metrics_hourly. Same window
 * shape as the cache history endpoint.
 */
router.get('/worker/history', requireAdmin, async (req, res) => {
  try {
    const hours = Number.parseInt(req.query.hours, 10);
    const safeHours = Number.isFinite(hours) ? hours : 24;
    const db = getDatabase();
    const rows = await getRecentWorkerRollups({ db, hours: safeHours });
    res.json({ hours: safeHours, rows });
  } catch (error) {
    logger.error(error, 'Worker telemetry history error');
    res.status(500).json({ error: 'Failed to read worker telemetry history' });
  }
});

export default router;
