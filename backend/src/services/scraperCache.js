/**
 * Scraper response cache: ETag, Last-Modified, and buy-box fingerprint per
 * (asin, marketplace). Drives conditional HTTP requests and skip-parse
 * decisions in the Amazon scrape path.
 *
 * Why this exists:
 *   Every scrape costs one session-risk + one WAF token. Most re-scrapes
 *   return identical HTML — same price, same buy-box, no new information.
 *   Conditional HTTP (If-None-Match / If-Modified-Since) turns the wire
 *   request into a 304, and the buy-box fingerprint lets us skip the full
 *   parser when the price region hasn't changed.
 *
 * Trust semantics:
 *   This cache only stores HTTP-layer freshness signals. It never elevates
 *   shippingPriceSource — a fingerprint-match preserves the prior trust
 *   state, never confirms a new one. (Product Truth Rule #1.)
 */

import { createHash } from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const COLLECTION = 'scraper_cache';

/**
 * Compute a stable SHA-256 hash of the buy-box HTML region. Returns null
 * when input is empty or non-string — callers must treat null as "no
 * fingerprint available", which forces a full parse.
 *
 * @param {string|null|undefined} buyBoxHtml
 * @returns {string|null}
 */
export function computeBuyBoxHash(buyBoxHtml) {
  if (typeof buyBoxHtml !== 'string' || buyBoxHtml.length === 0) return null;
  return createHash('sha256').update(buyBoxHtml).digest('hex');
}

/**
 * Read the cached conditional-HTTP and fingerprint state for (asin,
 * marketplace). Returns null on miss or DB error — never throws.
 *
 * @param {{ asin: string, marketplace: string }} key
 * @returns {Promise<{
 *   asin: string,
 *   marketplace: string,
 *   etag: string|null,
 *   lastModified: string|null,
 *   buyBoxHash: string|null,
 *   fetchedAt: Date
 * }|null>}
 */
export async function readScraperCache({ asin, marketplace }) {
  if (!asin || !marketplace) return null;
  try {
    const db = getDatabase();
    const doc = await db.collection(COLLECTION).findOne({
      asin: asin.toUpperCase(),
      marketplace,
    });
    return doc || null;
  } catch (err) {
    logger.warn(
      { err: err.message, asin, marketplace },
      'Scraper cache read failed'
    );
    return null;
  }
}

/**
 * Persist conditional-HTTP and fingerprint state. Fire-and-forget — write
 * failures are logged but never block the scrape path.
 *
 * Pass null for any field that wasn't observed (e.g. server didn't emit
 * ETag). Existing values are overwritten, not merged — the assumption is
 * that the caller passes the full state from the most recent response.
 *
 * @param {{ asin: string, marketplace: string }} key
 * @param {{
 *   etag?: string|null,
 *   lastModified?: string|null,
 *   buyBoxHash?: string|null
 * }} data
 */
export async function writeScraperCache(key, data) {
  const { asin, marketplace } = key;
  if (!asin || !marketplace) return;
  try {
    const db = getDatabase();
    const now = new Date();
    await db.collection(COLLECTION).updateOne(
      { asin: asin.toUpperCase(), marketplace },
      {
        $set: {
          asin: asin.toUpperCase(),
          marketplace,
          etag: data.etag ?? null,
          lastModified: data.lastModified ?? null,
          buyBoxHash: data.buyBoxHash ?? null,
          fetchedAt: now,
        },
      },
      { upsert: true }
    );
  } catch (err) {
    logger.warn(
      { err: err.message, asin, marketplace },
      'Scraper cache write failed'
    );
  }
}

/**
 * Build the conditional-request headers from a cached row. Returns an
 * empty object when the cache has no usable freshness signals — callers
 * should not attach conditional headers in that case.
 *
 * @param {{ etag: string|null, lastModified: string|null }|null} cached
 * @returns {Record<string, string>}
 */
export function buildConditionalHeaders(cached) {
  if (!cached) return {};
  const headers = {};
  if (cached.etag) headers['If-None-Match'] = cached.etag;
  if (cached.lastModified) headers['If-Modified-Since'] = cached.lastModified;
  return headers;
}

/**
 * Decide what to do with a scrape response, given the prior cache row.
 *
 * Pure function — no IO. The scrape path calls this with the raw HTTP
 * response and (optionally) the buy-box HTML it extracted, and gets back
 * a verdict + the cache state it should persist.
 *
 * Outcomes:
 *   not-modified-304   — server confirmed nothing changed; skip parse,
 *                        keep prior fingerprint, just bump fetchedAt.
 *   fingerprint-match  — full body returned, but the buy-box HTML is
 *                        byte-identical to last scrape; skip parse.
 *   fingerprint-changed — buy-box HTML differs from prior; full parse.
 *   no-prior           — first scrape of this (asin, marketplace); full parse.
 *   incomplete         — we couldn't extract a buy-box hash from the body
 *                        (selector missed, body truncated). Defensive
 *                        default: parse normally, do not update the cache.
 *
 * The returned `newCacheState` is what the caller should persist via
 * writeScraperCache after parsing succeeds. It is null when the cache
 * should not be touched (incomplete outcome).
 *
 * @param {{
 *   statusCode: number,
 *   responseHeaders?: Record<string, string|undefined> | null,
 *   freshBuyBoxHtml?: string | null,
 *   prior?: {
 *     etag: string|null,
 *     lastModified: string|null,
 *     buyBoxHash: string|null
 *   } | null
 * }} input
 * @returns {{
 *   outcome: 'not-modified-304' | 'fingerprint-match' | 'fingerprint-changed' | 'no-prior' | 'incomplete',
 *   shouldFullParse: boolean,
 *   newCacheState: { etag: string|null, lastModified: string|null, buyBoxHash: string|null } | null
 * }}
 */
export function interpretScrapeResponse({
  statusCode,
  responseHeaders = null,
  freshBuyBoxHtml = null,
  prior = null,
}) {
  // 304 Not Modified — server confirmed no change. Keep prior hash, just
  // refresh the fetchedAt timestamp. Do not require fresh body.
  if (statusCode === 304) {
    return {
      outcome: 'not-modified-304',
      shouldFullParse: false,
      newCacheState: {
        etag: prior?.etag ?? null,
        lastModified: prior?.lastModified ?? null,
        buyBoxHash: prior?.buyBoxHash ?? null,
      },
    };
  }

  // Non-200 (excluding 304 above) — out of scope for cache. Force parse so
  // the caller's existing error path runs unchanged. Do not write cache.
  if (statusCode !== 200) {
    return {
      outcome: 'incomplete',
      shouldFullParse: true,
      newCacheState: null,
    };
  }

  const freshHash = computeBuyBoxHash(freshBuyBoxHtml);
  if (freshHash === null) {
    // Selector missed or body lacks the buy-box block. Defensive: parse
    // normally and skip cache update so we don't poison the cache with a
    // broken state.
    return {
      outcome: 'incomplete',
      shouldFullParse: true,
      newCacheState: null,
    };
  }

  const nextHeaders = {
    etag: responseHeaders?.etag ?? responseHeaders?.ETag ?? null,
    lastModified:
      responseHeaders?.['last-modified'] ??
      responseHeaders?.['Last-Modified'] ??
      null,
  };

  if (!prior || prior.buyBoxHash === null) {
    return {
      outcome: 'no-prior',
      shouldFullParse: true,
      newCacheState: { ...nextHeaders, buyBoxHash: freshHash },
    };
  }

  if (freshHash === prior.buyBoxHash) {
    return {
      outcome: 'fingerprint-match',
      shouldFullParse: false,
      // Refresh ETag / Last-Modified if the server emitted new ones; keep
      // the matching buy-box hash.
      newCacheState: {
        etag: nextHeaders.etag ?? prior.etag ?? null,
        lastModified: nextHeaders.lastModified ?? prior.lastModified ?? null,
        buyBoxHash: prior.buyBoxHash,
      },
    };
  }

  return {
    outcome: 'fingerprint-changed',
    shouldFullParse: true,
    newCacheState: { ...nextHeaders, buyBoxHash: freshHash },
  };
}
