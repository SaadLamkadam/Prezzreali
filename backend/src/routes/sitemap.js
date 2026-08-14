/**
 * Dynamic sitemap. Includes only canonical, indexable URLs.
 * Excludes: filter URLs, query-string variations, admin pages.
 */

import express from 'express';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

const SITE_URL = process.env.SITE_URL || 'https://prezzreali.mt';

const STATIC_URLS = [
  { loc: '/', priority: 1.0, changefreq: 'daily' },
  { loc: '/how-it-works', priority: 0.6, changefreq: 'monthly' },
  { loc: '/amazon-cheapest-malta', priority: 0.7, changefreq: 'weekly' },
  { loc: '/amazon-delivery-malta', priority: 0.7, changefreq: 'weekly' },
  { loc: '/amazon-malta-shopping', priority: 0.8, changefreq: 'weekly' },
  { loc: '/about', priority: 0.8, changefreq: 'monthly' },
  { loc: '/why-amazon-uk-does-not-ship-to-malta', priority: 0.6, changefreq: 'monthly' },
];

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

router.get('/sitemap.xml', async (req, res) => {
  try {
    const db = getDatabase();
    // Only emit SEO/product URLs for products that actually have a title AND a
    // price — an untitled product slugifies to an empty slug
    // (`cheapest-amazon-for--<ASIN>-in-malta`) and an unpriced one is a thin
    // page. Both hurt SEO (75k+ such garbage URLs were previously advertised).
    const products = (await db
      .collection('products')
      .find({
        canonicalTitle: { $type: 'string', $ne: '' },
        prices: { $elemMatch: { basePrice: { $gt: 0 } } },
      })
      .project({ asin: 1, canonicalTitle: 1, updatedAt: 1, category: 1 })
      .toArray())
      .filter((p) => slugify(p.canonicalTitle || '').length > 0);

    const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];
    const today = new Date().toISOString();

    const urls = [
      ...STATIC_URLS.map((u) => ({
        loc: `${SITE_URL}${u.loc}`,
        lastmod: today,
        changefreq: u.changefreq,
        priority: u.priority,
      })),
      ...categories.map((cat) => ({
        loc: `${SITE_URL}/category/${slugify(cat)}`,
        lastmod: today,
        changefreq: 'weekly',
        priority: 0.7,
      })),
      ...products.map((p) => ({
        loc: `${SITE_URL}/product/${slugify(p.canonicalTitle || '')}-${p.asin}`,
        lastmod: (p.updatedAt || new Date()).toISOString(),
        changefreq: 'daily',
        priority: 0.8,
      })),
      // S16: programmatic SEO long-tail pages — one per tracked ASIN.
      // Higher priority than the SPA product page because these are
      // crawler-optimised with full meta + structured data inline.
      ...products.map((p) => ({
        loc: `${SITE_URL}/cheapest-amazon-for-${slugify(p.canonicalTitle || '')}-${p.asin}-in-malta`,
        lastmod: (p.updatedAt || new Date()).toISOString(),
        changefreq: 'daily',
        priority: 0.9,
      })),
    ];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url>
    <loc>${xmlEscape(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>`;

    res.type('application/xml').send(xml);
  } catch (error) {
    logger.error(error, 'Sitemap generation failed');
    res.status(500).send('Sitemap unavailable');
  }
});

router.get('/robots.txt', (req, res) => {
  const body = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /admin-login
Disallow: /admin-prezzreali
Disallow: /*?sort=
Disallow: /*?marketplace=
Disallow: /*?availability=

Sitemap: ${SITE_URL}/sitemap.xml
`;
  res.type('text/plain').send(body);
});

export default router;
