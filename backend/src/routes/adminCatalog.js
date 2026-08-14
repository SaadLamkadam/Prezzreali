/**
 * /api/admin/catalog — on-demand catalog management.
 *
 * POST /trigger  — fire buildCatalog() in the background (returns immediately)
 * POST /seed     — enqueue a list of caller-supplied ASINs for hydration
 * GET  /status   — last cron_runs row for daily-delivery-refresh
 */

import express from 'express';
import { requireAdmin } from '../utils/auth.js';
import { buildCatalog } from '../workers/catalogCrawler.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

// Fire catalog discovery in the background.
// Safe to call multiple times — the crawler deduplicates via upsert.
router.post('/trigger', requireAdmin, (req, res) => {
  const { marketplace = null } = req.body;

  res.json({ ok: true, message: 'Catalog discovery started in background' });

  setImmediate(async () => {
    try {
      const result = await buildCatalog({ onlyMarketplace: marketplace || null });
      logger.info(result, 'Admin-triggered catalog discovery complete');
    } catch (e) {
      logger.error(e, 'Admin-triggered catalog discovery failed');
    }
  });
});

// Enqueue specific ASINs for hydration across all marketplaces.
// Body: { asins: ["B0...", "B1..."], marketplaces: ["DE","IT","FR","ES"] }
router.post('/seed', requireAdmin, async (req, res) => {
  const { asins = [], marketplaces = ['DE', 'IT', 'FR', 'ES'] } = req.body;

  if (!Array.isArray(asins) || asins.length === 0) {
    return res.status(400).json({ error: 'asins array required' });
  }

  const db = getDatabase();
  let enqueued = 0;

  for (const asin of asins) {
    for (const mp of marketplaces) {
      // Ensure stub row exists so the product appears in catalog
      await db.collection('products').updateOne(
        { asin },
        {
          $setOnInsert: { asin, title: asin, createdAt: new Date() },
          $addToSet: {
            prices: {
              marketplace: mp,
              basePrice: null,
              shippingPrice: null,
              totalPrice: null,
              availabilityStatus: null,
              needsHydration: true,
              lastChecked: null,
            },
          },
        },
        { upsert: true }
      );

      await enqueue({ type: 'hydrate', asin, marketplace: mp, priority: PRIORITY.NORMAL });
      enqueued++;
    }
  }

  logger.info({ asins: asins.length, enqueued }, 'Admin: seeded ASINs for hydration');
  res.json({ ok: true, asins: asins.length, enqueued });
});

// Last cron run status
router.get('/status', requireAdmin, async (req, res) => {
  try {
    const db = getDatabase();
    const last = await db.collection('cron_runs')
      .findOne({ name: 'daily-delivery-refresh', status: 'success' }, { sort: { finishedAt: -1 } });
    const count = await db.collection('products').countDocuments();
    res.json({ ok: true, productCount: count, lastCronRun: last ?? null });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
