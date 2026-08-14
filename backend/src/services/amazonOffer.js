/**
 * Amazon offer fetcher.
 *
 * Today: placeholder that does nothing — returns null.
 * Tomorrow: swap in PA-API 5.0 (or Creators API) call.
 *
 * The job of this module is to return a structurally valid `MarketplaceOffer`
 * record from Amazon's catalog. Anything Malta-specific belongs in
 * quoteResolver.js, not here.
 */

import { logger } from '../utils/logger.js';
import { makeOfferStaleAt } from './freshnessPolicy.js';

/**
 * @typedef {Object} OfferSnapshot
 * @property {string} asin
 * @property {'DE'|'IT'|'FR'|'ES'|'UK'} marketplace
 * @property {string} currency
 * @property {number|null} basePrice
 * @property {string} availability      one of: available|restricted|hard_unavailable|not_sold_here
 * @property {string|null} availabilityMessage
 * @property {string|null} merchant
 * @property {boolean} fulfilledByAmazon
 * @property {Object|null} deliveryInfo  raw Amazon delivery info (for tier-2 fallback)
 * @property {Date} fetchedAt
 * @property {Date} staleAt
 * @property {string} source             'pa-api' | 'placeholder'
 */

export async function fetchOffer(asin, marketplace) {
  // PA-API integration goes here once Amazon Associates is approved.
  // Until then, return null so the orchestrator falls back gracefully.
  logger.info({ asin, marketplace }, 'fetchOffer: placeholder (no PA-API yet)');
  return null;
}

/**
 * Helper used by quote resolver and admin tools to turn a structurally
 * complete payload into a stored OfferSnapshot. Used by manual product entry.
 */
export function buildOfferSnapshot(input) {
  const now = new Date();
  return {
    asin: input.asin.toUpperCase(),
    marketplace: input.marketplace.toUpperCase(),
    currency: input.currency || (input.marketplace === 'UK' ? '£' : '€'),
    basePrice: input.basePrice ?? null,
    availability: input.availability || 'available',
    availabilityMessage: input.availabilityMessage || null,
    merchant: input.merchant || null,
    fulfilledByAmazon: !!input.fulfilledByAmazon,
    deliveryInfo: input.deliveryInfo || null,
    fetchedAt: now,
    staleAt: makeOfferStaleAt(),
    source: input.source || 'manual',
  };
}
