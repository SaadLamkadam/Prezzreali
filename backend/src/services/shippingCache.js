/**
 * Shipping verification cache.
 *
 * Hydration is expensive — full PDP fetch + parse + selector match. But the
 * answer ("does this ASIN ship to Malta from this marketplace, at what cost,
 * with what ETA?") is orthogonal to buybox price: shipping cost to Malta from
 * DE is the same whether the item costs €10 or €15. Seller changes invalidate
 * the answer; price changes do not.
 *
 * We key the cached shipping tuple by:
 *   asin + marketplace
 *
 * This allows cache hits to survive price changes and is simple to check
 * BEFORE the PDP scrape, avoiding the expensive fetch on cache hits.
 *
 * TTL is short (6h default) so a misclassified result auto-expires; a stale
 * cache here is bad UX (user sees wrong shipping cost), so we err short.
 */

import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const COLLECTION = 'shipping_cache';
const DEFAULT_TTL_MS_CONFIRMED   = 24 * 60 * 60 * 1000; // confirmed Malta route
const DEFAULT_TTL_MS_UNCONFIRMED =  6 * 60 * 60 * 1000; // ok but not Malta-confirmed
const DEFAULT_TTL_MS_FAILURE     =  2 * 60 * 60 * 1000; // failure outcomes

/**
 * Compute a deterministic fingerprint of the buybox state. Stable across
 * runs so cache lookups hit. Currently just (basePrice, currency); when we
 * extract the seller name we should fold it in here.
 *
 * This function is kept for backwards compatibility with existing code
 * that references it, but the cache now keys by (asin, marketplace) instead.
 *
 * @param {{ basePrice: number|null, currency: string|null }} state
 * @returns {string|null}  null when state lacks the inputs to fingerprint
 */
export function buyboxFingerprint(state) {
  // Deprecated: cache no longer uses fingerprints. This function is kept
  // to avoid breaking imports in other modules.
  return null;
}

/**
 * Read a cached shipping resolution. Returns null on miss / expired / DB
 * error. Never throws — cache lookups are advisory.
 */
export async function readShippingCache({ asin, marketplace }) {
  if (!asin || !marketplace) return null;
  try {
    const db = getDatabase();
    const doc = await db.collection(COLLECTION).findOne({
      asin: asin.toUpperCase(),
      marketplace,
    });
    if (!doc) return null;
    if (doc.expiresAt && new Date(doc.expiresAt).getTime() < Date.now()) {
      return null;
    }
    if (doc.maltaContextConfirmed === false && doc.shippingOutcome === 'ok') {
      logger.debug({ asin, marketplace }, 'Shipping cache hit rejected — written without Malta context');
      return null;
    }
    return doc;
  } catch (err) {
    logger.warn({ err: err.message, asin, marketplace }, 'Shipping cache read failed');
    return null;
  }
}

/**
 * Persist a shipping resolution. Fire-and-forget caller side — write failures
 * are logged but never block the hydration response.
 *
 * @param {object} key - { asin, marketplace }
 * @param {object} data - Shipping resolution data
 * @param {number} [ttlMs] - Optional TTL override (default 6h for 'ok', shorter for failures)
 */
export async function writeShippingCache(key, data, ttlMs) {
  const { asin, marketplace } = key;
  if (!asin || !marketplace) return;

  // Malta non-deliverable outcomes are stable — Amazon's Malta policy rarely changes.
  // 30-day TTL prevents re-scraping confirmed-blocked products every 2h.
  const NO_MALTA_STATUSES = new Set([
    'no_malta_shipping',
    'not_sold_here',
    'hard_unavailable',
  ]);
  const isNoMaltaOutcome = NO_MALTA_STATUSES.has(data?.availabilityStatus);
  const effectiveTtl = isNoMaltaOutcome
    ? 30 * 24 * 60 * 60 * 1000  // 30 days
    : (typeof ttlMs === 'number' ? ttlMs
      : (data?.shippingOutcome === 'ok'
        ? (data?.maltaContextConfirmed ? DEFAULT_TTL_MS_CONFIRMED : DEFAULT_TTL_MS_UNCONFIRMED)
        : DEFAULT_TTL_MS_FAILURE));

  const actualTtl = effectiveTtl;

  try {
    const db = getDatabase();
    const now = new Date();
    await db.collection(COLLECTION).updateOne(
      { asin: asin.toUpperCase(), marketplace },
      {
        $set: {
          asin: asin.toUpperCase(),
          marketplace,
          shippingPrice: data.shippingPrice,
          shippingPriceSource: data.shippingPriceSource ?? null,
          deliveryEstimate: data.deliveryEstimate,
          availabilityStatus: data.availabilityStatus,
          shippingOutcome: data.shippingOutcome,
          maltaContextConfirmed: data.maltaContextConfirmed ?? null,
          etag: data.etag ?? null,
          lastModified: data.lastModified ?? null,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + actualTtl),
        },
      },
      { upsert: true }
    );
  } catch (err) {
    logger.warn({ err: err.message, asin, marketplace }, 'Shipping cache write failed');
  }
}
