/**
 * Programmatic SEO long-tail pages — `/cheapest-amazon-for-{slug}-in-malta`.
 *
 * Strategic note: this is the discovery moat. Every ASIN we track gets a
 * server-rendered landing page with proper OG/meta and a real price
 * comparison baked into the HTML. Crawlers index the live data; users
 * who land here from Google see results without an SPA round-trip and
 * convert via affiliate links.
 *
 * The pages are pure-backend HTML (no SPA hydration). Less surface area
 * than a JS-rendered alternative — and we want crawlers to read prices
 * the same way users do, which means full HTML, not "loading…".
 *
 * Slug format: `<slugified-title>-<ASIN>-in-malta`. The ASIN is the
 * canonical key; the title slug is purely for human-readable URLs and
 * SEO keyword density.
 */

import express from 'express';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';
import { AFFILIATE_TAGS } from '../config/affiliate.js';

const router = express.Router();

const SITE_URL = process.env.SITE_URL || 'https://prezzreali.mt';

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

const ASIN_RX = /([A-Z0-9]{10})/;
const SLUG_PATH_RX = /^\/cheapest-amazon-for-(.+)-in-malta\/?$/i;

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}

function htmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMoney(n, currency) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  return `${currency || '€'}${n.toFixed(2)}`;
}

/**
 * Extract the ASIN from a slug like `kindle-paperwhite-B0CFPWLGF2`.
 * Pure function — exported for tests.
 */
export function parseSlug(slug) {
  if (typeof slug !== 'string') return null;
  const trimmed = slug.trim().slice(0, 200);
  // Match either `<title>-<ASIN>` or a bare `<ASIN>`. The leading
  // hyphen is optional so `/cheapest-amazon-for-B0CFPWLGF2-in-malta`
  // (no title) parses cleanly.
  const match = trimmed.match(/(?:^|-)([A-Z0-9]{10})$/i);
  if (!match) return null;
  const asin = match[1].toUpperCase();
  // Only true Amazon ASINs — start with 'B' or are pure digits — are
  // valid keys here. Filters out coincidental 10-char strings from
  // a typo'd URL.
  if (!/^B[A-Z0-9]{9}$|^[0-9]{10}$/.test(asin)) return null;
  // titleSlug is whatever precedes the (optional) leading hyphen
  // before the ASIN. Strip the trailing hyphen if it was matched.
  const before = trimmed.slice(0, match.index);
  const titleSlug = before.endsWith('-') ? before.slice(0, -1) : before;
  return { asin, titleSlug };
}

function renderPage({ product, cheapest, ranked, canonicalUrl }) {
  const title = product.canonicalTitle || `Amazon ${product.asin}`;
  const pageTitle = `${title} — Cheapest Amazon EU for Malta delivery`;
  const description = cheapest
    ? `Cheapest delivered to Malta: ${fmtMoney(cheapest.totalPrice, cheapest.currency)} on Amazon ${cheapest.marketplace}. Compared with DE / IT / FR / ES.`
    : `Compare ${title} on Amazon DE / IT / FR / ES, ranked by total delivered cost to Malta.`;

  const ogImage = product.canonicalImage || `${SITE_URL}/icon-512.png`;

  const rows = ranked.map((p) => {
    const url = MARKETPLACE_DOMAINS[p.marketplace]
      ? `https://www.${MARKETPLACE_DOMAINS[p.marketplace]}/dp/${product.asin}?tag=${AFFILIATE_TAGS[p.marketplace] || ''}`
      : null;
    const cells = [
      `Amazon ${p.marketplace}`,
      fmtMoney(p.basePrice, p.currency),
      p.shippingPrice === 0
        ? 'FREE'
        : p.shippingPrice == null
          ? '—'
          : fmtMoney(p.shippingPrice, p.currency),
      p.totalPrice == null ? '—' : `<strong>${htmlEscape(fmtMoney(p.totalPrice, p.currency))}</strong>`,
      url
        ? `<a rel="sponsored noopener" target="_blank" href="${htmlEscape(url)}">Open on Amazon</a>`
        : '—',
    ];
    return `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  }).join('');

  const productLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    image: ogImage,
    description,
    sku: product.asin,
    offers: ranked
      .filter((p) => p.totalPrice != null)
      .map((p) => ({
        '@type': 'Offer',
        priceCurrency: p.currency === '€' ? 'EUR' : (p.currency || 'EUR'),
        price: p.totalPrice.toFixed(2),
        availability: 'https://schema.org/InStock',
        seller: { '@type': 'Organization', name: `Amazon ${p.marketplace}` },
      })),
  };

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${htmlEscape(pageTitle)}</title>
  <meta name="description" content="${htmlEscape(description)}">
  <link rel="canonical" href="${htmlEscape(canonicalUrl)}">
  <meta property="og:type" content="product">
  <meta property="og:title" content="${htmlEscape(pageTitle)}">
  <meta property="og:description" content="${htmlEscape(description)}">
  <meta property="og:url" content="${htmlEscape(canonicalUrl)}">
  <meta property="og:image" content="${htmlEscape(ogImage)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${htmlEscape(pageTitle)}">
  <meta name="twitter:description" content="${htmlEscape(description)}">
  <meta name="twitter:image" content="${htmlEscape(ogImage)}">
  <script type="application/ld+json">${JSON.stringify(productLd).replace(/</g, '\\u003c')}</script>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; line-height: 1.5; }
    h1 { font-size: 1.5rem; line-height: 1.2; margin-bottom: 0.25rem; }
    .lede { color: #555; margin-bottom: 1.5rem; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
    th, td { padding: 0.5rem 0.75rem; border-bottom: 1px solid #e5e5e5; text-align: left; font-size: 0.95rem; }
    th { background: #fafafa; font-weight: 600; }
    a.cta { color: #0066cc; }
    img.hero { max-width: 200px; max-height: 200px; object-fit: contain; float: right; margin-left: 1rem; }
    .footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid #e5e5e5; font-size: 0.85rem; color: #666; }
    .footer a { color: #0066cc; }
  </style>
</head>
<body>
  <main>
    ${product.canonicalImage ? `<img class="hero" src="${htmlEscape(product.canonicalImage)}" alt="${htmlEscape(title)}">` : ''}
    <h1>${htmlEscape(title)}</h1>
    <p class="lede">Compared on Amazon DE / IT / FR / ES, ranked by total delivered cost to Malta. ${cheapest ? `Cheapest: <strong>${htmlEscape(fmtMoney(cheapest.totalPrice, cheapest.currency))}</strong> on Amazon ${cheapest.marketplace}.` : ''}</p>
    <table>
      <thead><tr><th>Marketplace</th><th>Price</th><th>Shipping</th><th>Total to Malta</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5">No offers tracked right now.</td></tr>'}</tbody>
    </table>
    <p>Looking for checked Amazon EU offers for Malta? <a class="cta" href="${SITE_URL}/compare?q=${encodeURIComponent(product.asin)}">See the comparison on PrezzReali →</a></p>
    <div class="footer">
      <p><strong>How we rank</strong> — every offer is a real Amazon EU listing fetched with a Malta delivery address. Shipping is included in the total. We only rank rows we could verify; partial offers fall lower or get hidden.</p>
      <p><a href="${SITE_URL}/about/data-quality">Read our public data-quality report →</a></p>
      <p>Affiliate disclosure: links to Amazon include our Associates tag. We earn a commission when you buy. It doesn&#39;t change the ranking or your price.</p>
    </div>
  </main>
</body>
</html>`;
}

router.get(SLUG_PATH_RX, async (req, res) => {
  const slug = req.params[0];
  const parsed = parseSlug(slug);

  if (!parsed) {
    // Unknown slug — redirect to /compare so the user lands somewhere
    // useful instead of 404'ing. Crawlers see a 302 and won't index the
    // bad path; the SPA picks them up on /compare.
    return res.redirect(302, `${SITE_URL}/compare?q=${encodeURIComponent(slug)}`);
  }

  try {
    const db = getDatabase();
    const product = await db.collection('products').findOne(
      { asin: parsed.asin, source: { $ne: 'DEV_SEED' } },
      { projection: { asin: 1, canonicalTitle: 1, canonicalImage: 1, prices: 1 } }
    );

    if (!product) {
      return res.redirect(302, `${SITE_URL}/compare?q=${encodeURIComponent(parsed.asin)}`);
    }

    const ranked = (product.prices || [])
      .filter((p) => p.basePrice != null)
      .sort((a, b) => {
        const at = a.totalPrice ?? a.basePrice ?? Number.POSITIVE_INFINITY;
        const bt = b.totalPrice ?? b.basePrice ?? Number.POSITIVE_INFINITY;
        return at - bt;
      });

    const cheapest = ranked.find((p) => p.totalPrice != null && p.shippingPrice != null) || null;

    const canonicalSlug = `${slugify(product.canonicalTitle || product.asin)}-${product.asin}`;
    const canonicalUrl = `${SITE_URL}/cheapest-amazon-for-${canonicalSlug}-in-malta`;

    const html = renderPage({ product, cheapest, ranked, canonicalUrl });

    // Edge-cache hint: search results change but the SEO page is cheap.
    // 5-min CDN cache, stale-while-revalidate 1 hour. Crawlers respect
    // this; humans get fast paint with periodic updates.
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    res.type('text/html').send(html);
  } catch (error) {
    logger.error(error, 'SEO landing page render failed');
    res.redirect(302, `${SITE_URL}/compare?q=${encodeURIComponent(parsed.asin)}`);
  }
});

export default router;
