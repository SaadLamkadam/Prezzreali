/**
 * Search router.
 *
 * Pipeline (cached at every stage so repeat queries are instant):
 *   1. If catalog has matches by title or ASIN, return those.
 *   2. Otherwise scrape Amazon DE/IT/FR/ES/UK search pages, parse the top
 *      cards, group by ASIN to build real comparison products, persist,
 *      and return.
 *   3. If everything fails, fall back to "Search on Amazon.{de,it,fr,es}"
 *      links with the affiliate tag attached so the click still earns.
 */

import express from 'express';
import rateLimit from 'express-rate-limit';
import { getDatabase } from '../db/connection.js';
import { searchAllMarketplaces } from '../services/amazonSearch.js';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';
import {
  recordSearchOutcome,
  recordRefreshAttempt,
  recordRefreshSuccess,
  recordRefreshFailure,
} from '../services/cacheMetrics.js';
// Single source of truth for affiliate tags — backend/src/config/affiliate.js
// refuses to boot in production without all 4 env vars set, and uses a
// labelled placeholder in dev so commissions can never silently leak.
import { AFFILIATE_TAGS as FALLBACK_TAGS } from '../config/affiliate.js';
import { BATTERY_PRODUCT_RE, BATTERY_QUERY_RE } from '../config/maltaShippingRestrictions.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import {
  loadDemandSignals,
  rankRefreshCandidates,
} from '../services/demandScoring.js';
import { logger } from '../utils/logger.js';
import { normalizeAmazonCategory } from '../utils/normalizeCategory.js';
import {
  normalizeForSearch,
  buildCatalogTokenQuery,
  isTitleCompatibleWithIntent,
  filterByQueryIntent,
} from '../utils/queryNormalizer.js';
import { requireAdmin } from '../utils/auth.js';

const router = express.Router();

const searchRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // limit each IP to 20 requests per windowMs
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logger.warn({ ip: req.ip, q: req.query.q }, 'Search rate limit exceeded');
    res.status(429).json({ error: 'Too many search requests, please try again later.' });
  }
});

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000; // 1h
// Bumped to 4 to invalidate every cache entry that may contain UK rows from
// when the marketplace was tracked. Old cached docs would otherwise still
// surface UK pending-hydration placeholders that no longer correspond to a
// real fetch path.
const SEARCH_CACHE_VERSION = 4;
const SEARCH_PAGE_SIZE = 12;
// Products scoring below this threshold are dropped before returning to the
// user. Negative scores always indicate accessories, books, or refurb units
// that the user didn't ask for. A floor of 50 also drops weak partial matches
// (e.g. one query token out of three) that produce misleading comparisons.
const MIN_RELEVANCE_SCORE = 50;
const TRACKED_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const NON_PRODUCT_HINTS = [
  'guide', 'guia', 'guía', 'guida',
  'manual', 'manuel', 'manuale',
  'book', 'libro', 'livre', 'buch',
  'ebook', 'paperback', 'hardcover',
  'tutorial', 'cookbook', 'handbook',
];

const FAST_QUERY_CACHE_TTL_MS = 30 * 1000;
const FAST_QUERY_CACHE_MAX = 250;
const fastQueryCache = new Map();

export function clearFastQueryCache() {
  fastQueryCache.clear();
}

// Accessory categories — when one of these tokens appears in a title and the
// user did NOT ask for it, the listing is almost certainly the wrong intent.
// Searching "iphone" should not surface "iPhone Charger" / "iPhone Case" /
// "iPhone Cable" ahead of an actual iPhone. Apply a strong penalty so a real
// product with a higher base relevance always beats an accessory match.
const ACCESSORY_HINTS = [
  'charger', 'cable', 'adapter', 'dock', 'holder', 'mount', 'stand',
  'protector', 'sleeve', 'skin', 'cover', 'strap', 'wallet', 'case',
  'cradle', 'cord', 'plug', 'hub', 'tripod', 'lanyard', 'pouch',
  'controller', 'controllers', 'gamepad', 'headset', 'headphones',
  'remote', 'media', 'charging', 'station', 'grip', 'thumbstick',
  'thumbsticks', 'faceplate', 'faceplates', 'vertical', 'cooling',
  'game', 'games',
];

// Tokens in `ACCESSORY_HINTS` that legitimately appear in beauty/skincare
// product names (e.g. Medicube "Zero Pore Pad case", "Niacinamide Serum
// case of 4", L'Oréal "Skin Protector"). When the user query contains a
// known beauty brand we suppress the accessory penalty, otherwise we'd
// punish real products for using ordinary product-form vocabulary.
const BEAUTY_BRAND_ALLOWLIST = new Set([
  'medicube', 'cosrx', 'tirtir', 'beautyofjoseon', 'beauty-of-joseon',
  'innisfree', 'laneige', 'sulwhasoo', 'haruharu', 'mediheal', 'numbuzin',
  'olay', 'cerave', 'cetaphil', 'la-roche-posay', 'roche-posay', 'eucerin',
  'nivea', 'vichy', 'avene', 'bioderma', 'klorane', 'caudalie',
  'paula', 'paulaschoice', 'theordinary', 'ordinary', 'inkey',
  'glossier', 'rare', 'fenty', 'charlotte', 'tilbury', 'huda',
  'clinique', 'estee', 'lancome', 'shiseido', 'sk-ii', 'skii',
  'kiehls', 'origins', 'drunk', 'elephant', 'sunday', 'riley',
]);

// Title tokens that signal a non-new condition. We never want a refurbished
// or used unit silently mixed in with new ones — the user must opt in via
// the query (e.g. "iphone refurbished") before these surface.
const REFURB_TOKENS = ['refurbished', 'reconditioned', 'renewed', 'used', 'preowned'];

// Tokens that almost always start an accessory listing rather than a real
// product line. Used to detect "Anker iPhone Charger" style mismatches —
// if the title's first token is a known accessory brand and the query is
// not, we know the listing is an accessory variant.
const ACCESSORY_BRAND_PREFIXES = new Set([
  'anker', 'belkin', 'aukey', 'rampow', 'syncwire', 'ringke', 'spigen',
  'otterbox', 'tech21', 'mous', 'baseus', 'ugreen', 'choetech', 'satechi',
  'mophie', 'tronsmart',
]);

function detectCondition(title) {
  const lower = String(title || '').toLowerCase();
  if (/\b(refurbished|reconditioned)\b/.test(lower)) return 'refurbished';
  if (/\brenewed\b/.test(lower)) return 'renewed';
  if (/\bopen[\s-]?box\b/.test(lower)) return 'open-box';
  if (/\b(pre[\s-]?owned|second[\s-]?hand|used)\b/.test(lower)) return 'used';
  return 'new';
}

// Hard-filter standalone battery products from Malta search results.
// Batteries (AA/AAA/9V/coin cells) are restricted air-freight items and
// cannot be shipped to Malta. Bypass when the user explicitly asked for batteries.
function filterBatteryProducts(products, query) {
  if (BATTERY_QUERY_RE.test(query)) {
    return { products, filteredCount: 0 };
  }
  const kept = [];
  let filteredCount = 0;
  for (const p of products) {
    const title = String(p.canonicalTitle || p.title || '');
    const category = String(p.category || '');
    if (BATTERY_PRODUCT_RE.test(title) || /\bbatter(?:y|ies)\b/i.test(category)) {
      filteredCount += 1;
    } else {
      kept.push(p);
    }
  }
  return { products: kept, filteredCount };
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------
// The /search endpoints trigger live Amazon scrapes on cache miss, so loose
// query parsing is a server-side budget burn waiting to happen. Every public
// query parameter is validated and any invalid request is rejected with 400
// before we hit the DB or the scraper.

const QUERY_MIN_LENGTH = 2;
const QUERY_MAX_LENGTH = 200;
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 50;
const MAX_CURSOR_OFFSET = 100_000;
const MARKETPLACE_VALUES = new Set(TRACKED_MARKETPLACES);
// Reject HTML markup, control characters, and ASCII-only quote injection
// vectors before they reach the scraper.
const INVALID_QUERY_CHARS = new RegExp('[<>\\x00-\\x1F\\x7F]');
// Letter or digit in any Unicode script. Used to require at least one
// "real" content character so emoji-only / pure-symbol queries don't burn
// our scrape budget. Keep the regex inline-built so older engines that
// stumble on the `u` flag at parse time still load this file.
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function validateQuery(raw) {
  if (raw === undefined || raw === null) {
    return { ok: false, error: 'q (search query) is required' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'q must be a string' };
  }
  const q = raw.trim();
  if (q.length === 0) {
    return { ok: false, error: 'q is required' };
  }
  if (q.length < QUERY_MIN_LENGTH) {
    return { ok: false, error: `q must be at least ${QUERY_MIN_LENGTH} characters` };
  }
  if (q.length > QUERY_MAX_LENGTH) {
    return { ok: false, error: `q must be at most ${QUERY_MAX_LENGTH} characters` };
  }
  if (INVALID_QUERY_CHARS.test(q)) {
    return { ok: false, error: 'q must not contain HTML markup or control characters' };
  }
  if (!HAS_LETTER_OR_DIGIT.test(q)) {
    return { ok: false, error: 'q must contain at least one letter or number' };
  }
  return { ok: true, q };
}

export function validateLimit(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, limit: DEFAULT_LIMIT };
  }
  // Reject non-numeric strings, decimals, hex, etc. — accept only positive
  // integers in canonical decimal form.
  if (typeof raw === 'string' && !/^\d+$/.test(raw)) {
    return { ok: false, error: 'limit must be a positive integer' };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    return { ok: false, error: 'limit must be a positive integer' };
  }
  if (parsed < 1) {
    return { ok: false, error: 'limit must be >= 1' };
  }
  if (parsed > MAX_LIMIT) {
    return { ok: false, error: `limit must be <= ${MAX_LIMIT}` };
  }
  return { ok: true, limit: parsed };
}

export function validateCursor(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, offset: 0 };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'cursor must be a string' };
  }
  // Strict format: "<digits>" or "<digits>:next". Anything else is a junk
  // cursor we refuse to honour rather than silently coerce to 0.
  if (!/^\d{1,7}(:next)?$/.test(raw)) {
    return { ok: false, error: 'cursor must be "<offset>" or "<offset>:next"' };
  }
  const offset = parseInt(raw.split(':')[0], 10);
  if (!Number.isFinite(offset) || offset < 0 || offset > MAX_CURSOR_OFFSET) {
    return { ok: false, error: `cursor offset must be between 0 and ${MAX_CURSOR_OFFSET}` };
  }
  return { ok: true, offset };
}

export function validateMarketplaces(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, marketplaces: TRACKED_MARKETPLACES };
  }
  if (Array.isArray(raw)) {
    return { ok: false, error: 'marketplace must be a comma-separated string' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'marketplace must be a string' };
  }
  const marketplaces = raw
    .split(',')
    .map((m) => m.trim().toUpperCase())
    .filter(Boolean);
  if (marketplaces.length === 0) {
    return { ok: false, error: 'marketplace must include DE, IT, FR, or ES' };
  }
  const unique = [...new Set(marketplaces)];
  const invalid = unique.filter((m) => !MARKETPLACE_VALUES.has(m));
  if (invalid.length > 0) {
    return { ok: false, error: 'marketplace must be DE, IT, FR, or ES' };
  }
  return { ok: true, marketplaces: unique };
}

// How many Amazon search-result pages we'll lazily scrape per query as the
// user keeps scrolling. Each page yields ~16-24 cards × 4 marketplaces, so
// the user can realistically follow the accessory rabbit hole 100+ items deep
// without us spidering forever.
const MAX_AMAZON_SCRAPE_PAGES = 5;

async function getTagForMarketplace(db, marketplace) {
  const config = await db
    .collection('affiliate_configs')
    .findOne({ marketplace, enabled: true });
  return config?.affiliate_tag || FALLBACK_TAGS[marketplace] || '';
}

function buildAmazonSearchUrl(marketplace, query, tag) {
  const domain = MARKETPLACE_DOMAINS[marketplace];
  const params = new URLSearchParams({ k: query });
  if (tag) params.set('tag', tag);
  return `https://www.${domain}/s?${params.toString()}`;
}

function buildPendingMarketplacePrice(marketplace, asin) {
  return {
    marketplace,
    basePrice: null,
    shippingPrice: null,
    totalPrice: null,
    currency: '€',
    availabilityStatus: 'pending_hydration',
    deliveryEstimate: null,
    affiliateUrl: `https://www.${MARKETPLACE_DOMAINS[marketplace]}/dp/${asin}?tag=${FALLBACK_TAGS[marketplace]}`,
    lastChecked: null,
    source: 'demand-swr-queued',
    needsHydration: true,
  };
}

async function buildFallbackLinksFor(db, query, marketplaces) {
  const links = [];
  for (const mp of marketplaces) {
    const tag = await getTagForMarketplace(db, mp);
    links.push({
      marketplace: mp,
      url: buildAmazonSearchUrl(mp, query, tag),
      hasAffiliateTag: !!tag,
    });
  }
  return links;
}

function normalizeDate(value, fallback = new Date()) {
  const date = value ? new Date(value) : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
}

// INV-PRICE-003: confidenceScore decays with age and missing verification
// signals. Display-only — never affects productTier / ranking.
export function computeConfidenceScore({
  lastChecked,
  shippingPriceSource,
  needsReverification,
  deliveryVerificationStatus,
  basePriceVerificationStatus,
  sessionConfidence,
  priceConsistencyWarning,
  now = new Date(),
}) {
  if (needsReverification) return 0;

  let score = 100;

  if (lastChecked) {
    const ageHours = Math.max(0, (now.getTime() - new Date(lastChecked).getTime()) / 3_600_000);
    const decayHours = Math.max(0, ageHours - 0.5);
    score -= Math.min(60, decayHours * 2);
  }

  if (shippingPriceSource !== 'confirmed' && shippingPriceSource !== 'cart-simulated') {
    score -= 50;
  }

  if (sessionConfidence === 'session_suspect') score -= 30;
  else if (sessionConfidence === 'session_unverified') score -= 10;

  if (priceConsistencyWarning) score -= 25;

  if (deliveryVerificationStatus === 'implausible_delivery_time') score -= 100;
  if (basePriceVerificationStatus === 'implausible') score -= 100;

  return Math.max(0, Math.min(100, Math.round(score)));
}

export function bandForConfidenceScore(score) {
  if (score >= 80) return 'high';
  if (score >= 50) return 'medium';
  return 'low';
}
const CONFIRMED_SOURCES = new Set(['confirmed', 'cart-simulated']);
const ESTIMATED_SOURCES = new Set(['inferred', 'marketplace-inferred', 'weight-tariff-estimated', 'crowdsourced-click']);
const UNAVAILABLE_STATUSES = new Set(['hard_unavailable', 'not_sold_here']);

export function computeVerificationTier({ shippingPriceSource, availabilityStatus, totalPrice, shippingPrice, needsHydration } = {}) {
  if (needsHydration) return 'pending';
  if (UNAVAILABLE_STATUSES.has(availabilityStatus)) return 'unavailable';
  if (CONFIRMED_SOURCES.has(shippingPriceSource)) return 'confirmed';
  if (ESTIMATED_SOURCES.has(shippingPriceSource)) return 'estimated';
  if (totalPrice === null && shippingPrice === null) return 'checkout-only';
  return 'unknown';
}

export function normalizeMarketplacePrice(price, product, now = new Date()) {
  const marketplace = MARKETPLACE_VALUES.has(price?.marketplace) ? price.marketplace : null;
  if (!marketplace) return null;
  const lastChecked = normalizeDate(price.lastChecked || product.updatedAt || product.scrapedAt, now);
  const basePrice = Number.isFinite(price.basePrice) ? price.basePrice : null;
  const shippingPrice = Number.isFinite(price.shippingPrice) ? price.shippingPrice : null;
  // TRUTH_REGISTRY I9: never show a totalPrice for estimated shipping.
  // Only `confirmed` and `cart-simulated` are real measurements; everything
  // else (inferred, marketplace-inferred, weight-tariff-estimated, etc.) is
  // a model and must leave totalPrice null.
  const shipSource = price.shippingPriceSource ?? price.verificationTier ?? null;
  const verifiedShipping =
    shippingPrice !== null && (shipSource === 'confirmed' || shipSource === 'cart-simulated');
  // I9 enforcement: even if DB has totalPrice, discard it if shipping is estimated.
  const totalPrice = verifiedShipping && Number.isFinite(price.totalPrice)
    ? price.totalPrice
    : (basePrice !== null && verifiedShipping && shippingPrice !== null ? basePrice + shippingPrice : null);
  const rawAvailabilityStatus = price.availabilityStatus || (price.needsHydration ? 'available' : 'hard_unavailable');
  // Guard: a non-pending row must not appear available without a basePrice.
  const availabilityStatus =
    rawAvailabilityStatus === 'available' && basePrice === null && !price.needsHydration
      ? 'pending_hydration'
      : rawAvailabilityStatus;

  // Freshness band for the UI to degrade confident copy on stale rows.
  // Buckets line up with the worker freshness budget (default 1 h) and the
  // baseline alert thresholds (90 / 180 min) so the UI signal stays in sync
  // with the operational dashboard.
  const ageMinutes = (now.getTime() - lastChecked.getTime()) / 60000;
  const freshnessScore =
    ageMinutes < 30 ? 'fresh'
    : ageMinutes < 90 ? 'ok'
    : ageMinutes < 180 ? 'stale'
    : 'expired';

  const confidenceScore = computeConfidenceScore({
    lastChecked,
    shippingPriceSource: price.shippingPriceSource,
    needsReverification: price.needsReverification === true,
    deliveryVerificationStatus: price.deliveryVerificationStatus,
    basePriceVerificationStatus: price.basePriceVerificationStatus,
    sessionConfidence: price.sessionConfidence,
    priceConsistencyWarning: price.priceConsistencyWarning,
    now,
  });
  const confidenceBand = bandForConfidenceScore(confidenceScore);

  return {
    marketplace,
    basePrice,
    shippingPrice,
    totalPrice,
    currency: price.currency || '€',
    availabilityStatus,
    deliveryEstimate: price.deliveryEstimate || null,
    freshnessScore,
    confidenceScore,
    confidenceBand,
    ageMinutes: Math.round(ageMinutes),
    affiliateUrl: FALLBACK_TAGS[marketplace]
      ? `https://www.${MARKETPLACE_DOMAINS[marketplace]}/dp/${product.asin}?tag=${FALLBACK_TAGS[marketplace]}`
      : (price.affiliateUrl || null),
    lastChecked,
    rawAvailabilityText: price.rawAvailabilityText,
    soldByAmazon: price.soldByAmazon ?? null,
    needsHydration: !!price.needsHydration,
    basePriceSource: price.basePriceSource || (basePrice === null ? 'missing' : undefined),
    shippingPriceSource: price.shippingPriceSource || (shippingPrice === null ? 'missing' : undefined),
    totalPriceSource: price.totalPriceSource || (totalPrice === null ? 'missing' : undefined),
    verificationTier: computeVerificationTier({
      shippingPriceSource: price.shippingPriceSource,
      availabilityStatus,
      totalPrice,
      shippingPrice,
      needsHydration: !!price.needsHydration,
    }),
    listedPrice: Number.isFinite(price.listedPrice) ? price.listedPrice : undefined,
    isPartialQuote: !!price.isPartialQuote,
  };
}

export function normalizeProductForResponse(product, now = new Date()) {
  if (!product?.asin || !/^[A-Z0-9]{10}$/.test(String(product.asin).toUpperCase())) return null;
  const canonicalTitle = String(product.canonicalTitle || product.title || '').trim();
  if (!canonicalTitle) return null;

  const prices = (product.prices || [])
    .map((price) => normalizeMarketplacePrice(price, product, now))
    .filter(Boolean);
  if (prices.length === 0) return null;

  // MALTA TRUTH RULE: never surface a marketplace row with confirmed no_malta_shipping.
  // Keep pending rows (needsHydration:true) — worker may yet verify them.
  const maltaVerifiedPrices = prices.filter(price => {
    if (price.availabilityStatus === 'no_malta_shipping') return false;
    if (price.availabilityStatus === 'hard_unavailable' &&
        price.verificationTier === 'unavailable') return false;
    if (price.availabilityStatus === 'not_sold_here') return false;
    return true;
  });

  const nonPendingPrices = maltaVerifiedPrices.filter(p => !p.needsHydration);
  const pendingPrices    = maltaVerifiedPrices.filter(p =>  p.needsHydration);

  // Suppress product entirely only when ALL confirmed rows are blocked AND there
  // are no pending rows that might resolve to available.
  if (nonPendingPrices.length === 0 && pendingPrices.length === 0) {
    return null;
  }

  const lastVerified = maltaVerifiedPrices
    .filter((price) => !price.needsHydration)
    .map((price) => normalizeDate(price.lastChecked, now).getTime())
    .sort((a, b) => b - a)[0];
  const newestCheck = Math.max(...maltaVerifiedPrices.map((price) => normalizeDate(price.lastChecked, now).getTime()));
  const ageMs = now.getTime() - newestCheck;
  const confidence = maltaVerifiedPrices.some((price) => price.availabilityStatus === 'available' && price.shippingPriceSource === 'confirmed')
    ? 1
    : maltaVerifiedPrices.some((price) => !price.needsHydration)
      ? 0.7
      : 0.4;

  return {
    ...product,
    id: product.id || product._id?.toString?.() || product.asin,
    asin: String(product.asin).toUpperCase(),
    canonicalTitle,
    canonicalImage: product.canonicalImage || product.imageUrl || '',
    category: product.category || 'Electronics',
    condition: product.condition || detectCondition(canonicalTitle),
    prices: maltaVerifiedPrices,
    maltaVerificationStatus: nonPendingPrices.length > 0
      ? 'verified'
      : (pendingPrices.length > 0 ? 'pending' : 'suppressed'),
    verifiedAt: lastVerified ? new Date(lastVerified) : null,
    lastVerified: lastVerified ? new Date(lastVerified) : null,
    confidence,
    stale: ageMs > 24 * 60 * 60 * 1000,
  };
}

// Marketplace verification order — DE/IT first because analytics show
// they're the highest-Malta-deliverable rate; FR/ES are deprioritised
// because they're statistical noise on Malta-bound deliveries. Used to
// shape hydration enqueue priority so the worker drains the marketplaces
// most likely to give the user a confirmed offer first.
const MARKETPLACE_VERIFICATION_ORDER = ['DE', 'IT', 'FR', 'ES'];

function priorityForMarketplace(marketplace, scrapedMarketplaces = new Set()) {
  if (!scrapedMarketplaces.has(marketplace)) return PRIORITY.HIGH;

  const idx = MARKETPLACE_VERIFICATION_ORDER.indexOf(marketplace);
  if (idx === -1) return PRIORITY.NORMAL;
  return idx <= 1 ? PRIORITY.HIGH : PRIORITY.NORMAL;
}

// Self-DoS guard (S11.5): throttle hydration enqueue rate per (asin,
// marketplace) pair. A misbehaving polling client mashing the search
// endpoint shouldn't be able to fan out into N hydration jobs — the
// worker rate-limits its own scrapes, but stuffing the queue still
// burns DB write capacity and crowds out other contexts.
//
// Strategy: keep an in-memory LRU of recent enqueue keys with a 30s
// dedupe window. The first enqueue for a key in the window goes through
// to Mongo; subsequent calls become no-ops.
const ENQUEUE_DEDUPE_WINDOW_MS = 30 * 1000;
const ENQUEUE_LRU_MAX = 5000;
const recentEnqueues = new Map(); // key -> timestamp

function shouldEnqueue(asin, marketplace) {
  const key = `${asin}:${marketplace}`;
  const now = Date.now();
  const last = recentEnqueues.get(key);
  if (last !== undefined && now - last < ENQUEUE_DEDUPE_WINDOW_MS) {
    return false;
  }
  recentEnqueues.set(key, now);
  // Cheap LRU eviction — when the map exceeds the cap, drop the oldest
  // 10 % so we don't pay an O(n) scan on every insert.
  if (recentEnqueues.size > ENQUEUE_LRU_MAX) {
    const drop = Math.floor(ENQUEUE_LRU_MAX * 0.1);
    let i = 0;
    for (const k of recentEnqueues.keys()) {
      recentEnqueues.delete(k);
      if (++i >= drop) break;
    }
  }
  return true;
}

function refreshTopNFromEnv() {
  const value = Number.parseInt(process.env.SWR_REFRESH_TOP_N ?? '8', 10);
  return Number.isFinite(value) && value >= 0 ? value : 8;
}

export async function enqueueHydrationForProducts(products, enqueueFn = enqueue, {
  throttle = false,
  maxRefreshJobs = refreshTopNFromEnv(),
  demandSignalsLoader = loadDemandSignals,
  markPendingFn = markAdmittedRefreshPending,
} = {}) {
  const jobs = [];
  let database = null;

  // Batched cache pre-check: query all (asin, marketplace) pairs in one DB round-trip
  // before entering the per-product loop. Confirmed Malta cache hits skip the enqueue
  // entirely and backfill the price row directly from the cache document.
  let cacheHitSet = new Set();
  let cachedShipping = [];

  if (products.length > 0) {
    const cacheKeys = [];
    for (const product of products) {
      for (const marketplace of TRACKED_MARKETPLACES) {
        cacheKeys.push({ asin: product.asin, marketplace });
      }
    }

    try {
      const db = getDatabase();
      database = db;
      const now = new Date();
      cachedShipping = await db.collection('shipping_cache').find({
        $or: cacheKeys.map((k) => ({ asin: k.asin.toUpperCase(), marketplace: k.marketplace })),
        shippingOutcome: 'ok',
        maltaContextConfirmed: true,
        expiresAt: { $gt: now },
      }).toArray();

      cacheHitSet = new Set(
        cachedShipping.map((doc) => `${doc.asin}:${doc.marketplace}`)
      );
    } catch (err) {
      // Cache pre-check is advisory — never block the enqueue path on a DB error.
      logger.warn({ err: err?.message }, 'enqueueHydrationForProducts: shipping cache pre-check failed');
    }
  }

  const candidates = [];
  for (const [productIndex, product] of products.entries()) {
    const prices = product.prices || [];
    const scrapedMarketplaces = new Set(
      prices
        .filter((price) => price.source === 'search-scrape')
        .map((price) => price.marketplace)
    );

    for (const marketplace of TRACKED_MARKETPLACES) {
      const price = prices.find((p) => p.marketplace === marketplace);

      // Cache hit: backfill the price row from the confirmed cache entry and skip enqueue.
      const cacheHit = cacheHitSet.has(`${product.asin.toUpperCase()}:${marketplace}`);
      if (cacheHit) {
        const cached = cachedShipping.find(
          (doc) => doc.asin === product.asin.toUpperCase() && doc.marketplace === marketplace
        );
        const priceRow = product.prices.find((p) => p.marketplace === marketplace);
        if (priceRow && cached) {
          priceRow.shippingPrice = cached.shippingPrice;
          priceRow.shippingPriceSource = cached.shippingPriceSource;
          priceRow.deliveryEstimate = cached.deliveryEstimate;
          priceRow.availabilityStatus = cached.availabilityStatus;
          priceRow.needsHydration = false;
        }
        continue; // skip enqueue
      }

      candidates.push({
        asin: product.asin,
        marketplace,
        price,
        product,
        productIndex,
        trafficScore: products.length <= 1
          ? 1
          : 1 - productIndex / (products.length - 1),
        priority: priorityForMarketplace(marketplace, scrapedMarketplaces),
      });
    }
  }

  let signalMap = new Map();
  try {
    if (!database) {
      try {
        database = getDatabase();
      } catch (err) {
        if (demandSignalsLoader === loadDemandSignals) throw err;
      }
    }
    signalMap = await demandSignalsLoader(database, candidates);
  } catch (err) {
    logger.warn({ err: err?.message }, 'enqueueHydrationForProducts: demand signal load failed');
  }

  const selected = rankRefreshCandidates(candidates, signalMap, { limit: maxRefreshJobs });
  for (const candidate of selected) {
    if (throttle && !shouldEnqueue(candidate.asin, candidate.marketplace)) {
      continue;
    }
    const job = {
      type: 'hydrate',
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      priority: candidate.priority,
      reason: 'search_result_demand_swr',
    };
    jobs.push(job);
    await enqueueFn(job);
    await markPendingFn(database, candidate);
  }
  return jobs;
}

async function markAdmittedRefreshPending(db, candidate) {
  let price = candidate.price;
  if (!price) {
    price = buildPendingMarketplacePrice(candidate.marketplace, candidate.asin);
    candidate.product.prices ||= [];
    candidate.product.prices.push(price);
    if (db) {
      const result = await db.collection('products').updateOne(
        {
          asin: String(candidate.asin).toUpperCase(),
          'prices.marketplace': { $ne: candidate.marketplace },
        },
        { $push: { prices: price }, $currentDate: { updatedAt: true } }
      );
      if (result.matchedCount === 0) {
        await db.collection('products').updateOne(
          { asin: String(candidate.asin).toUpperCase(), 'prices.marketplace': candidate.marketplace },
          {
            $set: {
              'prices.$.needsHydration': true,
              'prices.$.source': 'demand-swr-queued',
            },
            $currentDate: { updatedAt: true },
          }
        );
      }
    }
    return;
  }

  price.needsHydration = true;
  price.source = 'demand-swr-queued';
  if (db) {
    await db.collection('products').updateOne(
      { asin: String(candidate.asin).toUpperCase(), 'prices.marketplace': candidate.marketplace },
      {
        $set: {
          'prices.$.needsHydration': true,
          'prices.$.source': 'demand-swr-queued',
        },
        $currentDate: { updatedAt: true },
      }
    );
  }
}

function enqueuePendingHydration(products, context) {
  let enqueued = 0;
  let throttled = 0;
  return enqueueHydrationForProducts(
    products,
    async (job) => {
      enqueued += 1;
      await enqueue(job);
    },
    { throttle: true }
  )
    .then((jobs) => {
      const expected = products.length * TRACKED_MARKETPLACES.length;
      throttled = Math.max(0, expected - jobs.length);
      if (throttled > 0) {
        logger.debug({ context, enqueued, throttled }, 'Hydration enqueue partly throttled by self-DoS guard');
      }
    })
    .catch((e) => {
      logger.warn(e, `Enqueue failed (${context})`);
      return [];
    });
}

// Test-only: clear the dedupe window. NOT exported on the default router
// surface — only available to integration tests that import named exports.
export function _clearEnqueueDedupeForTests() {
  recentEnqueues.clear();
}

function ensureTrackedMarketplaces(product) {
  const prices = [...(product.prices || [])];
  // Backfill `condition` for catalog/cache rows that pre-date the field.
  // detectCondition is purely string-driven so it's safe to run on every
  // pass; we only set it when the existing value is missing or 'new' so a
  // freshly-scraped row keeps its precise condition string.
  const condition = product.condition && product.condition !== 'new'
    ? product.condition
    : detectCondition(product.canonicalTitle);
  return { ...product, condition, prices };
}

async function persistProductShells(db, products, timestamp, context) {
  for (const product of products) {
    await db.collection('products').updateOne(
      { asin: product.asin },
      {
        $setOnInsert: { ...product, createdAt: timestamp },
        $set: { updatedAt: timestamp },
      },
      { upsert: true }
    ).catch((e) => logger.warn(e, `Product persist failed (${context})`));
  }
}

/**
 * Group flat marketplace cards [{asin, marketplace, ...}] into Product objects.
 * Each unique ASIN becomes one Product; we keep the title/image from whichever
 * marketplace returned them first (DE is preferred, biggest catalog).
 */
function groupCardsIntoProducts(cards, query) {
  const byAsin = new Map();
  const marketplaceOrder = ['DE', 'IT', 'FR', 'ES'];

  // Sort cards so DE wins title/image ties
  cards.sort(
    (a, b) =>
      marketplaceOrder.indexOf(a.marketplace) - marketplaceOrder.indexOf(b.marketplace)
  );

  for (const card of cards) {
    if (!byAsin.has(card.asin)) {
      byAsin.set(card.asin, {
        asin: card.asin,
        canonicalTitle: card.title,
        canonicalImage: card.image,
        category: normalizeAmazonCategory(query) ?? 'Electronics',
        featured: false,
        // Detect refurbished / renewed / used / open-box from the title so
        // the UI can warn before the user clicks through. The field is
        // 'new' by default and only flips when a marker is found.
        condition: detectCondition(card.title),
        prices: [],
        sourceQuery: query,
        sourceRank: card.searchRank ?? 999,
        scrapedAt: new Date(),
      });
    }
    const product = byAsin.get(card.asin);
    product.sourceRank = Math.min(product.sourceRank ?? 999, card.searchRank ?? 999);
    if (!product.prices.find((p) => p.marketplace === card.marketplace)) {
      product.prices.push({
        marketplace: card.marketplace,
        basePrice: card.basePrice,
        // Search cards expose only the marketplace's listed price.
        // Real Malta shipping requires a per-product page fetch — flagged so
        // the UI can show "Item price · Malta shipping pending".
        shippingPrice: null,
        totalPrice: null,
        currency: card.currency,
        availabilityStatus: 'available',
        deliveryEstimate: null,
        affiliateUrl: `https://www.${MARKETPLACE_DOMAINS[card.marketplace]}/dp/${card.asin}?tag=${FALLBACK_TAGS[card.marketplace]}`,
        lastChecked: new Date(),
        source: 'search-scrape',
        // The listed item price is usable immediately. Malta delivery is not
        // actively being checked until demand admission creates a job.
        needsHydration: false,
      });
    }
  }

  const products = Array.from(byAsin.values()).map(ensureTrackedMarketplaces);

  return products.sort(rankProductsForQuery(query));
}

/**
 * Ranking tiers (best-first):
 *   tier 0  — at least one row has confirmed Malta shipping (shippingPrice !== null)
 *   tier 1  — at least one purchasable row but Malta shipping still pending
 *   tier 2  — only no_malta_shipping / hard_unavailable rows
 *
 * Within a tier, sort by:
 *   - cheapest delivered total (where known)
 *   - then by number of marketplaces covered (more = better)
 */
export function rankProducts(a, b) {
  const tierA = productTier(a);
  const tierB = productTier(b);
  if (tierA !== tierB) return tierA - tierB;

  const cheapestA = cheapestTotal(a);
  const cheapestB = cheapestTotal(b);
  if (cheapestA !== null && cheapestB !== null && cheapestA !== cheapestB) {
    return cheapestA - cheapestB;
  }
  if (cheapestA !== null && cheapestB === null) return -1;
  if (cheapestB !== null && cheapestA === null) return 1;

  return (b.prices?.length || 0) - (a.prices?.length || 0);
}

function normalizeTokens(value) {
  const rawTokens = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const tokens = rawTokens.filter(Boolean);
  if (rawTokens.includes('playstation') && rawTokens.includes('5') && !tokens.includes('ps5')) {
    tokens.push('ps5');
  }
  return tokens;
}

export function relevanceScore(product, query) {
  const title = String(product.canonicalTitle || '').toLowerCase();
  const titleTokenList = normalizeTokens(title);
  const normalizedTitle = titleTokenList.join(' ');
  const normalizedQuery = normalizeTokens(query).join(' ');
  const queryTokens = normalizeTokens(query);
  if (!normalizedQuery || queryTokens.length === 0) return 0;

  let score = 0;
  if (normalizedTitle === normalizedQuery) score += 1000;
  if (normalizedTitle.startsWith(normalizedQuery)) score += 500;
  if (normalizedTitle.includes(normalizedQuery)) score += 300;

  const titleTokens = new Set(titleTokenList);
  const matched = queryTokens.filter((token) => titleTokens.has(token)).length;
  score += (matched / queryTokens.length) * 200;

  if (titleTokens.has(queryTokens[0])) score += 50;

  // Position bonus: query tokens near the start of the title indicate the
  // listing is *about* the query rather than mentioning it incidentally.
  // "Apple iPhone 15" (iphone at index 1) beats "Anker iPhone Charger"
  // because the latter has accessory penalties that swamp the position bonus.
  for (const queryToken of queryTokens) {
    const idx = titleTokenList.indexOf(queryToken);
    if (idx === 0) score += 200;
    else if (idx === 1) score += 120;
    else if (idx >= 2 && idx <= 3) score += 60;
  }

  // If the user explicitly asked for an accessory ("iphone charger", "case
  // for samsung"), we lift the accessory & cross-brand penalties so those
  // results can rank where the user wants them.
  const queryWantsAccessory = queryTokens.some((t) => ACCESSORY_HINTS.includes(t));

  // Beauty-brand bypass: if the user is searching a known beauty/skincare
  // brand, accessory tokens like "case" or "cover" almost certainly refer to
  // legitimate product packaging ("ampoule case of 4", "skin protector").
  // Penalising those would bury the real product. We still apply the refurb
  // and non-product hint penalties below.
  const queryHasBeautyBrand = queryTokens.some((t) => BEAUTY_BRAND_ALLOWLIST.has(t));

  // Cross-brand penalty: accessory brands (Anker, Belkin, Spigen, …) opening
  // a title strongly signal an accessory listing. If the user didn't ask for
  // that brand and didn't ask for an accessory, drop the listing.
  const firstTitleToken = titleTokenList[0];
  if (
    firstTitleToken &&
    ACCESSORY_BRAND_PREFIXES.has(firstTitleToken) &&
    !queryTokens.includes(firstTitleToken) &&
    !queryWantsAccessory &&
    !queryHasBeautyBrand
  ) {
    score -= 600;
  }

  // Hard penalty for accessory category words ("charger", "case", "cable",
  // …) when the user didn't ask for one. Without this, every `q=iphone`
  // gets buried under iPhone-branded chargers and cases.
  if (!queryWantsAccessory && !queryHasBeautyBrand) {
    for (const hint of ACCESSORY_HINTS) {
      if (titleTokens.has(hint)) {
        score -= 800;
        break;
      }
    }
  }

  // Refurbished / used / renewed should never silently outrank new units.
  // Only allow them if the user explicitly asked.
  const queryWantsRefurb = queryTokens.some((t) => REFURB_TOKENS.includes(t));
  if (!queryWantsRefurb) {
    for (const tok of REFURB_TOKENS) {
      if (titleTokens.has(tok)) {
        score -= 600;
        break;
      }
    }
  }

  // Books / guides / manuals never satisfy intent for product queries. The
  // penalty has to be large enough to bury an otherwise top-scoring title
  // match (e.g. a guidebook whose title literally starts with the query
  // would otherwise rank near the top).
  const queryWantsBook = queryTokens.some((t) => NON_PRODUCT_HINTS.includes(t));
  if (!queryWantsBook) {
    for (const hint of NON_PRODUCT_HINTS) {
      if (titleTokens.has(hint)) {
        score -= 2000;
        break;
      }
    }
    if (product.category === 'Books') {
      score -= 2000;
    }
  }
  return score;
}

// A product has something to show the user RIGHT NOW if any marketplace row
// carries a positive base price. The catalog is ~88% unpriced "bare shells"
// (discovered ASINs the hydration backlog hasn't reached), and those rank
// above priced products on text relevance alone — so a search for "air fryer"
// surfaces 5 price-less shells while 55 priced air fryers sit unseen. For a
// price-COMPARE product, a priced result is the entire value prop, so it must
// come first.
function hasDisplayablePrice(product) {
  return (product.prices || []).some(
    (p) => typeof p.basePrice === 'number' && p.basePrice > 0
  );
}

function rankProductsForQuery(query) {
  return (a, b) => {
    // Priced products first — never bury a priced result under unpriced shells.
    const pricedA = hasDisplayablePrice(a) ? 0 : 1;
    const pricedB = hasDisplayablePrice(b) ? 0 : 1;
    if (pricedA !== pricedB) return pricedA - pricedB;

    const relevanceDiff = relevanceScore(b, query) - relevanceScore(a, query);
    if (relevanceDiff !== 0) return relevanceDiff;

    const rankA = a.sourceRank ?? 999;
    const rankB = b.sourceRank ?? 999;
    if (rankA !== rankB) return rankA - rankB;

    return rankProducts(a, b);
  };
}

function productTier(product) {
  const prices = product.prices || [];
  const purchasable = (p) =>
    (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted') &&
    p.basePrice !== null;

  // Tier 0: Confirmed Malta shipping
  if (prices.some((p) => purchasable(p) && (p.verificationTier === 'confirmed' || p.shippingPriceSource === 'confirmed'))) return 0;
  // Tier 1: Purchasable but shipping is inferred, estimated, or pending
  if (prices.some((p) => purchasable(p))) return 1;
  // Tier 2: Unavailable
  return 2;
}

function cheapestTotal(product) {
  const totals = (product.prices || [])
    .filter(
      (p) =>
        (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted') &&
        p.totalPrice !== null
    )
    .map((p) => p.totalPrice);
  return totals.length ? Math.min(...totals) : null;
}

function searchRegex(query) {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, 'i');
}

function searchPrefixRegex(query) {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}`, 'i');
}

// Amazon assigns separate ASINs per colour/storage variant. Two cards with
// titles "Apple iPhone 17 Pro 256GB" and "Apple iPhone 17 Pro 256GB - Cosmic"
// look identical to the user but render as duplicates. Group by a normalised
// title signature and keep the cheapest variant per group.
function variantSignature(product) {
  return (product.canonicalTitle || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\([^)]*\)/g, ' ')         // drop "(128GB)" etc.
    .replace(/[—–\-:].*$/, '')          // drop everything after a dash/colon
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function dedupeVariants(products) {
  const bestBySig = new Map();
  for (const p of products) {
    const sig = variantSignature(p);
    if (!sig) {
      bestBySig.set(`__asin__:${p.asin}`, p);
      continue;
    }
    const incumbent = bestBySig.get(sig);
    if (!incumbent) {
      bestBySig.set(sig, p);
      continue;
    }
    const a = cheapestTotal(p);
    const b = cheapestTotal(incumbent);
    // Prefer the variant with a known total. If both known, cheapest wins.
    // If both unknown, keep the higher-ranked incumbent (already sorted).
    if (a !== null && (b === null || a < b)) bestBySig.set(sig, p);
  }
  return [...bestBySig.values()];
}

/**
 * Drop any product whose relevance score falls below MIN_RELEVANCE_SCORE.
 * Called on every response path (cache hit, catalog, live scrape) so the
 * user never sees accessories, books, or weak partial matches regardless of
 * how the results were sourced.
 */
export function filterRelevant(products, query) {
  if (!query) return products;
  // ASIN queries are already exact DB lookups — the ASIN string will never
  // appear in a product title so relevanceScore returns 0 and would wrongly
  // filter out the matched product. Skip the relevance gate for ASIN queries.
  if (/^[A-Z0-9]{10}$/i.test(query.trim())) return products;
  return products.filter((p) => relevanceScore(p, query) >= MIN_RELEVANCE_SCORE);
}

export function pageProducts(products, offset = 0, opts = {}) {
  const pageSize = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : DEFAULT_LIMIT;
  const marketplaceMask = Array.isArray(opts.marketplaces) && opts.marketplaces.length > 0
    ? new Set(opts.marketplaces)
    : null;
  const start = Math.max(0, offset);
  const end = start + pageSize;
  const candidateProducts = marketplaceMask
    ? products.map((product) => ({
        ...product,
        prices: (product.prices || []).filter((price) => marketplaceMask.has(price.marketplace)),
      })).filter((product) => product.prices.length > 0)
    : products;
  const page = opts.normalizeForResponse
    ? candidateProducts
        .slice(start, end)
        .map((product) => normalizeProductForResponse(product))
        .filter(Boolean)
    : candidateProducts.slice(start, end);
  const hydration = hydrationStats(page);
  // hasMore only when the filtered set has more entries beyond this page.
  // We no longer offer lazy Amazon page-2 scraping (moreScrape) since the
  // relevance filter removes low-signal results — showing Amazon page 2
  // reliably introduces "lying products" (accessories, off-brand hits).
  const hasMore = candidateProducts.length > end;
  return {
    products: page,
    pagination: {
      hasMore,
      nextCursor: hasMore ? `${end}:next` : undefined,
      totalCandidates: candidateProducts.length,
      hydratedCount: hydration.hydratedCount,
      pendingCount: hydration.pendingCount,
      totalMarketplaceSlots: hydration.totalMarketplaceSlots,
      pageSize,
    },
  };
}

function hydrationStats(products) {
  let totalMarketplaceSlots = 0;
  let hydratedCount = 0;
  let pendingCount = 0;

  for (const product of products) {
    for (const price of product.prices || []) {
      totalMarketplaceSlots += 1;
      if (price.needsHydration) {
        pendingCount += 1;
      } else {
        hydratedCount += 1;
      }
    }
  }

  return { totalMarketplaceSlots, hydratedCount, pendingCount };
}

// Loose offset extractor — kept for callers (and tests) that want a numeric
// offset without strict validation. New route code should use validateCursor
// directly and reject the request on { ok: false } instead of silently
// coercing to 0.
export function parseOffsetFromQuery({ cursor, offset } = {}) {
  if (cursor !== undefined && cursor !== null && cursor !== '') {
    const parsed = parseInt(String(cursor).split(':')[0], 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  if (offset !== undefined && offset !== null && offset !== '') {
    const parsed = parseInt(String(offset), 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 0;
}

async function getCatalogMatches(db, q) {
  const { tokens, synonymsApplied, intent } = normalizeForSearch(q);
  const asinRe = searchRegex(q);

  // Build a token-AND + synonym-OR filter so "samsung tv" matches
  // "Samsung GU55 LED Fernseher" (German title) and similar non-English titles.
  const tokenFilter = buildCatalogTokenQuery(tokens, synonymsApplied);

  // Always also try an ASIN exact-match in parallel so direct ASIN lookups work.
  const asinFilter = { asin: asinRe.source.toUpperCase() };

  const dbFilter = tokens.length > 0
    ? { $or: [tokenFilter, asinFilter] }
    : { $or: [{ canonicalTitle: asinRe }, asinFilter] };

  return db
    .collection('products')
    .find(dbFilter)
    .limit(100)
    .toArray()
    .then((products) => {
      const compatible = products.filter((p) =>
        isTitleCompatibleWithIntent(p.canonicalTitle, intent)
      );
      return dedupeVariants(
        compatible.map(ensureTrackedMarketplaces).sort(rankProductsForQuery(q))
      );
    });
}

async function getFreshCachedProducts(db, q) {
  const cached = await db.collection('search_cache').findOne({ query: q.toLowerCase() });
  if (!cached || Date.now() - new Date(cached.cachedAt).getTime() >= SEARCH_CACHE_TTL_MS) {
    return null;
  }
  // Treat schema-version drift as a cache miss so the next request re-scrapes
  // from scratch (and picks up newly-tracked marketplaces like UK).
  if ((cached.version || 0) !== SEARCH_CACHE_VERSION) {
    return null;
  }

  const asins = (cached.products || []).map((p) => p.asin);
  const liveProducts = await db
    .collection('products')
    .find({ asin: { $in: asins } })
    .toArray();
  const byAsin = Object.fromEntries(liveProducts.map((p) => [p.asin, p]));

  const products = dedupeVariants(
    (cached.products || [])
      .map((p, index) => {
        const product = byAsin[p.asin] || p;
        return ensureTrackedMarketplaces({
          ...product,
          sourceRank: product.sourceRank ?? p.sourceRank ?? index,
        });
      })
      .filter(Boolean)
      .sort(rankProductsForQuery(q))
  );

  return {
    products,
    scrapedPages: cached.scrapedPages || 1,
    blockedMarketplaces: Array.isArray(cached.blockedMarketplaces) ? cached.blockedMarketplaces : [],
    failedMarketplaces: Array.isArray(cached.failedMarketplaces) ? cached.failedMarketplaces : [],
    cachedAt: new Date(cached.cachedAt),
  };
}

router.get('/suggestions', async (req, res) => {
  const queryV = validateQuery(req.query.q);
  if (!queryV.ok) return res.status(400).json({ error: queryV.error });

  const q = queryV.q.toLowerCase();

  try {
    const db = getDatabase();
    const prefix = searchPrefixRegex(q);

    const cached = await db
      .collection('search_cache')
      .find({ query: prefix })
      .sort({ cachedAt: -1 })
      .limit(5)
      .project({ query: 1, _id: 0 })
      .toArray();

    const products = cached.length < 5
      ? await db
        .collection('products')
        .find({ canonicalTitle: prefix })
        .limit(5 - cached.length)
        .project({ canonicalTitle: 1, asin: 1, _id: 0 })
        .toArray()
      : [];

    const seen = new Set();
    const suggestions = [
      ...cached.map((c) => ({ type: 'query', value: c.query })),
      ...products.map((p) => ({ type: 'product', value: p.canonicalTitle, asin: p.asin })),
    ].filter((suggestion) => {
      const key = `${suggestion.type}:${String(suggestion.value || '').toLowerCase()}:${suggestion.asin || ''}`;
      if (!suggestion.value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return res.json({ suggestions });
  } catch (error) {
    logger.error(error, 'Search suggestions error');
    return res.status(500).json({ error: 'Failed to fetch search suggestions' });
  }
});

/**
 * GET /api/search/status?q=...&cursor=...&limit=...
 *
 * Lightweight polling endpoint. Returns just hydration metrics + a
 * `lastUpdated` timestamp derived from the page's price rows. Designed so
 * the client can poll this every ~750ms instead of refetching the full
 * /api/search payload (which re-runs ranking, hits the catalog collection,
 * etc.) and only fetch the full payload when `lastUpdated` advances.
 *
 * Reads only the search_cache + products collections; never scrapes, never
 * enqueues. Returns 200 with `{ cached: false }` when there is no cache
 * entry yet (the client should fall back to a full /api/search call).
 */
export async function buildSearchStatusSnapshot(db, q, { offset, limit, marketplaces }) {
  // Try the search_cache first (fastest path), then fall back to the
  // catalog collection. Without the catalog fallback, status/stream returns
  // {cached:false} for the most common query path and the client never sees
  // lastUpdated advance — leaving the user stuck at "verifying…".
  let products;
  let scrapedPages = 1;
  const cachedHit = await getFreshCachedProducts(db, q);
  if (cachedHit) {
    products = cachedHit.products;
    scrapedPages = cachedHit.scrapedPages;
  } else {
    products = await getCatalogMatches(db, q);
    if (!products.length) {
      return { cached: false };
    }
  }

  const page = pageProducts(products, offset, {
    scrapedPages,
    limit,
    marketplaces,
    normalizeForResponse: true,
  });

  // `lastUpdated` is the most recent lastChecked across the visible page's
  // price rows. Clients compare this against the previous response; an
  // advance means a hydration landed and they should refetch the full
  // /api/search payload.
  let lastUpdated = null;
  for (const product of page.products) {
    for (const price of product.prices || []) {
      if (price.lastChecked) {
        const ts = new Date(price.lastChecked).getTime();
        if (lastUpdated === null || ts > lastUpdated) lastUpdated = ts;
      }
    }
  }

  return {
    cached: true,
    query: q,
    pendingCount: page.pagination.pendingCount ?? 0,
    hydratedCount: page.pagination.hydratedCount ?? 0,
    totalMarketplaceSlots: page.pagination.totalMarketplaceSlots ?? 0,
    lastUpdated: lastUpdated ? new Date(lastUpdated).toISOString() : null,
  };
}

function validateStatusRequest(req) {
  const queryV = validateQuery(req.query.q);
  if (!queryV.ok) return { ok: false, status: 400, error: queryV.error };
  const limitV = validateLimit(req.query.limit);
  if (!limitV.ok) return { ok: false, status: 400, error: limitV.error };
  const cursorV = validateCursor(req.query.cursor);
  if (!cursorV.ok) return { ok: false, status: 400, error: cursorV.error };
  const marketplaceV = validateMarketplaces(req.query.marketplace);
  if (!marketplaceV.ok) return { ok: false, status: 400, error: marketplaceV.error };

  return {
    ok: true,
    q: queryV.q,
    offset: cursorV.offset,
    limit: limitV.limit,
    marketplaces: marketplaceV.marketplaces,
  };
}

router.get('/status', async (req, res) => {
  const params = validateStatusRequest(req);
  if (!params.ok) return res.status(params.status).json({ error: params.error });

  try {
    const db = getDatabase();
    return res.json(await buildSearchStatusSnapshot(db, params.q, params));
  } catch (error) {
    logger.error(error, 'Search status error');
    return res.status(500).json({ error: 'Failed to fetch search status' });
  }
});

router.get('/stream', async (req, res) => {
  const params = validateStatusRequest(req);
  if (!params.ok) return res.status(params.status).json({ error: params.error });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const db = getDatabase();
  let lastSignature = null;
  let polls = 0;
  const maxPolls = 80;

  const sendEvent = (event, data = {}) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const interval = setInterval(async () => {
    try {
      polls += 1;
      if (polls > maxPolls) {
        sendEvent('timeout');
        clearInterval(interval);
        res.end();
        return;
      }

      const snapshot = await buildSearchStatusSnapshot(db, params.q, params);
      if (!snapshot.cached) return;

      const signature = `${snapshot.lastUpdated}:${snapshot.pendingCount}:${snapshot.hydratedCount}:${snapshot.totalMarketplaceSlots}`;

      if (signature !== lastSignature) {
        lastSignature = signature;
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      }

      if (snapshot.pendingCount === 0) {
        sendEvent('complete');
        clearInterval(interval);
        res.end();
      }
    } catch (err) {
      logger.warn({ err: err.message, q: params.q }, 'Search stream poll failed');
      sendEvent('error', { error: 'stream_poll_failed' });
      clearInterval(interval);
      res.end();
    }
  }, 750);

  req.on('close', () => clearInterval(interval));
});

router.get('/', searchRateLimiter, async (req, res) => {
  // Strict validation of every public query param before we touch the DB or
  // hit the live scraper. Previously a request like `/api/search?q=🎧` or
  // `?q=<script>` would happily trigger a real Amazon scrape; now those get
  // 400'd up front so junk traffic can't burn the scrape budget.
  const queryV = validateQuery(req.query.q);
  if (!queryV.ok) return res.status(400).json({ error: queryV.error });
  const limitV = validateLimit(req.query.limit);
  if (!limitV.ok) return res.status(400).json({ error: limitV.error });
  const cursorV = validateCursor(req.query.cursor);
  if (!cursorV.ok) return res.status(400).json({ error: cursorV.error });
  const marketplaceV = validateMarketplaces(req.query.marketplace);
  if (!marketplaceV.ok) return res.status(400).json({ error: marketplaceV.error });

  const q = queryV.q;
  const limit = limitV.limit;
  const offset = cursorV.offset;
  const pageOpts = { limit, marketplaces: marketplaceV.marketplaces, normalizeForResponse: true };

  try {
    const db = getDatabase();

    const fastKey = `${q.toLowerCase()}:${limit}:${offset}:${(marketplaceV.marketplaces || []).sort().join(',')}`;
    const now = Date.now();
    const fastHit = fastQueryCache.get(fastKey);
    if (fastHit && now - fastHit.timestamp < FAST_QUERY_CACHE_TTL_MS) {
      res.setHeader('X-Fast-Cache', 'HIT');
      return res.json(fastHit.data);
    }

    // 1. Search-cache lookup. Prefer the query-specific candidate cache over
    // broad catalog regex matches so pagination stays stable after hydration.
    // Cache-ahead-of-demand: every cache hit ships the wall-clock age so the
    // frontend can render "Updated N min ago · refreshing…" instead of
    // pretending the data is timeless.
    const cachedHit = await getFreshCachedProducts(db, q);
    if (cachedHit) {
      const intentFiltered = filterByQueryIntent(filterRelevant(cachedHit.products, q), q);
      const batteryFiltered = filterBatteryProducts(intentFiltered.products, q);
      const cachedLifecycle = getWorkerLifecycleConfig();
      if (cachedLifecycle.refreshWorkerEnabled && cachedLifecycle.scraperEnabled) {
        await enqueuePendingHydration(
          batteryFiltered.products.slice(offset, offset + limit),
          'cached-demand-swr'
        );
      }
      const page = pageProducts(batteryFiltered.products, offset, { scrapedPages: cachedHit.scrapedPages, ...pageOpts });
      const cacheAgeSeconds = Math.max(
        0,
        Math.floor((Date.now() - cachedHit.cachedAt.getTime()) / 1000)
      );
      recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds });
      logger.info(
        {
          q,
          offset,
          limit,
          count: page.products.length,
          hasMore: page.pagination.hasMore,
          blocked: cachedHit.blockedMarketplaces,
          failed: cachedHit.failedMarketplaces,
          cacheAgeSeconds,
        },
        'Search cache hit (live-merged)'
      );
      const allFallbackMarketplaces = [...new Set([
        ...(cachedHit.blockedMarketplaces || []),
        ...(cachedHit.failedMarketplaces || [])
      ])];
      const marketplaceLinks = allFallbackMarketplaces.length
        ? await buildFallbackLinksFor(db, q, allFallbackMarketplaces)
        : undefined;

      const responsePayload = {
        mode: 'scraped-cached',
        query: q,
        products: page.products,
        pagination: page.pagination,
        scrapedMarketplaces: cachedHit.scrapedMarketplaces || ['DE', 'IT', 'FR', 'ES'],
        blockedMarketplaces: cachedHit.blockedMarketplaces || [],
        failedMarketplaces: cachedHit.failedMarketplaces || [],
        marketplaceLinks,
        cachedAt: cachedHit.cachedAt.toISOString(),
        cacheAgeSeconds,
        filteredCount: intentFiltered.filteredCount,
      };

      if (fastQueryCache.size >= FAST_QUERY_CACHE_MAX) {
        const oldest = fastQueryCache.keys().next().value;
        if (oldest) fastQueryCache.delete(oldest);
      }
      fastQueryCache.set(fastKey, { timestamp: Date.now(), data: responsePayload });

      return res.json(responsePayload);
    }

    // 2. Local catalog match. This is still paginated; otherwise any
    // persisted hit would make "Load more" disappear for common keywords.
    const catalogProducts = await getCatalogMatches(db, q);
    if (catalogProducts.length > 0) {
      const catalogIntentFiltered = filterByQueryIntent(filterRelevant(catalogProducts, q), q);
      const catalogBatteryFiltered = filterBatteryProducts(catalogIntentFiltered.products, q);

      const catalogLifecycle = getWorkerLifecycleConfig();
      if (catalogLifecycle.scraperEnabled && catalogLifecycle.refreshWorkerEnabled) {
        await enqueuePendingHydration(
          catalogBatteryFiltered.products.slice(offset, offset + limit),
          'catalog-demand-swr'
        );
      }
      const page = pageProducts(catalogBatteryFiltered.products, offset, pageOpts);

      recordSearchOutcome({ mode: 'catalog' });
      const responsePayload = {
        mode: 'catalog',
        query: q,
        products: page.products,
        pagination: page.pagination,
        filteredCount: catalogIntentFiltered.filteredCount + catalogBatteryFiltered.filteredCount,
      };

      if (fastQueryCache.size >= FAST_QUERY_CACHE_MAX) {
        const oldest = fastQueryCache.keys().next().value;
        if (oldest) fastQueryCache.delete(oldest);
      }
      fastQueryCache.set(fastKey, { timestamp: Date.now(), data: responsePayload });

      return res.json(responsePayload);
    }

    // 3. Live scrape — gated by SCRAPER_ENABLED (P1-A in
    // docs/PUBLIC_ROUTE_DISPATCH_AUDIT.md). When the gate is closed we
    // skip the Amazon round-trip and fall through to the cache /
    // search-link fallback below; the response carries
    // X-Scraper-Disabled so callers can render a truthful state.
    const lifecycle = getWorkerLifecycleConfig();
    let scrapedProducts = [];
    let blockedMarketplaces = [];
    let failedMarketplaces = [];
    let scrapeMarketplaces = req.query.marketplace ? marketplaceV.marketplaces : ['DE', 'IT'];
    if (!lifecycle.scraperEnabled) {
      res.setHeader('X-Scraper-Disabled', '1');
    } else {
      try {
        const result = await searchAllMarketplaces(q, { marketplaces: scrapeMarketplaces });
        const { cards } = result;
        blockedMarketplaces = result.blockedMarketplaces || [];
        failedMarketplaces = result.failedMarketplaces || [];
        if (failedMarketplaces.length > 0) {
          logger.warn({ q, failed: failedMarketplaces }, 'Some marketplaces failed during live search scrape');
        }
        scrapedProducts = groupCardsIntoProducts(cards, q);
      } catch (err) {
        logger.warn({ err: err.message }, 'Scrape failed, will fall back to search links');
      }
    }

    if (scrapedProducts.length > 0) {
      const cachedAt = new Date();
      // Cache the search response for 1h (non-blocking)
      db.collection('search_cache')
        .updateOne(
          { query: q.toLowerCase() },
          {
            $set: {
              query: q.toLowerCase(),
              products: scrapedProducts,
              cachedAt,
              version: SEARCH_CACHE_VERSION,
              scrapedPages: 1,
              scrapedMarketplaces: scrapeMarketplaces,
              blockedMarketplaces,
              failedMarketplaces,
            },
          },
          { upsert: true }
        )
        .catch((e) => logger.warn(e, 'Search cache write failed'));

      // Persist all scraped products to the catalog so future queries are
      // instant AND so the worker has them to hydrate against.
      await persistProductShells(db, scrapedProducts, cachedAt, 'live');

      // Return requested page with pagination info
      const liveIntentFiltered = filterByQueryIntent(filterRelevant(scrapedProducts, q), q);
      const liveBatteryFiltered = filterBatteryProducts(liveIntentFiltered.products, q);
      if (lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled) {
        await enqueuePendingHydration(
          liveBatteryFiltered.products.slice(offset, offset + limit),
          'live-demand-swr'
        );
      } else {
        res.setHeader('X-Hydration-Disabled', '1');
      }
      const page = pageProducts(liveBatteryFiltered.products, offset, pageOpts);
      const allFallbackMarketplaces = [...new Set([...blockedMarketplaces, ...failedMarketplaces])];
      const marketplaceLinks = allFallbackMarketplaces.length
        ? await buildFallbackLinksFor(db, q, allFallbackMarketplaces)
        : undefined;

      recordSearchOutcome({ mode: 'scraped-live' });
      return res.json({
        mode: 'scraped-live',
        query: q,
        products: page.products,
        pagination: page.pagination,
        scrapedMarketplaces: scrapeMarketplaces,
        blockedMarketplaces,
        failedMarketplaces,
        marketplaceLinks,
        filteredCount: liveIntentFiltered.filteredCount + liveBatteryFiltered.filteredCount,
      });
    }

    // 4a. (S11.3) Cache fallback. If we previously had a successful scrape
    // for this query but the live scrape just failed, serve the stale
    // envelope rather than blanking the page. The user gets a banner that
    // says "Last verified N min ago — Amazon may be slow" instead of
    // empty results during a transient outage.
    const staleCached = await db
      .collection('search_cache')
      .findOne({ query: q.toLowerCase() });
    if (staleCached?.products?.length) {
      const ageMs = Date.now() - new Date(staleCached.cachedAt).getTime();
      const cacheAgeSeconds = Math.max(0, Math.floor(ageMs / 1000));
      const staleIntentFiltered = filterByQueryIntent(filterRelevant(staleCached.products, q), q);
      const staleBatteryFiltered = filterBatteryProducts(staleIntentFiltered.products, q);
      const stalePage = pageProducts(staleBatteryFiltered.products, offset, { scrapedPages: staleCached.scrapedPages || 1, ...pageOpts });
      recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds });
      logger.warn(
        { q, cacheAgeSeconds },
        'Search live-scrape failed; serving stale cache (S11.3 fallback)'
      );
      return res.json({
        mode: 'scraped-cached',
        query: q,
        products: stalePage.products,
        pagination: stalePage.pagination,
        scrapedMarketplaces: Array.isArray(staleCached.scrapedMarketplaces) ? staleCached.scrapedMarketplaces : ['DE', 'IT', 'FR', 'ES'],
        blockedMarketplaces: Array.isArray(staleCached.blockedMarketplaces) ? staleCached.blockedMarketplaces : [],
        failedMarketplaces: Array.isArray(staleCached.failedMarketplaces) ? staleCached.failedMarketplaces : [],
        cachedAt: new Date(staleCached.cachedAt).toISOString(),
        cacheAgeSeconds,
        // Tells the client to render the "Amazon may be slow" banner.
        degraded: true,
        fallbackReason: 'live_scrape_failed_stale_cache',
        filteredCount: staleIntentFiltered.filteredCount,
      });
    }

    // 4b. Full fallback — no scrape, no cache. Surface affiliate-search
    // links for all marketplaces so the click still earns and the user
    // still has something to click instead of an empty page.
    const links = await buildFallbackLinksFor(db, q, ['DE', 'IT', 'FR', 'ES']);

    // Log the search miss — this is the signal we use to grow the catalog.
    // Users searching for products we don't have tells us exactly what to crawl next.
    db.collection('search_misses')
      .updateOne(
        { query: q.toLowerCase() },
        {
          $set: { query: q.toLowerCase() },
          $inc: { missCount: 1 },
          $currentDate: { lastMissedAt: true },
        },
        { upsert: true }
      )
      .catch((e) => logger.warn(e, 'Search miss logging failed'));

    logger.info({ q }, 'Search returned no results — logged as catalog miss');

    recordSearchOutcome({ mode: 'amazon-search' });
    res.json({
      mode: 'amazon-search',
      query: q,
      products: [],
      marketplaceLinks: links,
    });
  } catch (error) {
    logger.error(error, 'Search error');
    res.status(500).json({ error: 'Search failed' });
  }
});

/**
 * Expand candidates endpoint for pagination.
 * Returns next batch of results with cursor for further pagination.
 */
router.get('/expand', searchRateLimiter, async (req, res) => {
  // Gate is computed once per handler so every dispatch decision
  // below answers from the same lifecycle snapshot. P1-B / P2 in
  // docs/PUBLIC_ROUTE_DISPATCH_AUDIT.md.
  const lifecycle = getWorkerLifecycleConfig();
  // Same strict validation as /api/search. /expand is required to receive a
  // cursor — without one we have nothing to advance past.
  const queryV = validateQuery(req.query.q);
  if (!queryV.ok) return res.status(400).json({ error: queryV.error });
  if (req.query.cursor === undefined || req.query.cursor === '') {
    return res.status(400).json({ error: 'cursor is required' });
  }
  const cursorV = validateCursor(req.query.cursor);
  if (!cursorV.ok) return res.status(400).json({ error: cursorV.error });
  const limitV = validateLimit(req.query.limit);
  if (!limitV.ok) return res.status(400).json({ error: limitV.error });
  const marketplaceV = validateMarketplaces(req.query.marketplace);
  if (!marketplaceV.ok) return res.status(400).json({ error: marketplaceV.error });

  const q = queryV.q;
  const offset = cursorV.offset;
  const limit = limitV.limit;
  const pageOpts = { limit, marketplaces: marketplaceV.marketplaces, normalizeForResponse: true };

  try {
    const db = getDatabase();

    const cachedHit = await getFreshCachedProducts(db, q);
    if (cachedHit) {
      let { products, scrapedPages } = cachedHit;

      // Lazy rabbit-hole: if we're at/past the end of what we've scraped so
      // far AND we still have Amazon pages we haven't touched, scrape the
      // next one and merge it into the cache. Keeps "Load more" alive for
      // queries with long accessory tails (AirPods, iPhone, etc.).
      if (
        offset >= products.length &&
        scrapedPages < MAX_AMAZON_SCRAPE_PAGES &&
        lifecycle.scraperEnabled
      ) {
        try {
          const nextPage = scrapedPages + 1;
          const { cards, failedMarketplaces = [] } = await searchAllMarketplaces(q, {
            page: nextPage,
            marketplaces: marketplaceV.marketplaces,
          });
          if (failedMarketplaces.length > 0) {
            logger.warn({ q, page: nextPage, failed: failedMarketplaces }, 'Some marketplaces failed during lazy expand scrape');
          }
          const newGroups = groupCardsIntoProducts(cards, q);

          // Dedupe by ASIN — long-tail pages often re-surface earlier hits.
          const existingAsins = new Set(products.map((p) => p.asin));
          const additions = newGroups.filter((p) => !existingAsins.has(p.asin));

          if (additions.length > 0) {
            // Persist the additional products so future hits are instant.
            const cachedAt = new Date();
            await persistProductShells(db, additions, cachedAt, 'expand');
            if (lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled) {
              enqueuePendingHydration(additions, 'expand');
            } else {
              res.setHeader('X-Hydration-Disabled', '1');
            }

            const merged = [...cachedHit.products, ...additions];
            db.collection('search_cache')
              .updateOne(
                { query: q.toLowerCase() },
                { $set: { products: merged, scrapedPages: nextPage } }
              )
              .catch((e) => logger.warn(e, 'Search cache update failed (expand)'));

            // Re-rank with the new entries appended so order stays stable.
            products = merged
              .map(ensureTrackedMarketplaces)
              .sort(rankProductsForQuery(q));
            scrapedPages = nextPage;
          } else {
            // Page returned only duplicates — still bump scrapedPages so we
            // try a fresh page next time instead of refetching the same one.
            db.collection('search_cache')
              .updateOne({ query: q.toLowerCase() }, { $set: { scrapedPages: nextPage } })
              .catch((e) => logger.warn(e, 'Search cache update failed (expand-empty)'));
            scrapedPages = nextPage;
          }
        } catch (err) {
          logger.warn({ err: err.message, q }, 'Lazy expand scrape failed');
        }
      }

      const page = pageProducts(filterRelevant(products, q), offset, { scrapedPages, ...pageOpts });

      const allFallbackMarketplaces = [...new Set([
        ...(cachedHit.blockedMarketplaces || []),
        ...(cachedHit.failedMarketplaces || [])
      ])];
      const marketplaceLinks = allFallbackMarketplaces.length
        ? await buildFallbackLinksFor(db, q, allFallbackMarketplaces)
        : undefined;

      logger.info(
        {
          q,
          offset,
          count: page.products.length,
          hasMore: page.pagination.hasMore,
          scrapedPages,
          blocked: cachedHit.blockedMarketplaces,
          failed: cachedHit.failedMarketplaces,
        },
        'Search expand (cached)'
      );

      return res.json({
        mode: 'scraped-cached',
        query: q,
        products: page.products,
        pagination: page.pagination,
        scrapedMarketplaces: cachedHit.scrapedMarketplaces || ['DE', 'IT', 'FR', 'ES'],
        blockedMarketplaces: cachedHit.blockedMarketplaces || [],
        failedMarketplaces: cachedHit.failedMarketplaces || [],
        marketplaceLinks,
      });
    }

    let catalogProducts = await getCatalogMatches(db, q);

    // Lazy rabbit-hole on the catalog path too. If the user has scrolled past
    // everything we have stored, scrape the next Amazon page across all 4
    // marketplaces and persist anything new. Mirrors the cache-path behaviour
    // so "Load more" works regardless of which pipeline served the first page.
    if (
      catalogProducts.length > 0 &&
      offset >= catalogProducts.length &&
      lifecycle.scraperEnabled
    ) {
      try {
        // We don't track scrapedPages on the catalog path, so derive a sensible
        // next page from how many products the user has already paged through.
        const inferredPage = Math.min(
          MAX_AMAZON_SCRAPE_PAGES,
          Math.floor(offset / SEARCH_PAGE_SIZE) + 1
        );
        const { cards, failedMarketplaces = [] } = await searchAllMarketplaces(q, {
          page: inferredPage,
          marketplaces: marketplaceV.marketplaces,
        });
        if (failedMarketplaces.length > 0) {
          logger.warn({ q, page: inferredPage, failed: failedMarketplaces }, 'Some marketplaces failed during catalog expand scrape');
        }
        const newGroups = groupCardsIntoProducts(cards, q);
        const existingAsins = new Set(catalogProducts.map((p) => p.asin));
        const additions = newGroups.filter((p) => !existingAsins.has(p.asin));

        if (additions.length > 0) {
          const cachedAt = new Date();
          await persistProductShells(db, additions, cachedAt, 'expand-catalog');
          if (lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled) {
            enqueuePendingHydration(additions, 'expand-catalog');
          } else {
            res.setHeader('X-Hydration-Disabled', '1');
          }
          catalogProducts = [...catalogProducts, ...additions]
            .map(ensureTrackedMarketplaces)
            .sort(rankProductsForQuery(q));
        }
      } catch (err) {
        logger.warn({ err: err.message, q }, 'Catalog expand scrape failed');
      }
    }

    if (catalogProducts.length > 0) {
      const page = pageProducts(catalogProducts, offset, pageOpts);
      logger.info(
        { q, offset, limit, count: page.products.length, hasMore: page.pagination.hasMore },
        'Search expand (catalog)'
      );
      return res.json({
        mode: 'catalog',
        query: q,
        products: page.products,
        pagination: page.pagination,
      });
    }

    logger.info({ q, offset }, 'Search expand (no cache/catalog, returning empty)');
    res.json({
      mode: 'empty',
      query: q,
      products: [],
      pagination: {
        hasMore: false,
        hydratedCount: 0,
        pendingCount: 0,
        totalMarketplaceSlots: 0,
      },
    });
  } catch (error) {
    logger.error(error, 'Search expand error');
    res.status(500).json({ error: 'Search expand failed' });
  }
});

/**
 * Force-refresh the search_cache for one query. Used by the background
 * refresh worker — runs the same scrape → group → upsert pipeline that a
 * cold live request would, but skips the response-shaping work and never
 * touches Express. Returns a small status object the caller can log.
 *
 * Trust contract: writes the cache atomically (one $set) so a partial
 * failure leaves the prior envelope intact. If the scrape returns zero
 * products we don't blank the cache — keeping stale data is better than
 * showing nothing while Amazon is having a bad five minutes.
 *
 * @param {string} rawQuery
 * @returns {Promise<{ ok: boolean, query: string, productCount: number,
 *                     blockedMarketplaces: string[], skipped?: string,
 *                     error?: string }>}
 */
const ALL_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const VALID_REFRESH_MARKETPLACES = new Set(ALL_MARKETPLACES);

export async function refreshSearchCacheFor(rawQuery, options = {}) {
  const v = validateQuery(rawQuery);
  if (!v.ok) return { ok: false, query: String(rawQuery), productCount: 0, blockedMarketplaces: [], error: v.error };
  const q = v.q;
  const db = getDatabase();

  // Marketplace filter — defensively cleaned. An empty list after filtering
  // means "scrape nothing" which would be a silent no-op, so fall back to
  // the broad set rather than mark a meaningless refresh.
  const requestedMarketplaces = Array.isArray(options.marketplaces)
    ? options.marketplaces.filter((m) => VALID_REFRESH_MARKETPLACES.has(m))
    : ALL_MARKETPLACES;
  const marketplaces =
    requestedMarketplaces.length === 0 ? ALL_MARKETPLACES : requestedMarketplaces;

  let scrapedProducts = [];
  let blockedMarketplaces = [];
  let failedMarketplaces = [];
  try {
    const result = await searchAllMarketplaces(q, marketplaces);
    const { cards } = result;
    blockedMarketplaces = result.blockedMarketplaces || [];
    failedMarketplaces = result.failedMarketplaces || [];
    if (failedMarketplaces.length > 0) {
      logger.warn({ q, failed: failedMarketplaces }, 'Some marketplaces failed during search refresh');
    }
    scrapedProducts = groupCardsIntoProducts(cards, q);
  } catch (err) {
    return { ok: false, query: q, productCount: 0, blockedMarketplaces, failedMarketplaces, error: err.message };
  }

  // Don't blank a working cache when the scrape comes back empty — that
  // would turn a transient Amazon hiccup into a "no results" experience
  // for users who'd otherwise have seen the prior fresh-enough envelope.
  if (scrapedProducts.length === 0) {
    return { ok: false, query: q, productCount: 0, blockedMarketplaces, failedMarketplaces, skipped: 'empty-scrape' };
  }

  const cachedAt = new Date();
  await db.collection('search_cache').updateOne(
    { query: q.toLowerCase() },
    {
      $set: {
        query: q.toLowerCase(),
        products: scrapedProducts,
        cachedAt,
        version: SEARCH_CACHE_VERSION,
        scrapedPages: 1,
        blockedMarketplaces,
        failedMarketplaces,
      },
    },
    { upsert: true }
  );

  await persistProductShells(db, scrapedProducts, cachedAt, 'worker');

  enqueuePendingHydration(scrapedProducts, 'worker');

  return {
    ok: true,
    query: q,
    productCount: scrapedProducts.length,
    blockedMarketplaces,
    failedMarketplaces,
    marketplacesRefreshed: marketplaces,
  };
}

// ── Hot queries (public) ──────────────────────────────────────────────────────
//
// GET /api/search/hot-queries
// Returns top 6 queries from hot_queries collection by score desc.

router.get('/hot-queries', async (_req, res) => {
  try {
    const db = await getDatabase();
    const docs = await db.collection('hot_queries').find({}).sort({ score: -1 }).limit(6).toArray();
    res.json({ queries: docs.map((d) => d.query) });
  } catch {
    res.json({ queries: [] });
  }
});

// ── Debug route (admin only) ─────────────────────────────────────────────────
//
// GET /api/search/debug?q=samsung+tv
// Returns normalization pipeline output + catalog match count so engineers can
// diagnose zero-result queries without touching production data.

router.get('/debug', requireAdmin, async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) {
    return res.status(400).json({ error: 'q is required' });
  }

  const db = await getDatabase();
  const pipelineResult = normalizeForSearch(q);
  const { tokens, synonymsApplied, intent, intentConfidence } = pipelineResult;

  const tokenFilter = buildCatalogTokenQuery(tokens, synonymsApplied);
  const asinRe = searchRegex(q);
  const asinFilter = { asin: asinRe.source.toUpperCase() };
  const dbFilter = tokens.length > 0
    ? { $or: [tokenFilter, asinFilter] }
    : { $or: [{ canonicalTitle: asinRe }, asinFilter] };

  const rawMatches = await db.collection('products').find(dbFilter).limit(100).toArray();
  const compatibleMatches = rawMatches.filter((p) =>
    isTitleCompatibleWithIntent(p.canonicalTitle, intent)
  );

  const cacheEntry = await db.collection('search_cache').findOne({ query: q.toLowerCase() });

  res.json({
    query: q,
    normalized: pipelineResult.normalized,
    tokens,
    expandedTokens: pipelineResult.expandedTokens,
    intent,
    intentConfidence,
    synonymsApplied,
    catalogMatches: {
      raw: rawMatches.length,
      afterIntentFilter: compatibleMatches.length,
      titles: compatibleMatches.slice(0, 10).map((p) => p.canonicalTitle),
    },
    cache: cacheEntry
      ? { hit: true, cachedAt: cacheEntry.cachedAt, version: cacheEntry.version, productCount: (cacheEntry.products || []).length }
      : { hit: false },
  });
});

export default router;
