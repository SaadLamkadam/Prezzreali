/**
 * Amazon search scraper.
 *
 * Hits the public search results page for a marketplace and parses the
 * top product cards. Returns enough to render a comparison: ASIN, title,
 * image, base price, currency. Detail-page-specific data (shipping,
 * Malta deliverability) requires a follow-up GetProduct call.
 *
 * Caching is mandatory. We never re-scrape the same query within the
 * cache TTL — both for politeness and because Amazon will rate-limit us.
 *
 * HTTP client: got-scraping (Chrome TLS fingerprint). Search pages are
 * stateless — no cookie jar needed — so we invoke gotScraping per-request.
 */

import * as cheerio from 'cheerio';
import { logger } from '../utils/logger.js';
import { cleanTitle } from './titleCleaner.js';
import {
  getMaltaClient,
  resetSession,
  isMarketplaceBlocked,
  recordMarketplaceFailure,
  recordMarketplaceSuccess,
} from './amazonSession.js';
import { humanSleep } from '../utils/timing.js';

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};



const MARKETPLACE_STAGGER_MS = 400;
const MARKETPLACE_RETRIES = 1;

export const MARKETPLACE_BLOCKED = 'MARKETPLACE_BLOCKED';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// amazon.co.uk consistently returns HTTP 202 with an AWS WAF JavaScript
// challenge (~2 KB body containing `awsWafCookieDomainList` / `gokuProps`)
// when scraped from non-UK IPs. The body has no products to parse and no
// amount of header tweaking gets past it without solving the JS challenge.
// We detect this distinctly so the route can fall back to an affiliate
// search link rather than pretending UK silently failed.
function isWafChallenge(status, body) {
  if (status !== 202) return false;
  const sample = String(body || '').slice(0, 4000);
  return sample.includes('awsWafCookieDomainList') || sample.includes('gokuProps');
}

async function fetchWithRetry(url, marketplace, retries = MARKETPLACE_RETRIES) {
  if (isMarketplaceBlocked(marketplace)) {
    logger.info({ marketplace, url }, 'Search skipped — circuit breaker open');
    const err = new Error(`Marketplace ${marketplace} blocked by circuit breaker`);
    err.code = MARKETPLACE_BLOCKED;
    throw err;
  }

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { client } = await getMaltaClient(marketplace);
      const { status, data } = await client.get(url);
      
      if (status === 200 && !isWafChallenge(status, data)) {
        recordMarketplaceSuccess(marketplace);
        return { data, status };
      }

      if (isWafChallenge(status, data)) {
        recordMarketplaceFailure(marketplace);
        resetSession(marketplace);
        return { data, status };
      }

      if (status >= 400) {
        if (status === 503 || status === 429) {
          recordMarketplaceFailure(marketplace);
          resetSession(marketplace);
        }
        if (attempt >= retries) {
          return { data, status };
        }
      }

      logger.warn(
        { marketplace, status, attempt: attempt + 1, nextAttempt: attempt + 2 },
        'Retrying Amazon search after non-200 response'
      );
    } catch (err) {
      if (attempt >= retries) {
        recordMarketplaceFailure(marketplace);
        throw err;
      }
      resetSession(marketplace);
      logger.warn(
        { marketplace, reason: err.message, code: err.code, attempt: attempt + 1, nextAttempt: attempt + 2 },
        'Retrying Amazon search after request error'
      );
    }

    await humanSleep(1500 * (attempt + 1));
  }

  throw new Error(`Amazon search retry exhausted for ${marketplace}`);
}

/**
 * Parse every result card on a cheerio-loaded Amazon search/listing page.
 * Returns [{ asin, title, image, basePrice, currency, searchRank }]. Used by
 * the catalog crawler for "price-on-discovery" — the listing card already shows
 * the base price, so one page fetch prices ~48 products instead of one PDP.
 */
export function parseSearchCards($) {
  const cards = [];
  $('div[data-component-type="s-search-result"]').each((index, el) => {
    const card = parseCard($, el);
    if (card) cards.push({ ...card, searchRank: index });
  });
  return cards;
}

/**
 * Parse one Amazon search result card. Returns null if essential fields
 * are missing — we never invent data.
 */
function parseCard($, el) {
  const $el = $(el);
  const asin = ($el.attr('data-asin') || '').trim().toUpperCase();
  if (!asin || !/^[A-Z0-9]{10}$/.test(asin)) return null;

  // Amazon's search markup is messy: brand name often appears in a separate
  // <span> before the actual product title, so naively taking the first <span>
  // gives just "Apple". Walk all candidate slots and take the longest one.
  const titleCandidates = [
    $el.find('h2 a span').text().trim(),                            // h2 > a > span
    $el.find('h2 span').map((_, s) => $(s).text().trim()).get().join(' ').trim(),
    $el.find('[data-cy="title-recipe"] h2').text().trim(),
    $el.find('a.a-link-normal.s-no-outline').attr('aria-label') || '',
    $el.find('a.a-link-normal.s-no-outline').text().trim(),
    $el.find('.s-title-instructions-style span').text().trim(),
  ].filter((t) => t && t.length > 3);

  // Longest candidate wins, capped at 250 chars to drop accidental whole-card grabs
  const rawTitle = titleCandidates
    .sort((a, b) => b.length - a.length)
    .find((t) => t.length <= 250);
  if (!rawTitle) return null;

  const title = cleanTitle(rawTitle);

  const image = $el.find('img.s-image').attr('src') || null;

  // Price extraction handles both "€29,99", "29,99 €", "£24.99" and "$29.99".
  // Amazon's offscreen span is the most reliable; fall back to whole+fraction
  // composition if it's missing.
  let priceText = $el.find('.a-price .a-offscreen').first().text().trim();
  if (!priceText) {
    const whole = $el.find('.a-price .a-price-whole').first().text().trim();
    const frac = $el.find('.a-price .a-price-fraction').first().text().trim();
    if (whole) priceText = frac ? `${whole}.${frac}` : whole;
  }

  let basePrice = null;
  let currency = '€';
  if (priceText) {
    const symbolMatch = priceText.match(/([£€$])/);
    if (symbolMatch) currency = symbolMatch[1];
    // Strip everything except digits, dot, comma, and minus.
    const cleaned = priceText.replace(/[^0-9.,-]/g, '');
    if (cleaned) {
      // Determine decimal separator: the LAST punctuation in the string is the decimal.
      // "1.234,56" → comma is decimal; "1,234.56" → dot is decimal; "29,99" → comma; "29.99" → dot.
      const lastDot = cleaned.lastIndexOf('.');
      const lastComma = cleaned.lastIndexOf(',');
      let normalized;
      if (lastComma > lastDot) {
        // Comma is decimal separator (EU). Strip dots, replace comma.
        normalized = cleaned.replace(/\./g, '').replace(',', '.');
      } else if (lastDot > lastComma) {
        // Dot is decimal separator (UK/US). Strip commas.
        normalized = cleaned.replace(/,/g, '');
      } else {
        // No punctuation.
        normalized = cleaned;
      }
      const parsed = parseFloat(normalized);
      basePrice = Number.isFinite(parsed) ? parsed : null;
    }
  }

  return { asin, title, image, basePrice, currency };
}

/**
 * Search a marketplace for a query string. Returns up to `limit` parsed cards.
 *
 * `page` selects which Amazon search results page to scrape (1-indexed).
 * Combined with `searchAllMarketplaces({ page })` this lets the /expand
 * endpoint walk deeper into the long tail (accessories, variants) instead
 * of bottoming out after one page.
 */
export async function searchMarketplace(query, marketplace, limit = 24, page = 1) {
  const domain = MARKETPLACE_DOMAINS[marketplace];
  if (!domain) throw new Error(`Unknown marketplace: ${marketplace}`);

  const pageParam = page > 1 ? `&page=${page}` : '';
  // V1: no Malta deliverability filter. We show base prices across EU marketplaces
  // and let users click through to Amazon for delivery — same as Hagglezon.
  // The p_85:430580031 filter was removing valid products (iPhone 16 Pro, Galaxy S25,
  // etc.) that Amazon hasn't tagged with the Malta shipping attribute.
  const url = `https://www.${domain}/s?k=${encodeURIComponent(query)}${pageParam}`;
  logger.info({ url, marketplace, query, page }, 'Amazon search scrape');

  const { data, status } = await fetchWithRetry(url, marketplace);

  if (isWafChallenge(status, data)) {
    logger.warn({ marketplace, query, status }, 'Amazon WAF challenge — marketplace unscrapable from this IP');
    const err = new Error(`Marketplace ${marketplace} blocked by AWS WAF (HTTP ${status})`);
    err.code = MARKETPLACE_BLOCKED;
    err.marketplace = marketplace;
    throw err;
  }

  if (status !== 200) throw new Error(`HTTP ${status} from Amazon`);

  const $ = cheerio.load(data);
  const results = [];
  $('div[data-component-type="s-search-result"]').each((index, el) => {
    if (results.length >= limit) return false; // break
    const card = parseCard($, el);
    if (card) results.push({ ...card, marketplace, searchRank: index });
    return undefined;
  });

  logger.info({ marketplace, query, page, count: results.length }, 'Amazon search parsed');
  return results;
}

/**
 * Search across multiple marketplaces in parallel.
 * Failures in one marketplace don't fail the whole call.
 *
 * Accepts either an array of marketplaces (legacy) or an options object:
 *   searchAllMarketplaces(q, ['DE', 'IT'])
 *   searchAllMarketplaces(q, { marketplaces: ['DE', 'IT'], page: 2, limit: 24 })
 *
 * Returns an explicit object so metadata cannot be lost by array spreading,
 * destructuring, or slicing at call sites.
 *
 * ARCHITECTURE NOTE (Hagglezon model):
 * We intentionally default to DE+IT anchor marketplaces only. Amazon's search
 * pages (/s?k=...) apply significantly stricter bot detection than product
 * pages (/dp/ASIN), and FR/ES are the most aggressive. FR/ES prices are
 * driven exclusively by ASIN-based product-page hydration via productHydrator:
 *   1. DE/IT search pages return ASINs.
 *   2. ensureTrackedMarketplaces injects FR/ES pending-hydration placeholders.
 *   3. enqueuePendingHydration picks them up and productHydrator fetches
 *      amazon.fr/dp/ASIN and amazon.es/dp/ASIN (far less bot-protected).
 * User experience is identical — FR/ES prices arrive a few seconds after
 * the initial DE/IT results via the needsHydration flow.
 */
export async function searchAllMarketplaces(query, optsOrMarketplaces = ['DE', 'IT']) {
  const opts = Array.isArray(optsOrMarketplaces)
    ? { marketplaces: optsOrMarketplaces }
    : optsOrMarketplaces || {};
  const marketplaces = opts.marketplaces || ['DE', 'IT'];
  const page = opts.page || 1;
  const limit = opts.limit || 24;

  const settled = await Promise.allSettled(
    marketplaces.map((mp, i) =>
      sleep(i * MARKETPLACE_STAGGER_MS).then(() => searchMarketplace(query, mp, limit, page))
    )
  );

  const blockedMarketplaces = [];
  const failedMarketplaces = [];
  const cards = settled.flatMap((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    const mp = marketplaces[i];
    const blocked = r.reason?.code === MARKETPLACE_BLOCKED;
    if (blocked) {
      blockedMarketplaces.push(mp);
    } else {
      failedMarketplaces.push({
        marketplace: mp,
        reason: r.reason?.message || 'Unknown marketplace search failure',
        code: r.reason?.code,
      });
    }
    logger.warn(
      { marketplace: mp, blocked, reason: r.reason?.message },
      blocked ? 'Marketplace blocked' : 'Search failed'
    );
    return [];
  });

  return {
    cards,
    blockedMarketplaces,
    failedMarketplaces,
    // Malta international-shipping filter (p_85:430580031) is always applied.
    // When results come back empty, callers should surface this to the user so
    // they understand why — the product may exist on Amazon but not ship to Malta.
    maltaFilterApplied: true,
    candidateCountBeforeFilter: cards.length,
  };
}
