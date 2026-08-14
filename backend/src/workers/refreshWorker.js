/**
 * Refresh worker — drains refresh_jobs, hydrates products with real Malta
 * shipping data, and updates the `products` collection in place.
 *
 * Job types:
 *   - 'hydrate'  →  fetch one (asin, marketplace) product page, write the
 *                   normalized price row into products.prices[].
 *   - 'offer' / 'quote'  →  legacy types kept for the marketplace_offers /
 *                            delivery_quotes split; treated as 'hydrate'
 *                            for now since they collapse to the same work.
 */

import { getDatabase } from '../db/connection.js';
import { gotScraping } from 'got-scraping';
import { getMaltaEgressConfig } from '../config/maltaEgress.js';
import { hydrate, isCrossMarketplaceConsistent } from '../services/productHydrator.js';
import { sanitizePriceRow } from '../services/priceSanity.js';
import { claimNext, claimNextBatch, claimByAsin, complete, reclaimStuck, retry } from '../services/refreshQueue.js';
import { recordHydration } from '../services/workerMetrics.js';
import { TIER_FRESH_MS } from '../services/freshnessPolicy.js';
import { warmAllSessions, isMarketplaceBlocked } from '../services/amazonSession.js';
import { getPageContextStats } from '../services/maltaContextVerifier.js';
import { startSessionWarmerCron } from './sessionWarmer.js';
import { shouldSkipFailedOutcome } from '../services/failureCache.js';
import { BATTERY_PRODUCT_RE } from '../config/maltaShippingRestrictions.js';
import { getItems as paApiGetItems } from '../services/paApiClient.js';
import { getSessionConfidence } from '../services/sessionQuality.js';
import { appendPriceSnapshot } from '../services/priceHistory.js';
import { getDelayMultiplier, readScheduleHints } from '../services/learnedSchedule.js';
import {
  setRefreshWorkerRunning,
  recordDrain,
  recordRefreshWorkerError,
} from '../state/workerState.js';
import { logger } from '../utils/logger.js';

const UNRESOLVED_AVAILABILITY = new Set([null, undefined, '', 'pending']);

let lastEgressCheck = { country: 'unknown', ip: null, checkedAt: null, source: 'not-checked' };

export function getLastEgressCheck() {
  return { ...lastEgressCheck };
}

/**
 * Boot-time runtime assertion that the worker's egress IP is in Malta.
 * Required because `ALLOW_NON_MALTA_EGRESS=true` previously masked the case
 * where Railway's default region serves Amazon directly, producing non-Malta
 * context with `degradedSessionRate: 1.0`. See G-MALTA-EGRESS-001.
 *
 * Behavior:
 *  - ALLOW_NON_MALTA_EGRESS=true → warn, skip, return.
 *  - ipapi.co returns MT → log success, store result.
 *  - ipapi.co returns non-MT → log error and process.exit(1).
 *  - Network/timeout failure → warn, proceed (do not block on geo provider).
 */
export async function assertMaltaEgress({ timeoutMs = 5000, request = gotScraping } = {}) {
  if (process.env.ALLOW_NON_MALTA_EGRESS === 'true') {
    logger.warn('ALLOW_NON_MALTA_EGRESS=true — skipping egress assertion');
    lastEgressCheck = { country: 'unknown', ip: null, checkedAt: new Date().toISOString(), source: 'override' };
    return;
  }
  try {
    const egress = getMaltaEgressConfig();
    const proxyOptions = egress.hasProxy ? { proxyUrl: egress.proxyUrl } : {};
    const res = await request({
      ...proxyOptions,
      url: 'https://ipapi.co/json/',
      method: 'GET',
      responseType: 'json',
      throwHttpErrors: false,
      timeout: { request: timeoutMs, secureConnect: Math.min(timeoutMs, 6000), socket: timeoutMs },
    });
    const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
    const country = body?.country_code || 'unknown';
    const ip = body?.ip || null;
    lastEgressCheck = {
      country,
      ip,
      checkedAt: new Date().toISOString(),
      source: egress.hasProxy ? 'ipapi.co:proxy' : 'ipapi.co',
    };
    if (country === 'unknown' || !ip) {
      logger.warn({ country, ip }, 'Egress assertion check returned no usable geo result — proceeding');
      return;
    }
    if (country !== 'MT') {
      logger.error({ country, ip }, 'EGRESS ASSERTION FAILED — worker IP is not Malta');
      logger.error('Set TS_EXIT_NODE to a Malta exit node, or set ALLOW_NON_MALTA_EGRESS=true to override');
      process.exit(1);
    }
    logger.info({ country, ip }, 'Egress assertion passed — Malta IP confirmed');
  } catch (err) {
    logger.warn({ err: err?.message || String(err) }, 'Egress assertion check failed — proceeding (network/timeout)');
    lastEgressCheck = { country: 'unknown', ip: null, checkedAt: new Date().toISOString(), source: 'check-failed' };
  }
}

/**
 * Cross-marketplace price consistency guard.
 *
 * If a freshly-hydrated basePrice deviates by > 40% from the median of the
 * same ASIN's other recently-confirmed (< 48h) marketplace basePrices, flag
 * it as suspect. Bot-degraded sessions occasionally return a plausible-looking
 * but wrong price (e.g. coupon callout interpreted as buybox); cross-market
 * consistency catches these even when the value passes the basePrice bracket
 * sanity check.
 *
 * Returns null when:
 *   - inputs are missing
 *   - we have fewer than 2 other confirmed markets to compare against
 *   - deviation is ≤ 40%
 *
 * Skips the lookup entirely when SKIP_DB=true so unit tests do not need to
 * stub the database.
 *
 * Exported for unit testing.
 */
export async function checkPriceConsistency({ asin, marketplace, newBasePrice, db }) {
  if (process.env.SKIP_DB === 'true') return null;
  if (!asin || !marketplace || typeof newBasePrice !== 'number' || newBasePrice <= 0) return null;
  if (!db) return null;

  const product = await db.collection('products').findOne({ asin });
  if (!product || !Array.isArray(product.prices)) return null;

  const fortyEightHoursAgo = Date.now() - 48 * 60 * 60 * 1000;
  const otherPrices = product.prices
    .filter((p) => p.marketplace !== marketplace)
    .filter((p) => typeof p.basePrice === 'number' && p.basePrice > 0)
    .filter((p) => !p.needsReverification)
    .filter((p) => {
      if (!p.lastChecked) return false;
      const t = new Date(p.lastChecked).getTime();
      return Number.isFinite(t) && t >= fortyEightHoursAgo;
    })
    .map((p) => p.basePrice)
    .sort((a, b) => a - b);

  if (otherPrices.length < 2) {
    // No sibling marketplaces to compare against — fall back to same-marketplace
    // previous price. Catches per-unit callout / installment artifacts on products
    // only tracked on a single marketplace (e.g. DE-only listing).
    const ownRow = product.prices.find(p => p.marketplace === marketplace);
    const prevPrice = ownRow?.basePrice;
    if (typeof prevPrice !== 'number' || prevPrice <= 0) return null;
    const deviation = Math.abs(newBasePrice - prevPrice) / prevPrice;
    if (deviation > 0.5) {
      return {
        status: 'historical_consistency_fail',
        newPrice: newBasePrice,
        previousPrice: prevPrice,
        deviationPct: Math.round(deviation * 100),
        singleMarketplace: true,
      };
    }
    return null;
  }

  const median = otherPrices[Math.floor(otherPrices.length / 2)];
  const deviation = Math.abs(newBasePrice - median) / median;
  if (deviation > 0.4) {
    return {
      status: 'price_consistency_fail',
      newPrice: newBasePrice,
      medianOtherMarkets: median,
      deviationPct: Math.round(deviation * 100),
    };
  }
  return null;
}

/**
 * Decide whether a freshly hydrated price row passes every Phase 1 + Phase 2
 * verification guard. Pure — takes the candidate `update` object, returns a
 * boolean. Exported so the reverification sweep + unit tests can use the
 * same definition the persistence path applies.
 *
 * A row passes when:
 *   - Guards 1 + 2 (hydrator) did not flag it (needsReverification is falsy)
 *   - basePrice is a positive finite number
 *   - shippingPriceSource is one of confirmed | cart-simulated (delivery proven)
 *   - Cross-marketplace consistency (Guard 4) did not downgrade it to 'suspect'
 */
export function passesAllVerificationGuards(update) {
  if (!update) return false;
  if (update.needsReverification) return false;
  if (typeof update.basePrice !== 'number' || !(update.basePrice > 0)) return false;
  const src = update.shippingPriceSource;
  if (src !== 'confirmed' && src !== 'cart-simulated') return false;
  if (update.verificationTier === 'suspect') return false;
  return true;
}

/**
 * Classify an error to determine the appropriate retry delay.
 * Returns a reason string that maps to RETRY_DELAY_BY_REASON in refreshQueue.js.
 *
 * Note: "No title" errors from productHydrator indicate a 200 OK response where
 * the page is a bot challenge (protective HTML from Amazon). Treat as captcha,
 * not parse_failure, so backoff is 5 minutes not 30 seconds.
 */
function classifyErrorReason(error, job) {
  if (!error) return 'unknown';

  const msg = String(error?.message || error).toLowerCase();
  const code = error?.code || '';

  // CAPTCHA / bot challenge errors — includes "No title" which indicates
  // Amazon served protective HTML even though HTTP 200 was returned
  if (/captcha|bot challenge|verify you are human|interstitial|no title.*bot challenge|robot check/.test(msg)) {
    return 'captcha';
  }

  // Rate limiting (429, 503)
  if (code === 429 || code === '429' || /rate limit|too many requests|throttled/.test(msg)) {
    return 'rate_limited';
  }
  if (code === 503 || code === '503' || /service unavailable|temporarily unavailable/.test(msg)) {
    return 'rate_limited';
  }

  // Circuit breaker opened (marketplace is hot)
  if (job && isMarketplaceBlocked(job.marketplace)) {
    return 'circuit_open';
  }

  // Network timeouts
  if (/timeout|timed out|econnreset|econnrefused/.test(msg)) {
    return 'network_timeout';
  }

  // Parse failures (selectors failed, DOM changed)
  if (/no title|parse|extract|selector|cheerio/.test(msg)) {
    return 'parse_failure';
  }

  return 'unknown';
}

/**
 * Decide whether a hydration job can be skipped because the existing row is
 * still fresh enough to display. Pure: takes the row + job, returns boolean.
 *
 * Skip rules:
 *   - Forced jobs (user-triggered "Check other sellers") must always re-fetch.
 *   - Offers-mode jobs target a different surface (offer listing) — never
 *     short-circuit them.
 *   - The row must already be resolved (needsHydration=false, real status).
 *   - lastChecked must be within OFFER_FRESH_MS.
 *
 * Exported for unit testing.
 */
export function shouldSkipAsFresh(job, row, productTier = 'COLD', now = Date.now()) {
  if (!row) return false;
  if (job.force) return false;
  if (job.mode && job.mode !== 'auto') return false;
  if (row.needsHydration) return false;
  if (UNRESOLVED_AVAILABILITY.has(row.availabilityStatus)) return false;
  const lastChecked = row.lastChecked ? new Date(row.lastChecked).getTime() : 0;
  if (!lastChecked) return false;
  
  const freshMs = TIER_FRESH_MS[productTier] || TIER_FRESH_MS.COLD;
  return now - lastChecked < freshMs;
}

let shuttingDown = false;
let reclaimPromise = null;

// Cap how many in-flight hydrations we allow per Amazon marketplace at once.
// Hammering a single marketplace in parallel is the fastest route into a 503
// or captcha gate — which then trips the circuit breaker and dark-marks the
// marketplace for 5 min. 3 is the sweet spot from production observation:
// drains a 6-result page in ~2× the time of a single hydration instead of
// 6×, while staying below the empirical WAF threshold for amazon.de/it.
// Lower this back to 2 if circuit-breaker trips spike on /api/admin/
// telemetry/worker.
const MAX_CONCURRENT_PER_MARKETPLACE = 3;
const LEARNED_HINT_REFRESH_MS = 5 * 60 * 1000;
const TRACKED_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

/**
 * Convert learned delay multipliers into conservative per-marketplace
 * concurrency caps. A struggling marketplace slows independently without
 * suppressing healthy marketplaces.
 */
export function buildMarketplaceConcurrencyCaps(
  hints,
  hourUtc = new Date().getUTCHours(),
  baseCap = MAX_CONCURRENT_PER_MARKETPLACE
) {
  const caps = new Map();
  for (const marketplace of TRACKED_MARKETPLACES) {
    const delayMultiplier = getDelayMultiplier(hints, { marketplace, hourUtc });
    caps.set(marketplace, Math.max(1, Math.floor(baseCap / delayMultiplier)));
  }
  return caps;
}

/**
 * Run async tasks grouped by key with a per-key concurrency cap.
 * Across keys we run in parallel; within a key we run at most `cap` at a time.
 * Pure utility — exported so it can be unit-tested.
 *
 * @template T
 * @param {Array<{key: string, run: () => Promise<T>}>} tasks
 * @param {number} cap  per-key concurrency cap (>= 1)
 * @returns {Promise<void>}
 */
export async function runWithPerKeyCap(tasks, cap, capByKey = null) {
  const groups = new Map();
  for (const task of tasks) {
    if (!groups.has(task.key)) groups.set(task.key, []);
    groups.get(task.key).push(task);
  }

  await Promise.all(
    Array.from(groups.entries()).map(async ([key, group]) => {
      let cursor = 0;
      const configuredCap = capByKey?.get?.(key);
      const keyCap = Number.isFinite(configuredCap)
        ? Math.max(1, Math.floor(configuredCap))
        : Math.max(1, Math.floor(cap));
      const workers = Array.from({ length: Math.min(keyCap, group.length) }, async () => {
        while (cursor < group.length) {
          const idx = cursor++;
          await group[idx].run();
        }
      });
      await Promise.all(workers);
    })
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Batch PA API lookups by marketplace before scraping.
 * Groups jobs by marketplace and calls PA API for up to 10 ASINs per call.
 * Returns a Map where key is "ASIN:marketplace" and value is the PA API result
 * (or null if PA API skipped/failed).
 *
 * This optimization eliminates ~0.5–1s per product by doing structured lookups
 * before expensive scraping, reducing overall hydration time.
 *
 * @param {Array<{asin: string, marketplace: string}>} jobs
 * @returns {Promise<Map<string, any>>}
 */
async function batchPaApiLookup(jobs) {
  const results = new Map();
  const jobsByMarketplace = new Map();

  // Group jobs by marketplace
  for (const job of jobs) {
    if (!job.asin || !job.marketplace) continue;
    const key = job.marketplace;
    if (!jobsByMarketplace.has(key)) {
      jobsByMarketplace.set(key, []);
    }
    jobsByMarketplace.get(key).push(job);
  }

  // Call PA API for each marketplace (batch up to 10 ASINs per call)
  for (const [marketplace, marketplaceJobs] of jobsByMarketplace) {
    const asins = marketplaceJobs.map((j) => j.asin);
    let cursor = 0;

    while (cursor < asins.length) {
      const batch = asins.slice(cursor, cursor + 10);
      cursor += 10;

      try {
        const paItems = await paApiGetItems(batch, marketplace);
        for (const item of paItems) {
          if (item && item.asin) {
            const resultKey = `${item.asin}:${marketplace}`;
            results.set(resultKey, item);
          }
        }
      } catch (err) {
        logger.warn(
          { marketplace, batchSize: batch.length, err: err.message },
          'PA API batch lookup failed — will fall back to scraping'
        );
      }
    }
  }

  return results;
}

async function processHydrationJob(job, paApiData = null) {
  // `mode` defaults to 'auto' for legacy jobs that pre-date the field.
  const mode = job.mode || 'auto';
  const db = getDatabase();

  // Skip if we know this (asin, marketplace) had a terminal failure recently
  // (404, confirmed captcha, active rate-limit). Avoids re-scraping known-bad
  // patterns. Non-forced jobs only — user-triggered rechecks bypass this cache.
  if (!job.force && shouldSkipFailedOutcome(job.asin, job.marketplace)) {
    recordHydration({
      marketplace: job.marketplace,
      ok: true,
      reason: 'failure-cached',
      latencyMs: 0,
    });
    logger.debug(
      { asin: job.asin, marketplace: job.marketplace },
      'Hydration skipped — cached terminal failure'
    );
    await db.collection('products').updateOne(
      { asin: job.asin, 'prices.marketplace': job.marketplace },
      { $set: { 'prices.$.lastChecked': new Date(), updatedAt: new Date() } }
    );
    return;
  }

  // Cheap pre-check: if the existing row is still fresh, skip the PDP fetch
  // entirely. Avoids burning Amazon round-trips on rows enqueued by search
  // throttle slip-through, dealDiscovery sweeps, etc.
  const existing = await db.collection('products').findOne(
    { asin: job.asin, 'prices.marketplace': job.marketplace },
    { projection: { 'prices.$': 1, tier: 1 } }
  );
  const existingRow = existing?.prices?.[0];
  const productTier = existing?.tier || 'COLD';
  if (shouldSkipAsFresh({ force: job.force, mode }, existingRow, productTier)) {
    recordHydration({
      marketplace: job.marketplace,
      ok: true,
      reason: 'fresh-skip',
      latencyMs: 0,
    });
    await db.collection('products').updateOne(
      { asin: job.asin, 'prices.marketplace': job.marketplace },
      { $set: { 'prices.$.lastChecked': new Date(), updatedAt: new Date() } }
    );
    logger.debug(
      { asin: job.asin, marketplace: job.marketplace },
      'Hydration skipped — row still fresh'
    );
    return;
  }

  // PA API pre-check: if we have PA API data and the product was not found,
  // skip scraping. PA API is more reliable than scraping for existence checks.
  const paApiKey = `${job.asin}:${job.marketplace}`;
  if (paApiData && paApiData.has(paApiKey)) {
    const paItem = paApiData.get(paApiKey);
    if (paItem && paItem.availabilityStatus === 'unavailable') {
      recordHydration({
        marketplace: job.marketplace,
        ok: true,
        reason: 'pa-api-unavailable',
        latencyMs: 0,
      });
      await db.collection('products').updateOne(
        { asin: job.asin, 'prices.marketplace': job.marketplace },
        {
          $set: {
            'prices.$.availabilityStatus': 'hard_unavailable',
            'prices.$.basePrice': paItem.basePrice,
            'prices.$.source': 'pa-api',
            'prices.$.lastChecked': new Date(),
            updatedAt: new Date(),
          },
        }
      );
      logger.debug(
        { asin: job.asin, marketplace: job.marketplace },
        'Hydration skipped — PA API found unavailable'
      );
      return;
    }
  }

  const startedAt = Date.now();
  let update;
  let pooledSession = null;
  try {
    // Disposable session pool — opt-in via USE_SESSION_POOL=true. Each
    // session is used for at most MAX_USES product fetches then discarded,
    // making our traffic resemble independent users rather than a long-
    // lived bot session.
    if (process.env.USE_SESSION_POOL === 'true') {
      const { claimSession } = await import('../services/sessionPool.js');
      pooledSession = await claimSession(job.marketplace);
    }
    // Pass previous price for differential scraping (skip full fetch if stable)
    update = await hydrate(job.asin, job.marketplace, {
      mode,
      previousPrice: existingRow?.basePrice ?? null,
      ...(pooledSession ? { session: pooledSession } : {}),
    });
    // INV-SANITY-001: gate every hydrated row before it reaches MongoDB.
    // Nulls delivery >45d, suspect shipping ratios, non-positive base prices.
    if (update) {
      update = sanitizePriceRow({ ...update, asin: job.asin, marketplace: job.marketplace }, logger);
    }
  } catch (err) {
    // If scraper is disabled, don't fail the job — just skip it.
    // User-triggered rechecks will still be enqueued but skipped.
    // This prevents rows from being marked verification-failed when
    // background scraping is intentionally disabled.
    if (err?.code === 'SCRAPER_DISABLED') {
      recordHydration({
        marketplace: job.marketplace,
        ok: true,
        reason: 'scraper-disabled',
        latencyMs: Date.now() - startedAt,
      });
      logger.info(
        { asin: job.asin, marketplace: job.marketplace },
        'Hydration skipped — scraper disabled'
      );
      return;
    }
    recordHydration({
      marketplace: job.marketplace,
      ok: false,
      reason: err?.message || 'throw',
      latencyMs: Date.now() - startedAt,
    });
    throw err;
  } finally {
    // Always return the disposable session to the pool (release decides
    // whether to recycle or discard based on uses/age).
    if (pooledSession) {
      try {
        const { releaseSession } = await import('../services/sessionPool.js');
        releaseSession(job.marketplace, pooledSession);
      } catch (e) {
        logger.warn({ err: e?.message || String(e) }, 'sessionPool release failed (non-fatal)');
      }
    }
  }
  if (!update) {
    // If the scrape failed but PA API already confirmed this product ships to
    // Malta, write a minimal available row so the product isn't invisible while
    // retries are pending. Keep needsHydration:true so it stays queued.
    const paApiKey = `${job.asin}:${job.marketplace}`;
    const paFallback = paApiData?.get(paApiKey);
    if (paFallback && paFallback.availabilityStatus !== 'unavailable') {
      await db.collection('products').updateOne(
        { asin: job.asin, 'prices.marketplace': job.marketplace },
        {
          $set: {
            'prices.$.availabilityStatus': 'available',
            'prices.$.basePrice': paFallback.basePrice ?? null,
            'prices.$.source': 'pa-api-only',
            'prices.$.verificationTier': 'pa-api-only',
            'prices.$.needsHydration': true,
            'prices.$.lastChecked': new Date(),
            updatedAt: new Date(),
          },
        }
      );
      logger.info(
        { asin: job.asin, marketplace: job.marketplace, basePrice: paFallback.basePrice },
        'Scrape returned no update; wrote PA API partial row so product remains visible'
      );
    }
    recordHydration({
      marketplace: job.marketplace,
      ok: false,
      reason: 'no-update',
      latencyMs: Date.now() - startedAt,
    });
    throw new Error('Hydration returned no update');
  }
  recordHydration({
    marketplace: job.marketplace,
    ok: true,
    latencyMs: Date.now() - startedAt,
  });

  // Tag the row with the canary-derived session confidence for this marketplace
  // so the UI can hedge claims hydrated during a known-degraded session window.
  update = {
    ...update,
    sessionConfidence: getSessionConfidence(job.marketplace, new Date().toISOString()),
  };

  // Cross-marketplace price consistency. A new basePrice that deviates by
  // > 40% from the median of other recent confirmed markets is kept (still
  // displayed) but flagged 'suspect' so the UI hedges instead of presenting
  // it as a clean confirmed total.
  if (typeof update.basePrice === 'number' && update.basePrice > 0) {
    try {
      const consistency = await checkPriceConsistency({
        asin: job.asin,
        marketplace: job.marketplace,
        newBasePrice: update.basePrice,
        db,
      });
      if (consistency) {
        // Check whether this is an extreme outlier (ratio > 5x the median) —
        // typical per-unit price artifacts. Use isCrossMarketplaceConsistent
        // which applies the 0.2x–5x ratio band. If flagged, null the price and
        // re-queue rather than presenting a misleading value as 'suspect'.
        const product = await db.collection('products').findOne({ asin: job.asin });
        const siblingPrices = (product?.prices ?? [])
          .filter((p) => p.marketplace !== job.marketplace && typeof p.basePrice === 'number' && p.basePrice > 0)
          .map((p) => p.basePrice);

        const isSingleMarketplace = consistency.singleMarketplace === true;

        // Single-marketplace historical check: >80% deviation → null + re-queue
        // (per-unit callout artifacts are usually 10–50x off), 50–80% → suspect.
        if (isSingleMarketplace) {
          const ratio = update.basePrice / consistency.previousPrice;
          if (ratio < 0.2 || ratio > 5.0) {
            logger.warn(
              { asin: job.asin, marketplace: job.marketplace, basePrice: update.basePrice, ...consistency },
              'Price consistency: single-marketplace extreme outlier vs own history — nulling price'
            );
            update = {
              ...update,
              basePrice: null,
              totalPrice: null,
              priceOutlier: true,
              basePriceVerificationStatus: 'historical_outlier',
              verificationTier: 'pending',
              needsHydration: true,
            };
          } else {
            logger.warn(
              { asin: job.asin, marketplace: job.marketplace, ...consistency },
              'Price consistency: single-marketplace moderate deviation vs own history — suspect'
            );
            update = {
              ...update,
              priceConsistencyWarning: {
                previousPrice: consistency.previousPrice,
                deviationPct: consistency.deviationPct,
              },
              verificationTier: 'suspect',
            };
          }
        } else if (siblingPrices.length >= 2 && !isCrossMarketplaceConsistent(update.basePrice, siblingPrices)) {
          logger.warn(
            { asin: job.asin, marketplace: job.marketplace, basePrice: update.basePrice, siblingPrices, ...consistency },
            'Price consistency: extreme outlier (>5x deviation) — nulling price, marking needsHydration'
          );
          update = {
            ...update,
            basePrice: null,
            totalPrice: null,
            priceOutlier: true,
            basePriceVerificationStatus: 'outlier',
            verificationTier: 'pending',
            needsHydration: true,
          };
        } else {
          logger.warn(
            { asin: job.asin, marketplace: job.marketplace, ...consistency },
            'Price consistency check flagged divergence'
          );
          update = {
            ...update,
            priceConsistencyWarning: {
              medianOtherMarkets: consistency.medianOtherMarkets,
              deviationPct: consistency.deviationPct,
            },
            verificationTier: 'suspect',
          };
        }
      }
    } catch (err) {
      logger.warn(
        { asin: job.asin, marketplace: job.marketplace, err: err?.message },
        'Price consistency check threw — continuing without consistency flag'
      );
    }
  }

  // Phase 2: a successful re-hydration whose new result passes every guard
  // must clear the Phase 1 reverification flag. The hydrator's
  // applyVerificationGuards only sets needsReverification when guards trip,
  // so absence-by-default already implies "clean" — we set it explicitly to
  // false here so the persisted row is unambiguous and so any partial-write
  // code path elsewhere can rely on the field always being present.
  if (passesAllVerificationGuards(update)) {
    update = { ...update, needsReverification: false };
  }

  // Try to update the existing row first. The positional $ replaces the full
  // subdoc, so any stale deliveryVerificationStatus / basePriceVerificationStatus
  // / priceConsistencyWarning on the old row is dropped automatically when the
  // new `update` does not carry them.
  //
  // Write title to the product document when the hydrator returned one.
  // Only overwrite when the product has no title yet — avoid clobbering a
  // confirmed title with a stale locale variant from another marketplace.
  // Also write canonicalTitle so FeaturedDeals tabs and inferCategory can work.
  const topLevelSet = { updatedAt: new Date() };
  if (update.title && typeof update.title === 'string') {
    topLevelSet.title = update.title;
    topLevelSet.canonicalTitle = update.title;
  }
  if (update.category && typeof update.category === 'string') {
    topLevelSet.category = update.category;
  }

  // Strip top-level and internal-only fields from the price sub-document.
  // _rawHtml is internal-use only (cloaked-response canary) and must never be persisted.
  const { title: _extractedTitle, category: _extractedCategory, _rawHtml: _html, ...priceRow } = update;

  // Suppress products that can't be air-freighted to Malta.
  // Batteries, lithium power banks, and other restricted items may appear
  // as "available" on Amazon listings but are blocked by air-freight rules.
  // Suppress at hydration time so they never surface in deals or categories.
  const hydratedTitle = update.title || '';
  if (hydratedTitle && BATTERY_PRODUCT_RE.test(hydratedTitle)) {
    topLevelSet.maltaSuppressed = true;
    topLevelSet.maltaSuppressedReason = 'standalone-battery';
  }

  const result = await db.collection('products').updateOne(
    { asin: job.asin, 'prices.marketplace': priceRow.marketplace },
    { $set: { 'prices.$': priceRow, ...topLevelSet } }
  );

  // If the marketplace row didn't exist, push it
  if (result.matchedCount === 0) {
    await db.collection('products').updateOne(
      { asin: job.asin },
      { $push: { prices: priceRow }, $set: topLevelSet }
    );
  }

  // Re-activation: if this product was suspended by the catalog drift sweep
  // but a hydration just returned available, lift the suspension so it
  // rejoins the normal refresh queue on the next cycle.
  if (update.availabilityStatus === 'available') {
    const productMeta = await db
      .collection('products')
      .findOne({ asin: job.asin }, { projection: { catalogStatus: 1 } });
    if (productMeta && productMeta.catalogStatus === 'SUSPENDED') {
      await db.collection('products').updateOne(
        { asin: job.asin },
        {
          $set: { catalogStatus: 'ACTIVE', updatedAt: new Date() },
          $unset: { suspendedAt: '', suspendedReason: '' },
        }
      );
      logger.info(
        { asin: job.asin, marketplace: job.marketplace },
        'CatalogDrift: product re-activated — hydration returned available'
      );
    }
  }

  // Append to price_history for rolling-window Z-score deal detection.
  // Fire-and-forget — a history write failure must never block the hydration
  // job from completing. The products.prices[] row is already persisted above.
  appendPriceSnapshot(db, job.asin, update.marketplace, update).catch((err) => {
    logger.warn(
      { asin: job.asin, marketplace: job.marketplace, err: err?.message },
      'appendPriceSnapshot failed (non-fatal)'
    );
  });

  logger.info(
    { asin: job.asin, marketplace: job.marketplace, status: update.availabilityStatus },
    'Hydrated product'
  );
}

/**
 * When a hydration job exhausts its retries we MUST write something back
 * to the product row, otherwise the placeholder created at search time
 * stays at `needsHydration: true` forever. The UI then renders
 * "Delivery unconfirmed" indefinitely on rows where Amazon would have
 * delivered just fine — we simply couldn't reach the page (captcha,
 * circuit breaker, network blip).
 *
 * Writing `needsHydration: false` flips the UI to "Shipping not stated",
 * which is the honest signal: we tried, we couldn't read it, here's
 * the link — go look. Never leaves the user trapped in a perpetual
 * "we're still checking" state for data we've stopped checking.
 */
export async function markRowVerificationFailed(asin, marketplace, { db } = {}) {
  const target = db || getDatabase();
  await target.collection('products').updateOne(
    { asin, 'prices.marketplace': marketplace },
    {
      $set: {
        'prices.$.needsHydration': false,
        'prices.$.lastChecked': new Date(),
        'prices.$.source': 'verification-failed',
      },
      $currentDate: { updatedAt: true },
    }
  );
}

async function runOne(job, paApiData = null) {
  try {
    if (job.type === 'hydrate' || job.type === 'offer' || job.type === 'quote') {
      await processHydrationJob(job, paApiData);
    } else {
      throw new Error(`Unknown job type: ${job.type}`);
    }
    await complete(job._id);
    return true;
  } catch (error) {
    logger.error({ job, error: error.message }, 'Refresh job failed');
    if (job.type === 'hydrate' || job.type === 'offer' || job.type === 'quote') {
      const reason = classifyErrorReason(error, job);
      const willRetry = await retry(job, error, reason);
      logger.warn(
        { asin: job.asin, marketplace: job.marketplace, attempts: (job.attempts || 0) + 1, reason, willRetry },
        'Hydration job scheduled after failure'
      );
      // Terminal failure path — write back so the UI exits the pending
      // state. Best-effort; a failure here logs but doesn't crash the
      // worker.
      if (!willRetry && job.asin && job.marketplace) {
        try {
          await markRowVerificationFailed(job.asin, job.marketplace);
          logger.info(
            { asin: job.asin, marketplace: job.marketplace },
            'Marked row verification-failed after retry exhaustion'
          );
        } catch (writeErr) {
          logger.warn(
            { asin: job.asin, marketplace: job.marketplace, err: writeErr.message },
            'verification-failed writeback failed'
          );
        }
      }
    } else {
      await complete(job._id, error);
    }
    return true;
  }
}

async function reclaimOnce() {
  if (!reclaimPromise) {
    reclaimPromise = reclaimStuck().finally(() => {
      reclaimPromise = null;
    });
  }
  await reclaimPromise;
}

export async function tick() {
  await reclaimOnce();
  const job = await claimNext();
  if (!job) return false;
  return runOne(job);
}

/**
 * Convert a batch of jobs (with pre-fetched PA API data) into a flat task list
 * for `runWithPerKeyCap`. Exported for unit testing.
 *
 * Every hydration remains an individual task keyed by marketplace. Grouping
 * multiple marketplaces for one ASIN inside a single task would bypass the
 * per-marketplace cap because only the first marketplace owns the outer key.
 */
export function buildTasks(jobs, paApiData) {
  return jobs.map((job) => ({
    key: job.marketplace || '_other',
    run: () => runOne(job, paApiData),
  }));
}

export async function drain(maxBatch = 10, { capByMarketplace = null } = {}) {
  await reclaimOnce();
  const jobs = await claimNextBatch(maxBatch);

  if (jobs.length === 0) {
    return 0;
  }

  // Batch PA API lookups before scraping to reduce round-trips (0.5–1s per product).
  // Groups ASINs by marketplace and calls PA API for up to 10 per batch.
  const paApiData = await batchPaApiLookup(jobs);

  const tasks = buildTasks(jobs, paApiData);
  await runWithPerKeyCap(tasks, MAX_CONCURRENT_PER_MARKETPLACE, capByMarketplace);
  logger.info({ processed: jobs.length }, 'Refresh worker drained jobs');
  recordDrain(jobs.length);
  return jobs.length;
}

export function stopRefreshWorker() {
  shuttingDown = true;
}

export async function runForever({ idleMs = 250, batchSize = Number(process.env.REFRESH_BATCH_SIZE) || 16 } = {}) {
  shuttingDown = false;
  setRefreshWorkerRunning(true);
  logger.info({ idleMs, batchSize }, 'Refresh worker loop started');

  await assertMaltaEgress();
  if (process.env.ALLOW_NON_MALTA_EGRESS !== 'true') {
    try {
      const ctx = getPageContextStats();
      if (ctx.confirmed === 0) {
        logger.warn(
          { confirmed: ctx.confirmed, total: ctx.total, degradedSessionRate: ctx.degradedSessionRate },
          'WARN: Malta egress unconfirmed — all hydrated prices are unverified context'
        );
      }
    } catch (_) {}
  }

  // Startup egress sanity: warn when no Malta context has ever been confirmed
  // and the override flag is not set. pageContext.confirmed starts at 0 after
  // each process restart so this fires on every fresh boot — that is intentional.
  // It surfaces in /api/health/workers egressStatus.alert for ops visibility.
  if (process.env.ALLOW_NON_MALTA_EGRESS !== 'true') {
    const ctx = getPageContextStats();
    if (ctx.confirmed === 0) {
      logger.warn(
        { confirmed: ctx.confirmed, total: ctx.total, degradedSessionRate: ctx.degradedSessionRate },
        'WARN: Malta egress unconfirmed — all hydrated prices are unverified context'
      );
    }
  }

  // Pre-warm all Amazon Malta sessions on startup so requests hit cache immediately
  try {
    await startSessionWarmerCron(20 * 60_000); // Warm every 20 minutes
  } catch (err) {
    logger.warn({ err: err?.message || String(err) }, 'Session warmer startup failed — will bootstrap on-demand');
  }

  let consecutiveErrors = 0;
  let lastLoggedMult = null;
  let learnedHints = new Map();
  let nextHintRefreshAt = 0;
  let lastCapSignature = null;
  while (!shuttingDown) {
    try {
      // Time-aware throughput: when USE_THROUGHPUT_SCHEDULE=true, scale the
      // batch size by hour of day. Valley hours get 2× normal throughput,
      // peak hours get 0.3×. Clamped to [BATCH_FLOOR, BATCH_CEILING]. When
      // the flag is off, use the fixed batchSize the worker was started with.
      let effectiveBatch = batchSize;
      if (process.env.USE_THROUGHPUT_SCHEDULE === 'true') {
        const { scaleBatch, getGlobalMultiplier } = await import('../services/throughputSchedule.js');
        const hour = new Date().getUTCHours();
        effectiveBatch = scaleBatch(batchSize, hour);
        const mult = getGlobalMultiplier(hour);
        if (mult !== lastLoggedMult) {
          logger.info({ hour, multiplier: mult, batchSize: effectiveBatch, baseBatch: batchSize }, 'Throughput schedule tick');
          lastLoggedMult = mult;
        }
      }

      let capByMarketplace = null;
      if (process.env.USE_LEARNED_SCHEDULE === 'true') {
        if (Date.now() >= nextHintRefreshAt) {
          learnedHints = await readScheduleHints(getDatabase());
          nextHintRefreshAt = Date.now() + LEARNED_HINT_REFRESH_MS;
        }
        capByMarketplace = buildMarketplaceConcurrencyCaps(learnedHints);
        const signature = JSON.stringify(Object.fromEntries(capByMarketplace));
        if (signature !== lastCapSignature) {
          logger.info(
            { caps: Object.fromEntries(capByMarketplace) },
            'Learned marketplace concurrency caps updated'
          );
          lastCapSignature = signature;
        }
      }

      const processed = await drain(effectiveBatch, { capByMarketplace });
      consecutiveErrors = 0;
      if (processed === 0) {
        await sleep(idleMs);
      }
    } catch (err) {
      consecutiveErrors += 1;
      recordRefreshWorkerError();
      const backoff = Math.min(idleMs * 2 ** consecutiveErrors, 60_000);
      logger.error(
        { err: err?.message || String(err), consecutiveErrors, backoff },
        'Refresh worker tick threw'
      );
      await sleep(backoff);
    }
  }

  setRefreshWorkerRunning(false);
  logger.info('Refresh worker loop stopped');
}
