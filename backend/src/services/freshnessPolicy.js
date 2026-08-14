/**
 * Freshness policy — single source of truth for what "fresh enough to display"
 * means across the system. Times in milliseconds.
 */

export const OFFER_FRESH_MS = parseInt(process.env.OFFER_FRESH_MS ?? String(30 * 60 * 1000), 10); // 30m default; override via OFFER_FRESH_MS env var
export const TIER_FRESH_MS = {
  HOT: 10 * 60 * 1000,
  WARM: 30 * 60 * 1000,
  COLD: parseInt(process.env.OFFER_FRESH_MS ?? String(60 * 60 * 1000), 10), // 60m default for COLD
};
export const OFFER_STALE_MS = 6 * 60 * 60 * 1000;      // 6h: refuse to use if older
export const QUOTE_FRESH_MS = 2 * 60 * 60 * 1000;      // 2h: a Malta quote is current
export const QUOTE_TTL_MS = 6 * 60 * 60 * 1000;        // 6h: hard expiry (MongoDB TTL)
export const HOT_REFRESH_INTERVAL_MIN = 30;             // hot products: re-quote every 30min
export const WARM_REFRESH_INTERVAL_MIN = 180;           // warm: 3h
export const LOCK_TTL_MS = 5 * 60 * 1000;               // worker lock: 5min

export const CONFIDENCE = {
  HIGH: 'high',     // fresh offer + fresh address-context quote
  MEDIUM: 'medium', // offer fresh, quote derived from offer.deliveryInfo
  LOW: 'low',       // estimate / fallback
};

export function isOfferFresh(offer) {
  if (!offer || !offer.fetchedAt) return false;
  return Date.now() - new Date(offer.fetchedAt).getTime() < OFFER_FRESH_MS;
}

export function isOfferUsable(offer) {
  if (!offer || !offer.fetchedAt) return false;
  return Date.now() - new Date(offer.fetchedAt).getTime() < OFFER_STALE_MS;
}

export function isQuoteFresh(quote) {
  if (!quote || !quote.expiresAt) return false;
  return new Date(quote.expiresAt).getTime() > Date.now();
}

export function makeQuoteExpiry() {
  return new Date(Date.now() + QUOTE_TTL_MS);
}

export function makeOfferStaleAt() {
  return new Date(Date.now() + OFFER_STALE_MS);
}
