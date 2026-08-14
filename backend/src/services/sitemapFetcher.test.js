/**
 * Tests for the pure sitemap parser.
 *
 * Network fetches + DB writes are exercised by the worker integration
 * tests in workers/sitemapWatcher.test.js; this file locks the pure
 * XML → structured-rows surface.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseSitemapIndex,
  parseSitemapUrlset,
  extractAsinFromUrl,
  marketplaceFromSitemapUrl,
} from './sitemapFetcher.js';

const INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://www.amazon.de/sitemap-1.xml.gz</loc>
    <lastmod>2026-05-14</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://www.amazon.de/sitemap-2.xml.gz</loc>
    <lastmod>2026-05-14T12:00:00Z</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://www.amazon.de/sitemap-3.xml.gz</loc>
  </sitemap>
</sitemapindex>`;

const URLSET_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://www.amazon.de/dp/B0FKNHMP6C</loc>
    <lastmod>2026-05-14T18:00:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/Some-Product-Title/dp/B07Z6T4S2K/ref=sr_1_1</loc>
    <lastmod>2026-05-14T17:30:00Z</lastmod>
  </url>
  <url>
    <loc>https://www.amazon.de/gp/product/B08N5WRWNW</loc>
  </url>
  <url>
    <loc>https://www.amazon.de/help/customer/display.html</loc>
    <lastmod>2026-05-01</lastmod>
  </url>
</urlset>`;

describe('parseSitemapIndex', () => {
  it('returns child sitemap URLs with optional lastmod', () => {
    const entries = parseSitemapIndex(INDEX_XML);
    assert.equal(entries.length, 3);
    assert.equal(entries[0].loc, 'https://www.amazon.de/sitemap-1.xml.gz');
    assert.equal(entries[0].lastmod, '2026-05-14');
    assert.equal(entries[1].lastmod, '2026-05-14T12:00:00Z');
    assert.equal(entries[2].lastmod, null);
  });

  it('returns empty array on null / empty / garbage input', () => {
    assert.deepEqual(parseSitemapIndex(null), []);
    assert.deepEqual(parseSitemapIndex(''), []);
    assert.deepEqual(parseSitemapIndex('not xml at all'), []);
    assert.deepEqual(parseSitemapIndex(undefined), []);
  });

  it('returns empty array when given a urlset (wrong shape)', () => {
    assert.deepEqual(parseSitemapIndex(URLSET_XML), []);
  });
});

describe('parseSitemapUrlset', () => {
  it('returns url entries with optional lastmod', () => {
    const entries = parseSitemapUrlset(URLSET_XML);
    assert.equal(entries.length, 4);
    assert.equal(entries[0].loc, 'https://www.amazon.de/dp/B0FKNHMP6C');
    assert.equal(entries[0].lastmod, '2026-05-14T18:00:00Z');
    assert.equal(entries[2].lastmod, null);
  });

  it('returns empty array on null / empty / garbage input', () => {
    assert.deepEqual(parseSitemapUrlset(null), []);
    assert.deepEqual(parseSitemapUrlset(''), []);
    assert.deepEqual(parseSitemapUrlset('not xml'), []);
  });

  it('returns empty array when given a sitemapindex (wrong shape)', () => {
    assert.deepEqual(parseSitemapUrlset(INDEX_XML), []);
  });
});

describe('extractAsinFromUrl', () => {
  it('extracts from bare /dp/ URL', () => {
    assert.equal(extractAsinFromUrl('https://www.amazon.de/dp/B0FKNHMP6C'), 'B0FKNHMP6C');
  });

  it('extracts from /dp/ URL with trailing path', () => {
    assert.equal(
      extractAsinFromUrl('https://www.amazon.de/dp/B0FKNHMP6C/ref=sr_1_1?ie=UTF8'),
      'B0FKNHMP6C'
    );
  });

  it('extracts from /seo-slug/dp/ URL', () => {
    assert.equal(
      extractAsinFromUrl('https://www.amazon.de/Some-Product-Title/dp/B07Z6T4S2K/ref=sr_1_1'),
      'B07Z6T4S2K'
    );
  });

  it('extracts from /gp/product/ URL', () => {
    assert.equal(
      extractAsinFromUrl('https://www.amazon.de/gp/product/B08N5WRWNW'),
      'B08N5WRWNW'
    );
  });

  it('returns null for non-product URLs even when ASIN-shaped strings appear', () => {
    // Customer help, browse nodes, sellercentral, etc. must never enqueue a refresh.
    assert.equal(extractAsinFromUrl('https://www.amazon.de/help/customer/display.html'), null);
    assert.equal(extractAsinFromUrl('https://www.amazon.de/gp/bestsellers'), null);
    assert.equal(
      extractAsinFromUrl('https://www.amazon.de/promo?tag=B0FAKE0000'),
      null
    );
  });

  it('returns null for missing / non-string input', () => {
    assert.equal(extractAsinFromUrl(null), null);
    assert.equal(extractAsinFromUrl(undefined), null);
    assert.equal(extractAsinFromUrl(''), null);
    assert.equal(extractAsinFromUrl(42), null);
  });

  it('rejects ASIN-shaped strings that do not start with B0', () => {
    // Our catalog is all-B0. Non-B0 ASINs (rare but real, e.g. older
    // single-character-prefix ones) are skipped to keep enqueue precise.
    assert.equal(
      extractAsinFromUrl('https://www.amazon.de/dp/Z1ABCDEFGH'),
      null
    );
  });
});

describe('marketplaceFromSitemapUrl', () => {
  it('maps Amazon TLDs to canonical marketplace codes', () => {
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.de/sitemap-1.xml'), 'DE');
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.it/sitemap-1.xml'), 'IT');
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.fr/sitemap-1.xml'), 'FR');
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.es/sitemap-1.xml'), 'ES');
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.co.uk/sitemap-1.xml'), 'UK');
  });

  it('returns null for unknown / non-Amazon URLs', () => {
    assert.equal(marketplaceFromSitemapUrl('https://www.amazon.com/sitemap-1.xml'), null);
    assert.equal(marketplaceFromSitemapUrl('https://example.com/sitemap.xml'), null);
    assert.equal(marketplaceFromSitemapUrl(null), null);
    assert.equal(marketplaceFromSitemapUrl(''), null);
  });
});
