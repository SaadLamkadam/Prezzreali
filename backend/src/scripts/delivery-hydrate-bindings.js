/**
 * delivery:hydrate:once — live hydrator binding (Phase 7b).
 *
 * This file is the ONLY surface that is allowed to invoke the real Amazon
 * scraper from the delivery:hydrate:once CLI. It calls the existing
 * `productHydrator.hydrate` boundary for exactly one (asin, marketplace),
 * and adapts the legacy result shape into the OfferSnapshot contract used
 * by `offerSnapshotStore.writeOfferSnapshotAttempt`.
 *
 * Hard contract:
 *   - one ASIN × one marketplace per call (no loop)
 *   - input pre-validated: ASIN regex + marketplace whitelist
 *   - confidence mapping is the SOLE enforcer of INV-HYDRATION-002:
 *     PARSER_FAILED ≠ SHIPPING_NOT_STATED ≠ CAPTCHA_OR_BLOCKED ≠
 *     DELIVERY_NOT_AVAILABLE_TO_MALTA. The mapping MUST NOT collapse
 *     these into a single "not stated" bucket.
 *   - tests inject a mock `hydrator` to avoid the real network.
 *   - public routes MUST NOT import this file (audited by phase 7 test).
 */

import crypto from 'node:crypto';

const ASIN_REGEX = /^[A-Z0-9]{10}$/;

const SUPPORTED_MARKETPLACE_CODES = ['DE', 'IT', 'FR', 'ES'];
const MARKETPLACE_DOMAIN_BY_CODE = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};
const SUPPORTED_DOMAINS = new Set(Object.values(MARKETPLACE_DOMAIN_BY_CODE));

const CONFIRMED_TIERS = new Set(['confirmed', 'cart-simulated']);
const INFERRED_TIERS = new Set([
  'inferred',
  'marketplace-inferred',
  'weight-tariff-estimated',
  'crowdsourced-click',
]);
const DELIVERY_UNAVAILABLE_STATUSES = new Set([
  'no_malta_shipping',
  'hard_unavailable',
  'not_sold_here',
]);

/**
 * Map productHydrator's legacy result into an OfferSnapshot-shaped row.
 *
 * Pure: takes the hydrator's RAW return value (which may be null) plus the
 * (asin, marketplaceDomain) of the call, returns the snapshot. No I/O, no
 * network, no DB. This is the only place where confidence semantics are
 * decided, so it is independently testable with realistic shapes.
 *
 * @param {Object|null} hydratorResult — the value returned by productHydrator.hydrate
 * @param {{ asin: string, marketplaceDomain: string, marketplaceCode: string }} ctx
 * @returns {Object} OfferSnapshot row ready for writeOfferSnapshotAttempt
 */
export function mapHydratorResultToSnapshot(hydratorResult, ctx) {
  const checkedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const scrapeAttemptId = `live-${ctx.asin}-${ctx.marketplaceCode}-${Date.now()}-${crypto
    .randomBytes(4)
    .toString('hex')}`;

  // Network error / captcha / soft-block / no-title interstitial — productHydrator
  // returns `null`. NEVER collapse this to SHIPPING_NOT_STATED.
  if (!hydratorResult) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: null,
      shippingPrice: null,
      totalDeliveredPrice: null,
      currency: null,
      availability: 'UNKNOWN',
      deliveryStatus: 'FAILED',
      confidence: 'CAPTCHA_OR_BLOCKED',
      sourceMethod: 'HTML_SCRAPE',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: 'HYDRATOR_RETURNED_NULL',
      scrapeAttemptId,
      rawSummary: { hydratorResult: null },
    };
  }

  const {
    basePrice = null,
    shippingPrice = null,
    totalPrice = null,
    currency = null,
    availabilityStatus = null,
    verificationTier = null,
    deliveryEstimate = null,
    source = null,
  } = hydratorResult;

  // Delivery refused for Malta — distinct from "shipping not stated".
  if (DELIVERY_UNAVAILABLE_STATUSES.has(availabilityStatus)) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: null,
      shippingPrice: null,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'UNKNOWN',
      deliveryStatus: 'UNAVAILABLE',
      confidence: 'DELIVERY_NOT_AVAILABLE_TO_MALTA',
      sourceMethod: 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: `availability=${availabilityStatus}`,
      scrapeAttemptId,
      rawSummary: { availabilityStatus, source },
    };
  }

  const confirmedTier = CONFIRMED_TIERS.has(verificationTier);

  // Confirmed shipping observed at checkout/cart/PDP with Malta context.
  if (confirmedTier && typeof shippingPrice === 'number' && shippingPrice === 0) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: typeof basePrice === 'number' ? basePrice : null,
      shippingPrice: 0,
      totalDeliveredPrice: typeof basePrice === 'number' ? basePrice : null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'CONFIRMED',
      confidence: 'CONFIRMED_FREE_SHIPPING',
      sourceMethod:
        verificationTier === 'cart-simulated' ? 'CART_ESTIMATE' : 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: null,
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  if (confirmedTier && typeof totalPrice === 'number') {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: typeof basePrice === 'number' ? basePrice : null,
      shippingPrice: typeof shippingPrice === 'number' ? shippingPrice : null,
      totalDeliveredPrice: totalPrice,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'CONFIRMED',
      confidence: 'CONFIRMED_TOTAL',
      sourceMethod:
        verificationTier === 'cart-simulated' ? 'CART_ESTIMATE' : 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: null,
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  if (confirmedTier && typeof shippingPrice === 'number') {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: typeof basePrice === 'number' ? basePrice : null,
      shippingPrice,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'CONFIRMED',
      confidence: 'SHIPPING_PRICE_STATED',
      sourceMethod:
        verificationTier === 'cart-simulated' ? 'CART_ESTIMATE' : 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: null,
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  // Inferred / fallback tier — Malta context could not be verified or shipping
  // was synthesized from a non-authoritative source. NEVER call this confirmed.
  if (INFERRED_TIERS.has(verificationTier)) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: typeof basePrice === 'number' ? basePrice : null,
      shippingPrice: typeof shippingPrice === 'number' ? shippingPrice : null,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'NOT_CONFIRMED',
      confidence: 'DELIVERY_NOT_CONFIRMED',
      sourceMethod: 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: `verificationTier=${verificationTier}`,
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  // Buy-box rendered, delivery date present, but no shipping line ever resolved
  // (PDP, AOD, AJAX, device-fragment all empty). The page genuinely did not
  // state shipping upfront — checkout-only.
  if (verificationTier === 'checkout-only') {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: typeof basePrice === 'number' ? basePrice : null,
      shippingPrice: null,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'NOT_STATED',
      confidence: 'SHIPPING_NOT_STATED',
      sourceMethod: 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: 'CHECKOUT_ONLY',
      scrapeAttemptId,
      rawSummary: { verificationTier, source, deliveryEstimate: !!deliveryEstimate },
    };
  }

  // Buy-box rendered with a basePrice, page text suggests a delivery block but
  // no tier was assigned and shipping is null — most likely a parser miss
  // (locale pattern, selector drift). Distinct from "page genuinely silent".
  if (typeof basePrice === 'number' && shippingPrice === null && !verificationTier) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: basePrice,
      shippingPrice: null,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'FAILED',
      confidence: 'PARSER_FAILED',
      sourceMethod: 'HTML_SCRAPE',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: 'LOCALE_PATTERN_MISS_OR_SELECTOR_DRIFT',
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  // Buy-box rendered, no shipping evidence anywhere on the page.
  if (typeof basePrice === 'number' && shippingPrice === null) {
    return {
      asin: ctx.asin,
      marketplace: ctx.marketplaceDomain,
      productTitle: null,
      imageUrl: null,
      productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
      itemPrice: basePrice,
      shippingPrice: null,
      totalDeliveredPrice: null,
      currency: currency || 'EUR',
      availability: 'AVAILABLE',
      deliveryStatus: 'NOT_STATED',
      confidence: 'SHIPPING_NOT_STATED',
      sourceMethod: 'PRODUCT_PAGE_TEXT',
      checkedAt,
      expiresAt,
      evidenceText: null,
      failureReason: 'NO_SHIPPING_LINE',
      scrapeAttemptId,
      rawSummary: { verificationTier, source },
    };
  }

  // Last resort — shape we don't recognize; record honestly.
  return {
    asin: ctx.asin,
    marketplace: ctx.marketplaceDomain,
    productTitle: null,
    imageUrl: null,
    productUrl: `https://${ctx.marketplaceDomain}/dp/${ctx.asin}`,
    itemPrice: typeof basePrice === 'number' ? basePrice : null,
    shippingPrice: typeof shippingPrice === 'number' ? shippingPrice : null,
    totalDeliveredPrice: null,
    currency: currency || 'EUR',
    availability: 'UNKNOWN',
    deliveryStatus: 'FAILED',
    confidence: 'UNKNOWN',
    sourceMethod: 'UNKNOWN',
    checkedAt,
    expiresAt,
    evidenceText: null,
    failureReason: 'UNRECOGNIZED_HYDRATOR_SHAPE',
    scrapeAttemptId,
    rawSummary: { verificationTier, source, availabilityStatus },
  };
}

/**
 * Resolve the marketplace code (DE/IT/FR/ES) from either the code or the
 * domain (`amazon.de` etc). Returns `null` when unresolvable.
 */
function resolveMarketplaceCode(input) {
  if (!input || typeof input !== 'string') return null;
  const upper = input.toUpperCase();
  if (SUPPORTED_MARKETPLACE_CODES.includes(upper)) return upper;
  for (const [code, domain] of Object.entries(MARKETPLACE_DOMAIN_BY_CODE)) {
    if (input === domain) return code;
  }
  return null;
}

/**
 * Live hydration boundary. Exactly one ASIN × one marketplace.
 *
 * Fail-closed BEFORE any network call when:
 *   - asin format invalid (regex)
 *   - marketplace unsupported (not DE/IT/FR/ES nor amazon.{tld})
 *   - destinationCountry is missing
 *
 * The underlying hydrator is injectable via `deps.hydrator` so tests can
 * exercise mapping without touching the real Amazon scraper. The default
 * binding lazy-imports `productHydrator.hydrate`.
 *
 * @param {Object} input
 * @param {string} input.asin
 * @param {string} input.marketplace        — DE | IT | FR | ES (or amazon.{tld})
 * @param {string} input.marketplaceDomain  — accepted as alias for marketplace
 * @param {string} input.destinationCountry — must be 'MT'
 * @param {string} [input.operatorRunId]
 * @param {boolean} [input.dryRun=false]
 * @param {Object} [deps]
 * @param {Function} [deps.hydrator]        — async (asin, mpCode, opts) => result
 * @returns {Promise<Object>} OfferSnapshot row
 */
export async function hydrateSingleOffer(input = {}, deps = {}) {
  const asin = input.asin;
  const marketplaceInput = input.marketplace || input.marketplaceDomain;
  const destinationCountry = input.destinationCountry;

  if (!asin || typeof asin !== 'string' || !ASIN_REGEX.test(asin)) {
    const err = new Error(`hydrateSingleOffer: invalid ASIN: ${asin}`);
    err.code = 'INVALID_ASIN';
    throw err;
  }
  const marketplaceCode = resolveMarketplaceCode(marketplaceInput);
  if (!marketplaceCode) {
    const err = new Error(
      `hydrateSingleOffer: unsupported marketplace: ${marketplaceInput}`,
    );
    err.code = 'UNSUPPORTED_MARKETPLACE';
    throw err;
  }
  if (!destinationCountry || destinationCountry !== 'MT') {
    const err = new Error(
      `hydrateSingleOffer: destinationCountry must be 'MT', got: ${destinationCountry}`,
    );
    err.code = 'INVALID_DESTINATION';
    throw err;
  }
  if (input.dryRun) {
    const err = new Error('hydrateSingleOffer: dryRun=true is not supported here');
    err.code = 'DRY_RUN_NOT_SUPPORTED';
    throw err;
  }

  const marketplaceDomain = MARKETPLACE_DOMAIN_BY_CODE[marketplaceCode];
  // Sanity: the domain must be one we own — otherwise we'd be hitting an
  // unintended host. This guard stays even though resolveMarketplaceCode
  // already constrained it.
  if (!SUPPORTED_DOMAINS.has(marketplaceDomain)) {
    const err = new Error(`hydrateSingleOffer: refusing unknown domain ${marketplaceDomain}`);
    err.code = 'UNSUPPORTED_MARKETPLACE';
    throw err;
  }

  // Resolve hydrator boundary — injectable for tests.
  let hydrator = deps.hydrator;
  if (typeof hydrator !== 'function') {
    const mod = await import('../services/productHydrator.js');
    hydrator = mod.hydrate;
  }

  // productHydrator.hydrate(asin, marketplaceCode, options).
  // Force `mode: 'auto'` and `skipCache: true` — operator runs are explicit
  // checks, not cache replays.
  const hydratorResult = await hydrator(asin, marketplaceCode, {
    mode: 'auto',
    skipCache: true,
  });

  return mapHydratorResultToSnapshot(hydratorResult, {
    asin,
    marketplaceCode,
    marketplaceDomain,
  });
}
