/**
 * Malta delivery quote resolver.
 *
 * Combines a marketplace offer + a destination profile (Malta address)
 * into a DeliveryQuote with confidence and expiry.
 *
 * Tier 1: address-context quote (highest confidence) — requires authenticated
 *         Amazon session with the destination address. Future work.
 * Tier 2: offer.deliveryInfo from PA-API.
 * Tier 3: best-effort estimate (lowest confidence).
 */

import { logger } from '../utils/logger.js';
import { CONFIDENCE, makeQuoteExpiry } from './freshnessPolicy.js';

/**
 * @typedef {Object} DeliveryQuote
 * @property {string} asin
 * @property {string} marketplace
 * @property {string} destinationProfileId
 * @property {number} basePrice
 * @property {number|null} shippingCost
 * @property {number|null} totalDelivered
 * @property {string} currency
 * @property {string} availability
 * @property {string} confidence
 * @property {string} quoteSource
 * @property {Date} offerFetchedAt
 * @property {Date} computedAt
 * @property {Date} expiresAt
 */

/**
 * Build a DeliveryQuote from an offer + destination.
 * Returns null if the offer cannot be quoted (e.g. unavailable, no shipping).
 */
export function resolveQuote(offer, destination) {
  if (!offer || !destination) return null;

  if (offer.availability === 'hard_unavailable' || offer.availability === 'not_sold_here') {
    return null;
  }

  if (offer.basePrice === null || offer.basePrice === undefined) return null;

  // Tier 2: use offer.deliveryInfo if present
  let shippingCost = null;
  let confidence = CONFIDENCE.LOW;
  let quoteSource = 'fallback_estimate';

  if (offer.deliveryInfo && typeof offer.deliveryInfo.shippingCharge === 'number') {
    shippingCost = offer.deliveryInfo.shippingCharge;
    confidence = CONFIDENCE.MEDIUM;
    quoteSource = 'amazon_offer_deliveryinfo';
  }

  if (offer.deliveryInfo && offer.deliveryInfo.shipsToMalta === false) {
    // Marketplace explicitly does not deliver to Malta — record this so the
    // ranking layer can demote it.
    return {
      asin: offer.asin,
      marketplace: offer.marketplace,
      destinationProfileId: destination._id?.toString() ?? destination.id,
      basePrice: offer.basePrice,
      shippingCost: null,
      totalDelivered: null,
      currency: offer.currency,
      availability: 'no_malta_shipping',
      confidence: CONFIDENCE.HIGH,
      quoteSource: 'amazon_offer_deliveryinfo',
      offerFetchedAt: offer.fetchedAt,
      computedAt: new Date(),
      expiresAt: makeQuoteExpiry(),
    };
  }

  return {
    asin: offer.asin,
    marketplace: offer.marketplace,
    destinationProfileId: destination._id?.toString() ?? destination.id,
    basePrice: offer.basePrice,
    shippingCost,
    totalDelivered: shippingCost === null ? null : offer.basePrice + shippingCost,
    currency: offer.currency,
    availability: offer.availability,
    confidence,
    quoteSource,
    offerFetchedAt: offer.fetchedAt,
    computedAt: new Date(),
    expiresAt: makeQuoteExpiry(),
  };
}
