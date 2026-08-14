import express from 'express';
import rateLimit from 'express-rate-limit';
import { ObjectId } from 'mongodb';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';
import {
  issueUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../services/alerts.js';

const router = express.Router();

// Public-facing form — strict rate limit so a hostile client can't
// bury us in junk subscriptions.
const subscribeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safePriceThreshold(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 100000) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Validate and normalise a POST /api/alerts request body.
 *
 * Accepts either `canonical_product_id` or `asin` (alias). Internally we
 * always use canonical_product_id.
 *
 * Returns { ok: true, email, canonical_product_id, search_query, ... } on
 * success, or { ok: false, status, error } on validation failure.
 *
 * Exported for unit tests (no HTTP or DB dependency).
 */
export function validateAlertBody(body) {
  const { email, search_query } = body ?? {};
  const canonical_product_id = body?.canonical_product_id || body?.asin || null;

  if (!email || !EMAIL_RX.test(email)) {
    return { ok: false, status: 400, error: 'Valid email is required' };
  }
  if (!canonical_product_id && !search_query) {
    return {
      ok: false,
      status: 400,
      error: 'Either canonical_product_id (or asin) or search_query is required',
    };
  }
  return { ok: true, email, canonical_product_id: canonical_product_id || null, search_query: search_query || null };
}

/**
 * POST /api/alerts
 * Subscribe to a price-watch or back-in-stock alert.
 * Body: { email, canonical_product_id?, asin?, search_query?, query_dimensions?,
 *         priceThreshold? }
 *
 * `asin` is accepted as an alias for `canonical_product_id` so callers using
 * either field name work without changes. Internally we always store
 * canonical_product_id.
 *
 * priceThreshold is optional:
 *   - omitted → "tell me when it's available" (back-in-stock alert)
 *   - present → "tell me when total ≤ N" (price-watch)
 */
router.post('/', subscribeLimiter, async (req, res) => {
  const validation = validateAlertBody(req.body);
  if (!validation.ok) {
    return res.status(validation.status).json({ error: validation.error });
  }
  const { email, canonical_product_id, search_query } = validation;
  const query_dimensions = req.body.query_dimensions;

  const priceThreshold = safePriceThreshold(req.body.priceThreshold);

  try {
    const db = getDatabase();
    const normalisedEmail = email.toLowerCase().trim();

    const upsertResult = await db.collection('product_alerts').updateOne(
      {
        email: normalisedEmail,
        canonical_product_id: canonical_product_id || null,
        search_query: search_query || null,
      },
      {
        $set: {
          priceThreshold,
          query_dimensions: query_dimensions || {},
          updatedAt: new Date(),
        },
        $setOnInsert: {
          email: normalisedEmail,
          canonical_product_id: canonical_product_id || null,
          search_query: search_query || null,
          createdAt: new Date(),
          notified: false,
        },
      },
      { upsert: true }
    );

    // Fetch the row so we can issue an unsubscribe token now (the
    // confirmation email surfaces it). On insert, upsertedId carries the
    // new id; on update, find it from the upsert key.
    const alertId =
      upsertResult.upsertedId?.toString() ||
      (
        await db.collection('product_alerts').findOne(
          {
            email: normalisedEmail,
            canonical_product_id: canonical_product_id || null,
            search_query: search_query || null,
          },
          { projection: { _id: 1 } }
        )
      )?._id?.toString();

    const unsubscribeToken = alertId
      ? issueUnsubscribeToken({ alertId, email: normalisedEmail })
      : null;

    logger.info(
      { email: normalisedEmail, canonical_product_id, search_query, priceThreshold },
      'Alert created'
    );
    res.status(201).json({
      success: true,
      alertId,
      unsubscribeToken,
    });
  } catch (error) {
    logger.error(error, 'Alert creation error');
    res.status(500).json({ error: 'Failed to create alert' });
  }
});

/**
 * GET /api/alerts/unsubscribe?token=<base64url>
 * Verifies the HMAC token and deletes the matching alert. No DB lookup
 * is needed to verify the token — only to delete the row.
 */
router.get('/unsubscribe', async (req, res) => {
  const token = String(req.query.token || '');
  if (!token) return res.status(400).json({ error: 'token is required' });

  const decoded = verifyUnsubscribeToken(token);
  if (!decoded) return res.status(400).json({ error: 'invalid token' });

  try {
    const db = getDatabase();
    let _id;
    try {
      _id = new ObjectId(decoded.alertId);
    } catch {
      return res.status(400).json({ error: 'invalid token' });
    }
    const result = await db.collection('product_alerts').deleteOne({
      _id,
      email: decoded.email,
    });
    res.json({ ok: true, deleted: result.deletedCount === 1 });
  } catch (error) {
    logger.error(error, 'Alert unsubscribe error');
    res.status(500).json({ error: 'Unsubscribe failed' });
  }
});

export default router;
