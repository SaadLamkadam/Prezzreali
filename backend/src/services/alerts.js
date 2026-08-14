/**
 * Price-watch alerts — service layer.
 *
 * Three core capabilities:
 *   - Issue & verify HMAC unsubscribe tokens (no DB lookup needed).
 *   - processAlerts(): pure-ish, iterates pending alerts, compares
 *     against search_cache, returns the list that should fire.
 *   - sendAlertEmail(): development stub. Real integration goes through
 *     a transactional provider (SES/Resend/Postmark) — wired here as a
 *     single function call so swapping providers is one diff.
 *
 * Each subscriber is a returning user; the loop pays compound interest.
 * No accounts, no sessions — email is the identity. Unsubscribe is one
 * GET with a signed token, GDPR-clean.
 */

import crypto from 'node:crypto';
import { logger } from '../utils/logger.js';

const SUBSCRIBE_SECRET =
  process.env.ALERTS_SUBSCRIBE_SECRET ||
  process.env.JWT_SECRET ||
  'change-this-in-production';

/**
 * Issue a tamper-resistant unsubscribe token. Encodes the alert _id and
 * email so the unsubscribe endpoint can verify both without a DB read
 * before deletion.
 */
export function issueUnsubscribeToken({ alertId, email }) {
  const payload = `${alertId}:${email.toLowerCase().trim()}`;
  const sig = crypto
    .createHmac('sha256', SUBSCRIBE_SECRET)
    .update(payload)
    .digest('hex')
    .slice(0, 32);
  return Buffer.from(`${payload}|${sig}`, 'utf8').toString('base64url');
}

export function verifyUnsubscribeToken(token) {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const [payload, sig] = decoded.split('|');
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac('sha256', SUBSCRIBE_SECRET)
      .update(payload)
      .digest('hex')
      .slice(0, 32);
    if (sig !== expected) return null;
    const colon = payload.indexOf(':');
    if (colon <= 0) return null;
    return {
      alertId: payload.slice(0, colon),
      email: payload.slice(colon + 1),
    };
  } catch {
    return null;
  }
}

/**
 * Find the current cheapest delivered total for an alert's product.
 * Looks up the catalog product (preferred) or, for free-text alerts,
 * the search_cache entry for the query.
 *
 * Pure on its inputs — takes db, returns { totalPrice, marketplace,
 * currency } or null. The caller (processAlerts) owns the threshold
 * comparison and the side-effects.
 */
export async function findCurrentCheapest(db, alert) {
  const productCol = db.collection('products');
  let product = null;

  if (alert.canonical_product_id) {
    product = await productCol.findOne(
      { asin: alert.canonical_product_id },
      { projection: { prices: 1, asin: 1, canonicalTitle: 1 } }
    );
  }

  if (!product && alert.search_query) {
    const cache = await db.collection('search_cache').findOne({
      query: alert.search_query.toLowerCase().trim(),
    });
    const firstAsin = cache?.products?.[0]?.asin;
    if (firstAsin) {
      product = await productCol.findOne(
        { asin: firstAsin },
        { projection: { prices: 1, asin: 1, canonicalTitle: 1 } }
      );
    }
  }

  if (!product?.prices?.length) return null;

  let cheapest = null;
  for (const p of product.prices) {
    if (p.availabilityStatus !== 'available' && p.availabilityStatus !== 'restricted') continue;
    if (p.totalPrice == null) continue;
    if (p.shippingPrice == null) continue;
    if (cheapest === null || p.totalPrice < cheapest.totalPrice) {
      cheapest = {
        totalPrice: p.totalPrice,
        marketplace: p.marketplace,
        currency: p.currency,
      };
    }
  }

  if (!cheapest) return null;
  return {
    asin: product.asin,
    canonicalTitle: product.canonicalTitle,
    ...cheapest,
  };
}

/**
 * Decide whether an alert should fire.
 *
 * Rules:
 *   - alert.priceThreshold is the user's "tell me at or below this".
 *   - If the alert has no priceThreshold, it's an availability alert —
 *     fire on first sight of an available offer.
 *   - notified=true → already fired, skip until explicitly reset.
 *
 * Pure function; testable without Mongo.
 */
export function shouldFireAlert(alert, currentCheapest) {
  if (alert.notified) return false;
  if (!currentCheapest) return false;
  if (alert.priceThreshold == null) {
    // Availability alert: any available offer fires it.
    return true;
  }
  return currentCheapest.totalPrice <= alert.priceThreshold;
}

/**
 * Walk pending alerts, compare against search_cache + products, return the
 * list that should fire NOW. Caller owns the email send + notified flip.
 */
export async function findFiringAlerts(db) {
  const alerts = await db
    .collection('product_alerts')
    .find({ notified: false })
    .limit(500)
    .toArray();

  const fires = [];
  for (const alert of alerts) {
    const currentCheapest = await findCurrentCheapest(db, alert);
    if (shouldFireAlert(alert, currentCheapest)) {
      fires.push({ alert, currentCheapest });
    }
  }
  return fires;
}

/**
 * Format an alert email body. Pure — used by both the real send path
 * and tests so the copy is locked.
 */
export function formatAlertEmail({ alert, currentCheapest, unsubscribeUrl, frontendUrl }) {
  const compareUrl = alert.canonical_product_id
    ? `${frontendUrl}/compare?q=${encodeURIComponent(alert.canonical_product_id)}`
    : `${frontendUrl}/compare?q=${encodeURIComponent(alert.search_query || '')}`;

  const subject = alert.priceThreshold != null
    ? `Price drop: ${currentCheapest.canonicalTitle || 'your product'} now ${currentCheapest.currency}${currentCheapest.totalPrice.toFixed(2)}`
    : `Now in stock for Malta: ${currentCheapest.canonicalTitle || 'your product'}`;

  const body = [
    currentCheapest.canonicalTitle || 'Your tracked product',
    '',
    `Cheapest delivered to Malta: ${currentCheapest.currency}${currentCheapest.totalPrice.toFixed(2)} on Amazon ${currentCheapest.marketplace}`,
    alert.priceThreshold != null
      ? `(your alert threshold was ${currentCheapest.currency}${alert.priceThreshold.toFixed(2)})`
      : '',
    '',
    `See all marketplaces: ${compareUrl}`,
    '',
    '— PrezzReali',
    `Unsubscribe: ${unsubscribeUrl}`,
  ]
    .filter((line) => line !== null && line !== undefined)
    .join('\n');

  return { subject, body };
}

/**
 * Resend transactional send. Free tier: 3,000 emails/month, 100/day —
 * comfortable headroom for Malta-scale alert volume. One POST endpoint,
 * no SDK dependency, swappable for any other provider by replacing this
 * function body.
 *
 * Pure-ish: returns { ok, providerMessageId } on success, throws on
 * non-2xx so the caller can decide whether to retry.
 *
 * Exported for direct testing — the network call itself is mocked via
 * an injected `fetchImpl`, default to global fetch.
 */
export async function sendViaResend({
  to,
  subject,
  body,
  apiKey,
  from,
  fetchImpl = globalThis.fetch,
}) {
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [to], subject, text: body }),
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Resend ${res.status}: ${errorBody.slice(0, 300)}`);
  }
  const json = await res.json().catch(() => ({}));
  return { ok: true, providerMessageId: json.id || null };
}

/**
 * Send an alert email through the configured transactional provider.
 *
 * ALERTS_EMAIL_PROVIDER controls dispatch:
 *   - unset / 'stub'  → log + return ok (development).
 *   - 'resend'        → POST /emails on the Resend API. Requires
 *                       RESEND_API_KEY and ALERTS_FROM_EMAIL.
 *
 * Graceful degradation: a misconfigured 'resend' (missing key, etc.)
 * logs warn and falls back to the stub. We never block the worker on
 * a provider misconfiguration — alerts as best-effort beats alerts as
 * crash-on-startup.
 */
export async function sendAlertEmail({ to, subject, body }) {
  const provider = (process.env.ALERTS_EMAIL_PROVIDER || 'stub').toLowerCase();

  if (provider === 'resend') {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.ALERTS_FROM_EMAIL;
    if (!apiKey || !from) {
      logger.warn(
        { to, hasApiKey: !!apiKey, hasFrom: !!from },
        'Resend not fully configured — falling back to stub send'
      );
    } else {
      try {
        const result = await sendViaResend({ to, subject, body, apiKey, from });
        logger.info(
          { to, subject, providerMessageId: result.providerMessageId },
          'Alert email sent via Resend'
        );
        return { ok: true, provider: 'resend', providerMessageId: result.providerMessageId };
      } catch (err) {
        logger.error({ err: err.message, to }, 'Resend send failed; alert NOT sent');
        return { ok: false, provider: 'resend', error: err.message };
      }
    }
  }

  // Stub: logs and pretends success. Used in dev, in CI, and when the
  // configured provider is misconfigured (graceful degradation).
  logger.info({ to, subject, bodyLength: body.length }, 'Alert email (stub send)');
  return { ok: true, provider: 'stub' };
}
