/**
 * Sitemap state store. Persists the last observed (asin, marketplace,
 * lastmod) tuple from Amazon's public sitemaps so the watcher can detect
 * what changed between cycles.
 *
 * Why this exists:
 *   The sitemap-driven refresh signal is "this ASIN's <lastmod> moved
 *   forward since we last checked." That requires remembering the prior
 *   <lastmod> value — hence this collection.
 *
 *   Failed fetches do not bump rows here. A 503 from Amazon's CDN does
 *   not mean the catalog changed; it means we missed the signal.
 *
 * Trust semantics:
 *   This store is advisory, not authoritative. It records HTTP-layer
 *   freshness signals. It never elevates shippingPriceSource and never
 *   gates whether a result is shown to users.
 *
 * The actual fetch + diff + enqueue dance lives in workers/sitemapWatcher.js.
 * This module is pure storage.
 */

import { logger } from '../utils/logger.js';

export const SITEMAP_STATE_COLLECTION = 'sitemap_state';
export const SITEMAP_HTTP_STATE_COLLECTION = 'sitemap_http_state';

/**
 * Read the validators and last observed <lastmod> for one sitemap URL.
 * This state is separate from per-ASIN sitemap_state rows because the HTTP
 * resource, not an individual product, owns ETag / Last-Modified validators.
 */
export async function readSitemapHttpState(db, url) {
  if (!db || !url) return null;
  try {
    return await db.collection(SITEMAP_HTTP_STATE_COLLECTION).findOne({ url });
  } catch (err) {
    logger.warn({ err: err.message, url }, 'sitemap_http_state read failed');
    return null;
  }
}

/**
 * Persist validators only after the caller successfully parses the response.
 * A malformed 200 must not advance state and suppress the next retry.
 */
export async function upsertSitemapHttpState(db, {
  url,
  etag = null,
  lastModified = null,
  lastmod = null,
}) {
  if (!db || !url) return false;
  try {
    await db.collection(SITEMAP_HTTP_STATE_COLLECTION).updateOne(
      { url },
      {
        $set: {
          url,
          etag,
          lastModified,
          lastmod,
          fetchedAt: new Date(),
        },
      },
      { upsert: true }
    );
    return true;
  } catch (err) {
    logger.warn({ err: err.message, url }, 'sitemap_http_state upsert failed');
    return false;
  }
}

/**
 * Read a sitemap_state row. Returns null on miss or DB error.
 *
 * @param {object} db - Mongo db handle (injected for testability).
 * @param {{ asin: string, marketplace: string }} key
 * @returns {Promise<{
 *   asin: string,
 *   marketplace: string,
 *   lastmod: string|null,
 *   seenAt: Date
 * }|null>}
 */
export async function readSitemapState(db, { asin, marketplace }) {
  if (!db || !asin || !marketplace) return null;
  try {
    return await db.collection(SITEMAP_STATE_COLLECTION).findOne({
      asin: asin.toUpperCase(),
      marketplace,
    });
  } catch (err) {
    logger.warn(
      { err: err.message, asin, marketplace },
      'sitemap_state read failed'
    );
    return null;
  }
}

/**
 * Strict read for delivery-critical watcher processing. Unlike the advisory
 * read above, DB errors propagate so callers do not mistake an outage for a
 * first-seen baseline and advance past a real change.
 */
export async function readSitemapStateStrict(db, { asin, marketplace }) {
  if (!db || !asin || !marketplace) {
    throw new Error('readSitemapStateStrict requires db, asin, and marketplace');
  }
  return db.collection(SITEMAP_STATE_COLLECTION).findOne({
    asin: asin.toUpperCase(),
    marketplace,
  });
}

/**
 * Persist or update one sitemap_state row. Upsert keyed by (asin,
 * marketplace). Returns true on success, false on DB error.
 *
 * @param {object} db
 * @param {{
 *   asin: string,
 *   marketplace: string,
 *   lastmod: string|null
 * }} row
 */
export async function upsertSitemapState(db, { asin, marketplace, lastmod }) {
  if (!db || !asin || !marketplace) return false;
  try {
    await db.collection(SITEMAP_STATE_COLLECTION).updateOne(
      { asin: asin.toUpperCase(), marketplace },
      {
        $set: {
          asin: asin.toUpperCase(),
          marketplace,
          lastmod: lastmod ?? null,
          seenAt: new Date(),
        },
      },
      { upsert: true }
    );
    return true;
  } catch (err) {
    logger.warn(
      { err: err.message, asin, marketplace },
      'sitemap_state upsert failed'
    );
    return false;
  }
}

/**
 * Decide whether an observed (asin, lastmod) tuple represents a change
 * vs the prior persisted row. Pure function — no IO. The watcher uses
 * this to drive enqueue decisions.
 *
 * Cases:
 *   - prior is null                 → 'first-seen'   (baseline only)
 *   - observed.lastmod is null      → 'unknown'      (do not enqueue;
 *                                      Amazon stripped the timestamp)
 *   - prior.lastmod is null         → 'first-lastmod' (baseline only)
 *   - observed.lastmod > prior      → 'changed'      (enqueue)
 *   - observed.lastmod <= prior     → 'unchanged'    (do not enqueue)
 *
 * Lastmod comparison is string-based when both look like ISO-8601 dates
 * or short YYYY-MM-DD. That works because ISO-8601 sorts lexicographically.
 *
 * @param {{ lastmod: string|null }} observed
 * @param {{ lastmod: string|null }|null} prior
 * @returns {'first-seen'|'first-lastmod'|'changed'|'unchanged'|'unknown'}
 */
export function classifySitemapChange(observed, prior) {
  const observedLm = observed?.lastmod ?? null;
  if (observedLm === null) return 'unknown';
  if (!prior) return 'first-seen';
  const priorLm = prior.lastmod ?? null;
  if (priorLm === null) return 'first-lastmod';
  if (observedLm > priorLm) return 'changed';
  return 'unchanged';
}
