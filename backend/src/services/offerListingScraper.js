/**
 * Offer-listing scraper.
 *
 * The PDP buy-box (`/dp/{asin}`) only surfaces ONE offer — usually the
 * featured FBA new offer. When that offer can't ship to Malta, or there's
 * no featured offer at all ("No featured offers available"), there's
 * frequently a third-party seller in the offer-listing panel that DOES
 * ship to Malta. The PDP-only hydrator misses those entirely.
 *
 * This scraper hits Amazon's standalone offer-listing page
 *     `https://{host}/gp/offer-listing/{asin}`
 * and extracts every offer card. Modern Amazon renders these as
 *     #aod-offer-list .aod-offer-soldBy .aod-offer-shipsFrom .aod-offer-price
 * with a "cannot be shipped to your selected delivery location" badge for
 * blocked offers (under the Malta-context session).
 *
 * Returned shape per offer:
 *   { basePrice, shippingPrice, currency, condition, merchant,
 *     dispatchedFrom, soldBy, deliveryEstimate, deliversToMalta }
 *
 * Pick-the-best logic lives in `selectBestMaltaOffer` (pure, exported,
 * unit-tested).
 */

import * as cheerio from 'cheerio';
import {
  getMaltaClient,
  resetSession,
  isMarketplaceBlocked,
  recordMarketplaceFailure,
  recordMarketplaceSuccess,
  recordMarketplaceMetric,
} from './amazonSession.js';
import { extractMaltaShippingWithSource } from './productHydrator.js';
import { logger } from '../utils/logger.js';

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// Phrases Amazon shows when a SPECIFIC offer can't ship to the selected
// (Malta) delivery address. Distinct from the global PDP `NO_MALTA_PATTERNS`
// because here it's per-offer; some offers in the same listing may be fine.
const OFFER_CANT_SHIP_PATTERNS = [
  /cannot be shipped to your selected delivery location/i,
  /this item cannot be shipped/i,
  /no se puede enviar a tu/i,                 // ES
  /non spedibile (?:a|in) Malta/i,             // IT
  /Lieferung nach Malta nicht möglich/i,       // DE
  /ne peut pas être livré à Malta/i,           // FR
];

// Sold-by text that means "this is an Amazon-fulfilled / Amazon-direct offer".
// Anything else is treated as third-party. The check is intentionally simple:
// Amazon's own seller name reliably starts with "Amazon" across locales
// ("Amazon", "Amazon EU S.à r.l.", "Amazon.de", etc.). False negatives here
// are safe — they only mean a third-party tag on a row that won't get the
// "Cheapest" treatment anyway.
const AMAZON_SELLER_REGEX = /^\s*amazon\b/i;

function deriveSellerType(merchantText) {
  if (typeof merchantText !== 'string' || merchantText.length === 0) return null;
  return AMAZON_SELLER_REGEX.test(merchantText) ? 'amazon' : 'third_party';
}

// A third-party offer whose basePrice is implausibly low compared to the rest
// of the same listing is almost always a scam, decoy, or accessory mis-tagged
// as the main product (the PS5 €28 case). We mark these `suspiciousPrice`
// rather than suppress them — the UI shows a warning chip and never lets the
// row hold the "Cheapest" badge.
const SUSPICIOUS_PRICE_FLOOR_RATIO = 0.1;

function isSuspiciousThirdPartyPrice(offer, peerBasePrices) {
  if (offer.sellerType !== 'third_party') return false;
  if (!Number.isFinite(offer.basePrice)) return false;
  const peers = peerBasePrices.filter(
    (p) => Number.isFinite(p) && p > 0 && p !== offer.basePrice
  );
  if (peers.length < 2) return false;
  const sorted = peers.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return offer.basePrice < median * SUSPICIOUS_PRICE_FLOOR_RATIO;
}

const CONDITION_TOKENS = {
  new: /\bnew\b|\bneu\b|\bnuovo\b|\bnouveau\b|\bnuevo\b/i,
  like_new: /like new|wie neu|come nuovo|comme neuf|como nuevo/i,
  very_good: /very good|sehr gut|in ottime condizioni|très bon|muy bueno/i,
  good: /\bgood\b|\bgut\b|\bbuono\b|\bbon\b|\bbueno\b/i,
  acceptable: /acceptable|akzeptabel|accettabile|aceptable/i,
};

function classifyCondition(text) {
  if (!text) return 'unknown';
  for (const [key, re] of Object.entries(CONDITION_TOKENS)) {
    if (re.test(text)) return key;
  }
  return 'unknown';
}

function parsePriceText(priceText) {
  if (!priceText) return { value: null, currency: null };
  const symbolMatch = priceText.match(/([£€$])/);
  const currency = symbolMatch ? symbolMatch[1] : null;
  const cleaned = priceText.replace(/[^0-9.,-]/g, '');
  if (!cleaned) return { value: null, currency };
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized;
  if (lastComma > lastDot) normalized = cleaned.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma) normalized = cleaned.replace(/,/g, '');
  else normalized = cleaned;
  const parsed = parseFloat(normalized);
  return { value: Number.isFinite(parsed) ? parsed : null, currency };
}

/**
 * Parse one offer card. Tolerant: missing fields become null rather than
 * throwing, because Amazon's per-offer markup varies by marketplace and
 * occasionally drops sub-blocks.
 *
 * @param {cheerio.CheerioAPI} $
 * @param {cheerio.Element} card
 * @returns {object|null}
 */
function parseOfferCard($, card) {
  const $card = $(card);
  const cardHtml = $card.html() || '';

  // Cannot-ship-to-Malta badge inside this offer.
  const cantShip = OFFER_CANT_SHIP_PATTERNS.some((re) => re.test(cardHtml));

  // Price: prefer the offscreen-stripped price token.
  const $priceClone = $card.find('.a-price').first().clone();
  $priceClone.find('.a-offscreen').remove();
  let priceText = $card.find('.a-price .a-offscreen').first().text().trim();
  if (!priceText) priceText = $priceClone.text().trim();
  const { value: basePrice, currency } = parsePriceText(priceText);

  // Shipping: scoped to the offer card, reuse the sourced extractor by
  // building a tiny standalone DOM containing only this card's text. We
  // capture both the price AND the source so per-offer rows carry the same
  // confirmed/inferred tier the buybox path emits — without this the
  // confirmed-only free-shipping filter would falsely drop offer-listing
  // rows whose shipping was explicitly stated by Amazon.
  let shippingPrice = null;
  let shippingPriceSource = null;
  try {
    const cardOnly = cheerio.load(`<div id="delivery-message">${cardHtml}</div>`);
    const sourced = extractMaltaShippingWithSource(cardOnly);
    shippingPrice = sourced.price;
    shippingPriceSource = sourced.source;
  } catch {
    shippingPrice = null;
    shippingPriceSource = null;
  }

  // Delivery promise text (e.g. "5 - 8 May")
  let deliveryEstimate = null;
  const promise = $card.find('[id*="aod-delivery-promise"], .aod-delivery-promise, .a-color-success').text().trim();
  const m = promise.match(/[A-Za-zÀ-ÿ]+,?\s*[0-9]{1,2}(?:\s*[-–]\s*[0-9]{1,2})?\s*[A-Za-zÀ-ÿ]+/);
  if (m) deliveryEstimate = m[0].trim();

  const soldBy = $card.find('#aod-offer-soldBy a, .aod-offer-soldBy a').first().text().trim() ||
    $card.find('#aod-offer-soldBy, .aod-offer-soldBy').first().text().replace(/^Sold by\s*/i, '').trim() ||
    null;
  const dispatchedFrom = $card.find('#aod-offer-shipsFrom, .aod-offer-shipsFrom').first().text().replace(/^Ships from\s*|^Dispatches from\s*/i, '').trim() || null;

  const conditionText = $card.find('#aod-offer-heading, .aod-offer-heading, [id*="condition"]').first().text().trim();
  const condition = classifyCondition(conditionText);

  // Drop entirely empty cards (related-product strips occasionally render
  // the same wrapper without a price).
  if (basePrice === null) return null;

  const sellerType = deriveSellerType(soldBy);

  return {
    basePrice,
    shippingPrice,
    shippingPriceSource,
    currency: currency || '€',
    condition,
    conditionRaw: conditionText || null,
    merchant: soldBy,
    soldBy,
    sellerType,
    dispatchedFrom,
    deliveryEstimate,
    deliversToMalta: !cantShip,
  };
}

/**
 * Pure offer-picker. Given a list of parsed offers and an `allowUsed`
 * flag, return the best Malta-deliverable offer (or null).
 *
 * Preference, in order:
 *   1. deliversToMalta === true
 *   2. condition: new > like_new > very_good > good > acceptable > unknown
 *   3. dispatchedFrom mentions Amazon (FBA = lower cancellation risk)
 *   4. lowest (basePrice + shippingPrice||0)
 *
 * @param {object[]} offers
 * @param {{ allowUsed?: boolean }} opts
 */
export function selectBestMaltaOffer(offers, opts = {}) {
  const { allowUsed = true } = opts;
  if (!Array.isArray(offers) || offers.length === 0) return null;

  const conditionRank = {
    new: 0, like_new: 1, very_good: 2, good: 3, acceptable: 4, unknown: 5,
  };

  const eligible = offers.filter((o) => {
    if (!o.deliversToMalta) return false;
    if (!allowUsed && o.condition !== 'new') return false;
    return o.basePrice !== null && Number.isFinite(o.basePrice);
  });
  if (eligible.length === 0) return null;

  const isFBA = (o) => /amazon/i.test(o.dispatchedFrom || '');
  const total = (o) => o.basePrice + (o.shippingPrice ?? 0);

  const winner = eligible.slice().sort((a, b) => {
    const cr = (conditionRank[a.condition] ?? 9) - (conditionRank[b.condition] ?? 9);
    if (cr !== 0) return cr;
    const fba = (isFBA(b) ? 1 : 0) - (isFBA(a) ? 1 : 0);
    if (fba !== 0) return fba;
    return total(a) - total(b);
  })[0];

  // Decorate the winner with `suspiciousPrice` when it's a third-party offer
  // priced far below the rest of the listing. Peers are *all* offers, not just
  // eligible-for-Malta ones — a scam offer is detectable even when other rows
  // can't ship to Malta.
  const peerBasePrices = offers.map((o) => o.basePrice);
  return {
    ...winner,
    suspiciousPrice: isSuspiciousThirdPartyPrice(winner, peerBasePrices),
  };
}

/**
 * Fetch and parse every offer for an ASIN on a given marketplace.
 * Returns an array of offers, or null on fetch failure / circuit breaker
 * open / bot challenge.
 */
export async function fetchOfferListing(asin, marketplace) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return null;
  if (isMarketplaceBlocked(marketplace)) {
    logger.info({ asin, marketplace }, 'Offer-listing skipped — circuit breaker open');
    return null;
  }

  const startedAt = Date.now();
  let html;
  try {
    const { client } = await getMaltaClient(marketplace);
    const url = `https://${host}/gp/offer-listing/${asin}`;
    const res = await client.get(url, { validateStatus: () => true });
    if (res.status >= 400) {
      logger.warn({ asin, marketplace, status: res.status }, 'Offer-listing HTTP error');
      if (res.status === 503 || res.status === 429) {
        resetSession(marketplace);
        recordMarketplaceFailure(marketplace);
      }
      recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
      return null;
    }
    html = res.data;
  } catch (err) {
    logger.warn({ asin, marketplace, err: err.message }, 'Offer-listing fetch failed');
    resetSession(marketplace);
    recordMarketplaceFailure(marketplace);
    recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
    return null;
  }

  const $ = cheerio.load(html);
  const offers = [];
  // Modern AOD layout (post-2020). Each offer is in its own #aod-offer or
  // #aod-pinned-offer wrapper. We also tolerate the legacy .olpOffer cards.
  $('#aod-pinned-offer, #aod-offer, .olpOffer').each((_, el) => {
    const offer = parseOfferCard($, el);
    if (offer) offers.push(offer);
  });

  recordMarketplaceSuccess(marketplace);
  recordMarketplaceMetric(marketplace, { ok: true, latencyMs: Date.now() - startedAt });
  logger.info({ asin, marketplace, offerCount: offers.length }, 'Offer-listing parsed');
  return offers;
}

/**
 * Convenience: fetch offers and project the chosen one onto the same shape
 * that `productHydrator.hydrate` returns. Lets the caller swap a hydrate
 * result for an offer-listing result without code branching.
 */
export async function hydrateFromOfferListing(asin, marketplace, opts = {}) {
  const offers = await fetchOfferListing(asin, marketplace);
  if (!offers) return null;

  const best = selectBestMaltaOffer(offers, opts);
  if (!best) {
    return {
      marketplace,
      basePrice: null,
      shippingPrice: null,
      totalPrice: null,
      currency: '€',
      availabilityStatus: 'no_malta_shipping',
      deliveryEstimate: null,
      affiliateUrl: null,
      lastChecked: new Date(),
      needsHydration: false,
      source: 'offer-listing',
      offerCount: offers.length,
    };
  }

  const total = best.basePrice + (best.shippingPrice ?? 0);
  // TRUTH_REGISTRY I9: only `confirmed` and `cart-simulated` shipping sources
  // may surface as a delivered total. `inferred` (Pattern D delivery-date-only)
  // is an estimate, not a measurement, and must leave totalPrice null.
  const verifiedShipping =
    best.shippingPrice !== null &&
    (best.shippingPriceSource === 'confirmed' || best.shippingPriceSource === 'cart-simulated');
  return {
    marketplace,
    basePrice: best.basePrice,
    shippingPrice: best.shippingPrice,
    shippingPriceSource: best.shippingPriceSource ?? null,
    totalPrice: verifiedShipping ? Math.round(total * 100) / 100 : null,
    currency: best.currency,
    availabilityStatus: best.basePrice === null ? 'pending_hydration' : 'available',
    deliveryEstimate: best.deliveryEstimate,
    condition: best.condition,
    merchant: best.merchant,
    soldBy: best.soldBy,
    sellerType: best.sellerType ?? null,
    suspiciousPrice: best.suspiciousPrice === true,
    dispatchedFrom: best.dispatchedFrom,
    offerSource: 'offer-listing',
    affiliateUrl: null, // route layer adds the tag
    lastChecked: new Date(),
    needsHydration: false,
    source: 'offer-listing',
    offerCount: offers.length,
  };
}
