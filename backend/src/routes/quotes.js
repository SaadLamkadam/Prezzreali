/**
 * Read-only routes for the freshness layer. Frontend fetches these
 * to render Malta-delivered prices with confidence + freshness metadata.
 */

import express from 'express';
import { getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { isQuoteFresh } from '../services/freshnessPolicy.js';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

/**
 * GET /api/quotes?asin=...
 * Returns one delivery quote per marketplace for the default Malta destination.
 * Triggers a high-priority refresh for any quote that's missing or stale.
 */
router.get('/', async (req, res) => {
  const asin = (req.query.asin || '').toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    return res.status(400).json({ error: 'asin required (10 alphanumeric)' });
  }

  try {
    const db = getDatabase();
    const destination = await db.collection('destination_profiles').findOne({
      country: 'MT',
      isDefault: true,
    });

    const quotes = destination
      ? await db
          .collection('delivery_quotes')
          .find({ asin, destinationProfileId: destination._id.toString() })
          .toArray()
      : [];

    // Event-driven warming: any marketplace whose quote is missing or stale
    // gets a high-priority refresh job enqueued. Gated by worker
    // availability (P1-C in docs/PUBLIC_ROUTE_DISPATCH_AUDIT.md) —
    // enqueueing into a drained queue produces orphan jobs and a
    // permanent fake-green "refreshing" state in the UI.
    const lifecycle = getWorkerLifecycleConfig();
    const hydrationEnabled = lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled;
    const marketplaces = ['DE', 'IT', 'FR', 'ES'];
    const byMarketplace = Object.fromEntries(quotes.map((q) => [q.marketplace, q]));
    if (hydrationEnabled) {
      for (const mp of marketplaces) {
        const q = byMarketplace[mp];
        if (!q || !isQuoteFresh(q)) {
          await enqueue({ type: 'quote', asin, marketplace: mp, priority: PRIORITY.HIGH });
          await enqueue({ type: 'offer', asin, marketplace: mp, priority: PRIORITY.HIGH });
        }
      }
    } else {
      res.setHeader('X-Hydration-Disabled', '1');
    }

    res.json({
      asin,
      destinationProfileId: destination?._id.toString() ?? null,
      quotes,
      // Only advertise rows as "refreshing" when a worker is actually
      // running; otherwise the UI would render a permanent spinner for
      // work nothing intends to perform.
      refreshing: hydrationEnabled
        ? marketplaces.filter((mp) => !byMarketplace[mp] || !isQuoteFresh(byMarketplace[mp]))
        : [],
    });
  } catch (error) {
    logger.error(error, 'Fetch quotes error');
    res.status(500).json({ error: 'Failed to fetch quotes' });
  }
});

export default router;
