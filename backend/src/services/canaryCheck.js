/**
 * Canary ASIN health check.
 *
 * One known-stable ASIN per marketplace is scraped every 6 hours through
 * the normal hydrator path. Asserts both basePrice and Malta shipping are
 * confirmed — a session without Malta context returns a non-null basePrice
 * but shippingPrice=null or verificationTier='inferred', making basePrice
 * alone a blind check for the dominant production failure mode.
 *
 * Each marketplace has a primary and a fallback ASIN. The fallback is tried
 * only when the primary returns null on a non-blocked marketplace — this
 * prevents a delisted primary from generating permanent alert noise that
 * desensitizes ops to real DOM failures. An alert only fires after both
 * ASINs fail.
 *
 * Override via env vars if an ASIN goes permanently out of stock:
 *   CANARY_ASIN_DE / CANARY_ASIN_DE_FALLBACK
 *   CANARY_ASIN_ES / CANARY_ASIN_ES_FALLBACK
 *   CANARY_ASIN_FR / CANARY_ASIN_FR_FALLBACK
 *   CANARY_ASIN_IT / CANARY_ASIN_IT_FALLBACK
 *
 * This module only reads; it does not write to the products collection.
 * The hydrator may update the shipping cache as a side-effect, which is
 * harmless and actually beneficial.
 */

import { hydrate, detectCloakedResponse } from './productHydrator.js';
import { isMarketplaceBlocked } from './amazonSession.js';
import { sendAlertEmail } from './alerts.js';
import { recordCanaryPass, recordCanaryFail } from './sessionQuality.js';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

// Canary defaults use two distinct commodity ASINs, alternated across markets,
// so that a single global delisting fires at most 2 alerts (not 4).
//
// DE + FR default to B00LH3DMUO (Duracell AA batteries).
// ES + IT default to B00000J1ER (Duracell AAA batteries).
//
// In production, override all four via env vars with independently-chosen
// per-market ASINs to guarantee full monitoring isolation:
//   CANARY_ASIN_DE / CANARY_ASIN_DE_FALLBACK
//   CANARY_ASIN_ES / CANARY_ASIN_ES_FALLBACK
//   CANARY_ASIN_FR / CANARY_ASIN_FR_FALLBACK
//   CANARY_ASIN_IT / CANARY_ASIN_IT_FALLBACK
// expectedPriceRange catches the failure mode where basePrice is non-null but
// the parser returned the wrong DOM element (installment widget, accessory
// cross-sell, etc). Default range €5..€30 fits both Duracell AA and AAA
// commodity-battery canaries. Override per-market via env if you change ASIN.
export const CANARY_ASINS = {
  DE: { primary: process.env.CANARY_ASIN_DE || 'B00LH3DMUO', fallback: process.env.CANARY_ASIN_DE_FALLBACK || 'B00000J1ER', expectedPriceRange: { min: 5, max: 30 } },
  ES: { primary: process.env.CANARY_ASIN_ES || 'B00000J1ER', fallback: process.env.CANARY_ASIN_ES_FALLBACK || 'B00LH3DMUO', expectedPriceRange: { min: 5, max: 30 } },
  FR: { primary: process.env.CANARY_ASIN_FR || 'B00LH3DMUO', fallback: process.env.CANARY_ASIN_FR_FALLBACK || 'B00000J1ER', expectedPriceRange: { min: 5, max: 30 } },
  IT: { primary: process.env.CANARY_ASIN_IT || 'B00000J1ER', fallback: process.env.CANARY_ASIN_IT_FALLBACK || 'B00LH3DMUO', expectedPriceRange: { min: 5, max: 30 } },
};

// Validate at startup: if all four primary ASINs are still identical it means
// per-market env vars have not been set. Escalate to error in production because
// a single delisting would then kill all four canaries simultaneously — masking
// real parser failures as noise, or vice versa.
const _primaryAsins = Object.values(CANARY_ASINS).map((v) => v.primary);
if (new Set(_primaryAsins).size === 1) {
  const method = process.env.NODE_ENV === 'production' ? 'error' : 'warn';
  logger[method](
    { asin: _primaryAsins[0] },
    'All four canary markets share the same primary ASIN — set CANARY_ASIN_DE/_ES/_FR/_IT for independent per-market monitoring'
  );
}

/**
 * Pure predicate — true when `basePrice` is plausible for the canary's known
 * commodity range. Exported only for tests.
 *
 * Returns true when no range is configured (back-compat).
 * Returns false on null/undefined/non-finite numbers.
 */
export function isPriceInRange(basePrice, range) {
  if (!range) return true;
  if (typeof basePrice !== 'number' || !Number.isFinite(basePrice)) return false;
  return basePrice >= range.min && basePrice <= range.max;
}

async function _writeCronRun(marketplace, asin, basePrice, status = 'success') {
  if (process.env.SKIP_DB === 'true') return;
  try {
    await getDatabase().collection('cron_runs').insertOne({
      name: `canary-check-${marketplace}`,
      status,
      finishedAt: new Date(),
      asin,
      basePrice: basePrice ?? null,
    });
  } catch (e) {
    logger.error({ err: e.message, marketplace }, 'Canary: cron_runs write failed (non-fatal)');
  }
}

/**
 * Attempt to hydrate one ASIN for a marketplace. Returns null on fetch error
 * (logs a warn) so the caller can try the fallback ASIN.
 */
async function _tryHydrate(asin, marketplace) {
  try {
    return await hydrate(asin, marketplace, { skipCache: true });
  } catch (err) {
    logger.warn({ marketplace, asin, err: err.message }, 'Canary: hydrate threw — will try fallback if available');
    return null;
  }
}

/**
 * Run a canary check for one marketplace.
 *
 * Tries the primary ASIN first. If it returns null (hydrate error or bot
 * challenge) on a non-blocked marketplace, tries the fallback ASIN before
 * deciding whether to alert. This prevents a delisted primary from generating
 * permanent false-positive noise.
 *
 * Skips silently when the circuit breaker is open — a blocked marketplace
 * already signals degraded state; alerting on top adds noise.
 *
 * Always writes a cron_runs row (success, delivery_fail, or failed) so
 * cronHealthCheck can distinguish "canary ran and failed" from "canary never ran".
 */
export async function runCanaryCheck(marketplace) {
  const asins = CANARY_ASINS[marketplace];
  if (!asins) {
    logger.warn({ marketplace }, 'Canary: no ASIN configured for marketplace');
    return;
  }
  const asin = asins.primary;

  if (isMarketplaceBlocked(marketplace)) {
    logger.info({ marketplace, asin }, 'Canary: skipped — circuit breaker open');
    return;
  }

  let result;
  let effectiveAsin = asin;

  result = await _tryHydrate(asin, marketplace);

  // Primary returned null on a non-blocked marketplace — could be a delisted
  // ASIN rather than a scraper failure. Try the fallback before alerting.
  // Cloaking detection: check if the raw HTML returned by hydrate() looks like
  // a WAF interstitial or CAPTCHA that slipped past the pre-parse size check.
  if (result?._rawHtml) {
    const cloakCheck = detectCloakedResponse(result._rawHtml);
    if (cloakCheck.isCloaked) {
      logger.warn(
        { marketplace, asin, reason: cloakCheck.reason },
        `Canary: cloaked response detected (${cloakCheck.reason}) — treating as hydrate failure`
      );
      result = null;
    }
  }

  if (!result || result.basePrice === null || result.basePrice === undefined) {
    if (isMarketplaceBlocked(marketplace)) {
      logger.info({ marketplace, asin }, 'Canary: null result — breaker opened mid-check, skipping alert');
      return;
    }
    const fallbackAsin = asins.fallback;
    if (fallbackAsin && fallbackAsin !== asin) {
      logger.info({ marketplace, asin, fallbackAsin }, 'Canary: primary returned null — trying fallback ASIN');
      const fallbackResult = await _tryHydrate(fallbackAsin, marketplace);
      if (fallbackResult && fallbackResult.basePrice !== null && fallbackResult.basePrice !== undefined) {
        // Fallback succeeded — primary is likely delisted, not a scraper failure.
        // Log a warn (not an alert) so ops know to update CANARY_ASIN_XX.
        logger.warn(
          { marketplace, asin, fallbackAsin },
          `Canary: primary ASIN unavailable, fallback OK — update CANARY_ASIN_${marketplace} to ${fallbackAsin}`,
        );
        result = fallbackResult;
        effectiveAsin = fallbackAsin;
      }
    }
  }

  if (!result || result.basePrice === null || result.basePrice === undefined) {
    if (isMarketplaceBlocked(marketplace)) {
      logger.info({ marketplace, asin }, 'Canary: null result — breaker opened mid-check, skipping alert');
      return;
    }
    const reason = result === null ? 'hydrate returned null (both primary and fallback)' : 'basePrice is null';
    logger.warn(
      { marketplace, asin, fallback: asins.fallback, result },
      `ALERT: canary-fail marketplace=${marketplace} asin=${asin} reason=${reason}`,
    );
    await _sendCanaryAlert(marketplace, asin, reason);
    recordCanaryFail(marketplace);
    await _writeCronRun(marketplace, asin, null, 'failed');
    return;
  }

  // Assert Malta shipping was also confirmed — basePrice alone is blind to the
  // most common production failure (session without Malta context).
  const shippingMissing = result.shippingPrice === null;
  const contextUnconfirmed =
    result.verificationTier === 'inferred' ||
    result.verificationTier === 'unverified_context';

  if (shippingMissing || contextUnconfirmed) {
    const reason = shippingMissing
      ? 'shippingPrice is null — Malta context likely broken'
      : `verificationTier=${result.verificationTier} — Malta session not confirmed`;
    logger.warn(
      { marketplace, asin: effectiveAsin, basePrice: result.basePrice, verificationTier: result.verificationTier },
      `ALERT: canary-delivery-fail marketplace=${marketplace} asin=${effectiveAsin} reason=${reason}`,
    );
    await _sendCanaryAlert(marketplace, effectiveAsin, reason);
    recordCanaryFail(marketplace);
    await _writeCronRun(marketplace, effectiveAsin, result.basePrice, 'delivery_fail');
    return;
  }

  // Price-anchored canary: basePrice is non-null but is it plausible? Parser
  // can return the wrong DOM element (installment widget, accessory listing)
  // and still produce a number. Compare against the configured commodity range.
  const range = asins.expectedPriceRange;
  if (range && !isPriceInRange(result.basePrice, range)) {
    const reason = `basePrice ${result.basePrice} outside expected range [${range.min}, ${range.max}] — parser may be returning wrong element`;
    logger.warn(
      { marketplace, asin: effectiveAsin, basePrice: result.basePrice, range },
      `ALERT: canary-price-range-fail marketplace=${marketplace} asin=${effectiveAsin} reason=${reason}`,
    );
    await _sendCanaryAlert(marketplace, effectiveAsin, reason);
    recordCanaryFail(marketplace);
    await _writeCronRun(marketplace, effectiveAsin, result.basePrice, 'price_range_fail');
    return;
  }

  logger.info(
    { marketplace, asin: effectiveAsin, basePrice: result.basePrice, shippingPrice: result.shippingPrice, verificationTier: result.verificationTier },
    `Canary: OK marketplace=${marketplace}`,
  );

  recordCanaryPass(marketplace);
  await _writeCronRun(marketplace, effectiveAsin, result.basePrice, 'success');
}

async function _sendCanaryAlert(marketplace, asin, reason) {
  if (process.env.ALERT_EMAIL_ENABLED !== 'true') return;
  const to = process.env.ALERT_OPS_EMAIL;
  if (!to) return;
  sendAlertEmail({
    to,
    subject: `[MPC] Canary FAIL: Amazon ${marketplace} scraper may be broken`,
    body: `Marketplace: ${marketplace}\nASIN: ${asin}\nReason: ${reason}\n\nThe canary check failed on a non-blocked marketplace. This typically means Amazon changed the product page DOM, the Malta session context was not confirmed, or the price parser is failing silently. The circuit breaker will NOT catch DOM changes because the page returns HTTP 200.\n\nCheck the parser in productHydrator.js and canaryCheck.js. Consider updating CANARY_ASIN_${marketplace} if the ASIN has been delisted.`,
  }).catch((err) => {
    logger.warn({ err: err.message }, 'Canary: alert email send failed (non-fatal)');
  });
}
