import express from 'express';
import { getDatabase } from '../db/connection.js';
import { requireAdmin, requireAuth } from '../utils/auth.js';
import { logger } from '../utils/logger.js';
import { AFFILIATE_TAGS as DEFAULT_AFFILIATE_TAGS } from '../config/affiliate.js';
import { recordClickThrough } from '../services/cacheMetrics.js';

const router = express.Router();

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

/**
 * Classify the slot status for analytics/logging only — NEVER used to block
 * the redirect. Maltese shoppers frequently use parcel-forwarders (Forward2Me,
 * Borderlinx, EUgo) or ship to EU friends/family, so even an Amazon-flagged
 * "no_malta_shipping" listing has a legitimate click-through path. The
 * affiliate redirect always succeeds; this hint only feeds telemetry.
 *
 * @param {object|undefined} slot
 * @returns {'no_malta_shipping' | 'unavailable' | 'not_sold_here' | 'verifying' | 'unknown' | 'ok'}
 */
export function classifySlotForRedirect(slot) {
  if (!slot) return 'unknown';
  switch (slot.availabilityStatus) {
    case 'no_malta_shipping':
      return 'no_malta_shipping';
    case 'hard_unavailable':
      return 'unavailable';
    case 'not_sold_here':
      return 'not_sold_here';
    default:
      if (slot.needsHydration) return 'verifying';
      return 'ok';
  }
}

/**
 * GET /api/affiliate/redirect?asin=X&marketplace=DE
 * 302 redirect to Amazon with affiliate tag appended server-side.
 * Client never sees the affiliate tag.
 */
router.get('/redirect', async (req, res) => {
  const { asin, marketplace } = req.query;

  if (!asin || !marketplace) {
    return res.status(400).json({ error: 'asin and marketplace are required' });
  }

  const mp = marketplace.toUpperCase();
  const domain = MARKETPLACE_DOMAINS[mp];
  if (!domain) {
    return res.status(400).json({ error: `Unknown marketplace: ${marketplace}` });
  }

  // Optional cacheAge query param — when the frontend knows how stale the
  // data was at click time, it forwards the age (seconds). Sanitised to a
  // sensible range so a hostile request can't poison the bucket counters.
  let cacheAgeSeconds;
  if (req.query.cacheAge !== undefined) {
    const parsed = Number.parseInt(req.query.cacheAge, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 86400) {
      cacheAgeSeconds = parsed;
    }
  }

  // Optional client-issued click id — UUID-ish — so the survey response
  // submitted later can find this observation row. Validated as
  // [a-z0-9-]{8,64} so a hostile client can't write a giant string into
  // the index.
  let clickId = null;
  if (typeof req.query.clickId === 'string' && /^[a-z0-9-]{8,64}$/i.test(req.query.clickId)) {
    clickId = req.query.clickId;
  }

  // Trust-loop snapshot: figures the user trusted at click time. Each is
  // strictly validated and any out-of-range value is dropped silently —
  // an observation with two of four numbers is more useful than no
  // observation, and a malicious request can't inject prices that
  // anchor the price-drift histogram.
  const safeMoney = (v) => {
    if (v === undefined || v === null) return null;
    const n = Number.parseFloat(v);
    if (!Number.isFinite(n) || n < 0 || n > 100000) return null;
    return Math.round(n * 100) / 100;
  };
  const seenBasePrice = safeMoney(req.query.seenBase);
  const seenShippingPrice = safeMoney(req.query.seenShip);
  const seenTotalPrice = safeMoney(req.query.seenTotal);
  const seenCurrency =
    typeof req.query.seenCcy === 'string' && /^[A-Z€£$]{1,3}$/i.test(req.query.seenCcy)
      ? req.query.seenCcy
      : null;

  try {
    const db = getDatabase();

    // Always-redirect policy. We never 4xx the user out of the click —
    // Maltese shoppers frequently use parcel-forwarders or have items
    // shipped to EU friends/family, so even "no_malta_shipping" listings
    // have a real click-through path. The slot classification is logged
    // for analytics only.
    const product = await db.collection('products').findOne(
      { asin: asin.toUpperCase() },
      { projection: { prices: 1 } }
    );
    const slot = product?.prices?.find((p) => p.marketplace === mp);
    const slotClass = classifySlotForRedirect(slot);

    const config = await db.collection('affiliate_configs').findOne({
      marketplace: mp,
      enabled: true,
    });

    const tag = config?.affiliate_tag || DEFAULT_AFFILIATE_TAGS[mp];
    const baseUrl = `https://www.${domain}/dp/${asin.toUpperCase()}`;
    const url = tag ? `${baseUrl}?tag=${tag}` : baseUrl;

    recordClickThrough({ marketplace: mp, cacheAgeSeconds });

    // Trust-loop observation — append-only, fire-and-forget. An
    // observation write must never block or 5xx the redirect.
    db.collection('clickthrough_observations')
      .insertOne({
        asin: asin.toUpperCase(),
        marketplace: mp,
        clickedAt: new Date(),
        cacheAgeSeconds: cacheAgeSeconds ?? null,
        slotClass,
        clickId,
        seen: {
          basePrice: seenBasePrice,
          shippingPrice: seenShippingPrice,
          totalPrice: seenTotalPrice,
          currency: seenCurrency,
          inferredFreeShipping: seenShippingPrice === 0,
        },
        // Survey response lands here when the user answers the post-click
        // banner. null means "not asked / not answered". Indexed for the
        // daily matchRate aggregation.
        surveyResponse: null,
        surveyAnsweredAt: null,
      })
      .catch((e) => logger.warn({ err: e.message }, 'Click-through observation insert failed'));

    logger.info(
      { asin, marketplace: mp, tag: tag || 'none', slotClass, cacheAgeSeconds },
      'Affiliate redirect'
    );
    res.redirect(302, url);
  } catch (error) {
    logger.error(error, 'Affiliate redirect error');
    return res.status(500).json({ error: 'Affiliate redirect failed' });
  }
});

/**
 * GET /api/affiliate/configs
 * Returns all affiliate configurations (admin only)
 */
router.get('/configs', requireAdmin, async (req, res) => {
  try {
    const db = getDatabase();
    const configs = await db.collection('affiliate_configs').find({}).toArray();
    res.json(configs);
  } catch (error) {
    logger.error(error, 'Fetch affiliate configs error');
    res.status(500).json({ error: 'Failed to fetch configurations' });
  }
});

/**
 * PUT /api/affiliate/configs/:marketplace
 * Update affiliate tag for a marketplace (admin only)
 * Body: { affiliate_tag, enabled }
 */
router.put('/configs/:marketplace', requireAdmin, async (req, res) => {
  const { marketplace } = req.params;
  const { affiliate_tag, enabled } = req.body;

  if (!MARKETPLACE_DOMAINS[marketplace.toUpperCase()]) {
    return res.status(400).json({ error: `Unknown marketplace: ${marketplace}` });
  }

  try {
    const db = getDatabase();
    await db.collection('affiliate_configs').updateOne(
      { marketplace: marketplace.toUpperCase() },
      {
        $set: {
          marketplace: marketplace.toUpperCase(),
          affiliate_tag: affiliate_tag || '',
          enabled: enabled !== false,
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );

    logger.info({ marketplace, enabled }, 'Affiliate config updated');
    res.json({ success: true });
  } catch (error) {
    logger.error(error, 'Update affiliate config error');
    res.status(500).json({ error: 'Failed to update configuration' });
  }
});

/**
 * POST /api/affiliate/configs/invalidate
 * Invalidate price cache for an ASIN (admin only)
 */
router.post('/configs/invalidate', requireAdmin, async (req, res) => {
  const { asin, marketplace } = req.body;

  try {
    const db = getDatabase();
    const query = { asin };
    if (marketplace) query.marketplace = marketplace.toUpperCase();

    const result = await db.collection('scraper_cache').deleteMany(query);
    logger.info({ asin, marketplace, deleted: result.deletedCount }, 'Cache invalidated');
    res.json({ success: true, deletedCount: result.deletedCount });
  } catch (error) {
    logger.error(error, 'Cache invalidation error');
    res.status(500).json({ error: 'Invalidation failed' });
  }
});

export default router;
