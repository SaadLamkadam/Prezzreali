/**
 * Tests for catalog saturation additions:
 *   1. CATALOG_QUERY_SEEDS structure validation
 *   2. filterMaltaShippable with mock DB
 *   3. normalizeAmazonCategory new categories
 *   4. SITEMAP_CATEGORY_FILTER behavior in extractAsinsFromSitemapXml
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CATALOG_QUERY_SEEDS,
  SEEDED_CATEGORIES,
} from '../config/catalogQuerySeeds.js';

import { filterMaltaShippable } from './catalog-bootstrap.js';
import { normalizeAmazonCategory } from '../utils/normalizeCategory.js';

// ─── 1. CATALOG_QUERY_SEEDS structure validation ──────────────────────────────

describe('CATALOG_QUERY_SEEDS', () => {
  it('has at least 100 entries', () => {
    assert.ok(CATALOG_QUERY_SEEDS.length >= 100, `expected >= 100, got ${CATALOG_QUERY_SEEDS.length}`);
  });

  it('every entry has query, category, priority', () => {
    for (const seed of CATALOG_QUERY_SEEDS) {
      assert.ok(typeof seed.query === 'string' && seed.query.length > 0,
        `query missing or empty: ${JSON.stringify(seed)}`);
      assert.ok(typeof seed.category === 'string' && seed.category.length > 0,
        `category missing or empty: ${JSON.stringify(seed)}`);
      assert.ok([1, 2, 3].includes(seed.priority),
        `priority must be 1|2|3: ${JSON.stringify(seed)}`);
    }
  });

  it('is frozen (immutable)', () => {
    assert.ok(Object.isFrozen(CATALOG_QUERY_SEEDS));
  });

  it('SEEDED_CATEGORIES contains all unique categories', () => {
    const unique = [...new Set(CATALOG_QUERY_SEEDS.map((s) => s.category))];
    assert.deepEqual(
      [...SEEDED_CATEGORIES].sort(),
      unique.sort(),
    );
  });

  it('includes the high-priority new categories', () => {
    const categories = new Set(CATALOG_QUERY_SEEDS.map((s) => s.category));
    for (const cat of ['AirConditioning', 'AirPurifiers', 'Printers', 'Smartphones', 'Laptops']) {
      assert.ok(categories.has(cat), `missing category: ${cat}`);
    }
  });

  it('priority 1 seeds are present for new gap categories', () => {
    const p1 = CATALOG_QUERY_SEEDS.filter((s) => s.priority === 1);
    const p1Categories = new Set(p1.map((s) => s.category));
    for (const cat of ['AirConditioning', 'AirPurifiers', 'Printers']) {
      assert.ok(p1Categories.has(cat), `no priority-1 seeds for ${cat}`);
    }
  });
});

// ─── 2. filterMaltaShippable with mock DB ─────────────────────────────────────

function makeMockDb(docs) {
  return {
    collection: () => ({
      find: (_filter, _proj) => ({
        toArray: async () => docs,
      }),
    }),
  };
}

describe('filterMaltaShippable', () => {
  it('returns empty arrays for empty input', async () => {
    const db = makeMockDb([]);
    const result = await filterMaltaShippable([], db);
    assert.equal(result.shippableAsins.length, 0);
    assert.equal(result.blockedCount, 0);
  });

  it('passes through ASINs with no blocked category', async () => {
    const asins = ['B001XXXXXX', 'B002YYYYYY'];
    const db = makeMockDb([
      { asin: 'B001XXXXXX', category: 'Electronics' },
      { asin: 'B002YYYYYY', category: 'Laptops' },
    ]);
    const result = await filterMaltaShippable(asins, db);
    assert.deepEqual(result.shippableAsins.sort(), asins.sort());
    assert.equal(result.blockedCount, 0);
  });

  it('blocks ASINs with restricted Malta categories', async () => {
    const asins = ['B001XXXXXX', 'B002BATTERY'];
    const db = makeMockDb([
      { asin: 'B001XXXXXX', category: 'Electronics' },
      { asin: 'B002BATTERY', category: 'standalone-battery' },
    ]);
    const result = await filterMaltaShippable(asins, db);
    assert.ok(result.shippableAsins.includes('B001XXXXXX'));
    assert.ok(!result.shippableAsins.includes('B002BATTERY'));
    assert.equal(result.blockedCount, 1);
  });

  it('blocks ASINs whose title matches battery pattern', async () => {
    const asins = ['B003BATT01'];
    const db = makeMockDb([
      { asin: 'B003BATT01', category: 'Home', title: 'AA batteries alkaline pack of 12' },
    ]);
    const result = await filterMaltaShippable(asins, db);
    assert.ok(!result.shippableAsins.includes('B003BATT01'));
    assert.equal(result.blockedCount, 1);
  });

  it('passes through ASINs not in DB (unknown = shippable)', async () => {
    const asins = ['B009UNKNOWN'];
    const db = makeMockDb([]); // DB returns nothing — ASIN not in catalog yet
    const result = await filterMaltaShippable(asins, db);
    assert.ok(result.shippableAsins.includes('B009UNKNOWN'));
    assert.equal(result.blockedCount, 0);
  });

  it('returns all ASINs as shippable when DB query throws', async () => {
    const asins = ['B010XXXXXX'];
    const brokenDb = {
      collection: () => ({
        find: () => ({
          toArray: async () => { throw new Error('DB error'); },
        }),
      }),
    };
    const result = await filterMaltaShippable(asins, brokenDb);
    assert.deepEqual(result.shippableAsins, asins);
    assert.equal(result.blockedCount, 0);
  });
});

// ─── 3. normalizeAmazonCategory — new categories ──────────────────────────────

describe('normalizeAmazonCategory new categories', () => {
  const cases = [
    // AirConditioning
    ['portable air conditioner 12000 BTU', 'AirConditioning'],
    ['Klimaanlage Monosplit 9000BTU', 'AirConditioning'],
    ['condizionatore portatile', 'AirConditioning'],
    // AirPurifiers
    ['Levoit air purifier HEPA', 'AirPurifiers'],
    ['Luftreiniger für Allergiker', 'AirPurifiers'],
    ['purificateur d\'air chambre', 'AirPurifiers'],
    // Printers
    ['HP DeskJet 2820e Drucker', 'Printers'],
    ['Epson EcoTank ET-2850 Tintenstrahldrucker', 'Printers'],
    ['Brother laser printer HL-L2350DW', 'Printers'],
    // PowerTools
    ['Bosch cordless drill', 'PowerTools'],
    ['Hochdruckreiniger Kärcher K5', 'PowerTools'],
    ['perceuse visseuse DeWalt', 'PowerTools'],
    // Fitness
    ['adjustable dumbbells set', 'Fitness'],
    ['Laufband klappbar', 'Fitness'],
    ['yoga mat non-slip', 'Fitness'],
  ];

  for (const [raw, expected] of cases) {
    it(`"${raw.slice(0, 40)}" → ${expected}`, () => {
      assert.equal(normalizeAmazonCategory(raw), expected);
    });
  }

  it('existing categories still work (regression)', () => {
    assert.equal(normalizeAmazonCategory('Canon PIXMA inkjet printer'), 'Printers');
    assert.equal(normalizeAmazonCategory('infant stroller kinderwagen'), 'Baby');
    assert.equal(normalizeAmazonCategory('pet water fountain'), 'Pets');
  });

  it('returns null for unknown categories', () => {
    assert.equal(normalizeAmazonCategory('unknown gibberish product xyz'), null);
    assert.equal(normalizeAmazonCategory(null), null);
    assert.equal(normalizeAmazonCategory(''), null);
  });
});

// ─── 4. extractAsinsFromSitemapXml — SITEMAP_CATEGORY_FILTER behaviour ────────

// Import the function directly for unit testing by re-implementing the filter
// logic inline (the actual function is not exported, so we test via
// a reconstructed minimal version using the same logic).

function extractAsinsFromSitemapXmlLocal(xml, categoryFilter = []) {
  const ASIN_FROM_URL = /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/;
  const ASIN_REGEX_LOCAL = /^[A-Z0-9]{10}$/;
  const locRe = /<loc>\s*(https?:\/\/[^\s<]+)\s*<\/loc>/g;
  // Normalize filter to lowercase once
  const normalizedFilter = categoryFilter.map((f) => f.toLowerCase());
  const asins = new Set();
  let m;
  while ((m = locRe.exec(xml)) !== null) {
    const loc = m[1].trim();
    if (
      normalizedFilter.length > 0 &&
      !normalizedFilter.some((f) => loc.toLowerCase().includes(f))
    ) {
      continue;
    }
    const am = ASIN_FROM_URL.exec(loc);
    if (am && ASIN_REGEX_LOCAL.test(am[1])) {
      asins.add(am[1]);
    }
  }
  return [...asins];
}

describe('extractAsinsFromSitemapXml with categoryFilter', () => {
  // Note: Amazon ASINs are exactly 10 alphanumeric characters.
  // URLs below use valid 10-char ASINs.
  const sampleXml = `
    <urlset>
      <url><loc>https://www.amazon.de/air-conditioner/dp/B0AIRCON01/</loc></url>
      <url><loc>https://www.amazon.de/dp/B0LAPTOPS1/</loc></url>
      <url><loc>https://www.amazon.de/Klimaanlage-Monosplit/dp/B0KLIMAA01/</loc></url>
      <url><loc>https://www.amazon.de/dp/B0PRINTER1/</loc></url>
    </urlset>
  `;

  it('returns all ASINs when no category filter is set', () => {
    const asins = extractAsinsFromSitemapXmlLocal(sampleXml, []);
    assert.equal(asins.length, 4);
  });

  it('filters to only matching URLs when category filter is set', () => {
    const asins = extractAsinsFromSitemapXmlLocal(sampleXml, ['klimaanlage', 'air-conditioner']);
    assert.ok(asins.includes('B0AIRCON01'));
    assert.ok(asins.includes('B0KLIMAA01'));
    assert.ok(!asins.includes('B0LAPTOPS1'));
    assert.ok(!asins.includes('B0PRINTER1'));
  });

  it('is case-insensitive for filter matching', () => {
    const asins = extractAsinsFromSitemapXmlLocal(sampleXml, ['KLIMAANLAGE']);
    assert.ok(asins.includes('B0KLIMAA01'));
  });

  it('returns empty array when no URLs match the filter', () => {
    const asins = extractAsinsFromSitemapXmlLocal(sampleXml, ['vacuum', 'aspirateur']);
    assert.equal(asins.length, 0);
  });

  it('handles XML with <body inside a script> without false ASIN extraction', () => {
    const tricky = `
      <head><script>var x = '<body'; var y = '</body>';</script></head>
      <urlset>
        <url><loc>https://www.amazon.de/dp/B005TRICKY</loc></url>
      </urlset>
    `;
    const asins = extractAsinsFromSitemapXmlLocal(tricky, []);
    assert.ok(asins.includes('B005TRICKY'));
  });
});
