/**
 * Amazon sitemap parser.
 *
 * Amazon publishes public sitemaps at `https://www.amazon.{tld}/sitemap-br-sitemap_index.xml`.
 * Each sitemap entry has a <lastmod> timestamp that bumps when the linked
 * page changes — including price updates. Polling sitemaps is HTTP-spec
 * compliant, costs us no detection risk, and tells us which ASINs actually
 * changed without scraping.
 *
 * This module is the parser. It exports pure functions over XML strings;
 * the watcher that actually polls Amazon lives in workers/sitemapWatcher.js.
 *
 * What this does NOT do:
 *   - Fetch URLs (caller's job — see sitemapWatcher.js)
 *   - Decide which ASINs are tracked (caller filters against catalog)
 *   - Enqueue refreshes (caller's job — see priorityRefreshQueue.js)
 */

import * as cheerio from 'cheerio';

/**
 * Parse a <sitemapindex> XML document and return the list of child sitemap
 * URLs. Returns an empty array on parse failure or unexpected structure —
 * never throws.
 *
 * @param {string} xml
 * @returns {Array<{ loc: string, lastmod: string|null }>}
 */
export function parseSitemapIndex(xml) {
  if (typeof xml !== 'string' || xml.length === 0) return [];
  try {
    const $ = cheerio.load(xml, { xmlMode: true });
    const entries = [];
    $('sitemapindex > sitemap').each((_, el) => {
      const $el = $(el);
      const loc = $el.find('loc').first().text().trim();
      const lastmod = $el.find('lastmod').first().text().trim() || null;
      if (loc) entries.push({ loc, lastmod });
    });
    return entries;
  } catch {
    return [];
  }
}

/**
 * Parse a <urlset> child sitemap and return the list of (url, lastmod)
 * entries. Returns an empty array on parse failure — never throws.
 *
 * @param {string} xml
 * @returns {Array<{ loc: string, lastmod: string|null }>}
 */
export function parseSitemapUrlset(xml) {
  if (typeof xml !== 'string' || xml.length === 0) return [];
  try {
    const $ = cheerio.load(xml, { xmlMode: true });
    const entries = [];
    $('urlset > url').each((_, el) => {
      const $el = $(el);
      const loc = $el.find('loc').first().text().trim();
      const lastmod = $el.find('lastmod').first().text().trim() || null;
      if (loc) entries.push({ loc, lastmod });
    });
    return entries;
  } catch {
    return [];
  }
}

// ASIN pattern: 10 chars, starts with B0 + 8 alphanumeric (Amazon's actual
// ASIN spec is broader, but our catalog is all-B0 and we don't want to enqueue
// non-product URLs like /sellercentral/ or /help/).
const ASIN_RE = /\b(B0[A-Z0-9]{8})\b/;

/**
 * Extract an ASIN from a product URL. Returns null when no ASIN is present
 * (e.g. browse-node or help-page URLs).
 *
 * Recognized shapes:
 *   /dp/B0XXXXXXXX
 *   /dp/B0XXXXXXXX/...
 *   /gp/product/B0XXXXXXXX
 *   /<seo-slug>/dp/B0XXXXXXXX
 *   /<seo-slug>/dp/B0XXXXXXXX/...
 *
 * @param {string} url
 * @returns {string|null}
 */
export function extractAsinFromUrl(url) {
  if (typeof url !== 'string' || url.length === 0) return null;
  // Require the URL to look like a product page — both /dp/ and /gp/product/
  // patterns. Reject ASIN-shaped strings that appear in non-product URLs
  // (e.g. ad tracking params) to avoid false positives.
  if (!/\/(dp|gp\/product)\//.test(url)) return null;
  const m = url.match(ASIN_RE);
  return m ? m[1] : null;
}

/**
 * Marketplace inference from a sitemap URL. Maps Amazon's TLDs to our
 * canonical marketplace codes. Returns null for unknown domains so the
 * caller can skip non-EU sitemaps cleanly.
 *
 * @param {string} url
 * @returns {'DE'|'IT'|'FR'|'ES'|'UK'|null}
 */
export function marketplaceFromSitemapUrl(url) {
  if (typeof url !== 'string') return null;
  if (/amazon\.de\//.test(url)) return 'DE';
  if (/amazon\.it\//.test(url)) return 'IT';
  if (/amazon\.fr\//.test(url)) return 'FR';
  if (/amazon\.es\//.test(url)) return 'ES';
  if (/amazon\.co\.uk\//.test(url)) return 'UK';
  return null;
}
