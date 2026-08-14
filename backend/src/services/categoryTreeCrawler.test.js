/**
 * Tests for CategoryTreeCrawler service.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import {
  extractSubcategoryLinks,
  crawlCategoryTree,
  refreshCategorySeeds,
  loadCategorySeeds,
} from './categoryTreeCrawler.js';

// In-memory DB mock
function makeDb(docs = []) {
  const store = new Map(docs.map(d => [d._id, { ...d }]));
  return {
    collection: () => ({
      updateOne: async (filter, update, opts) => {
        const id = filter._id;
        const existing = store.get(id);
        if (!existing && opts?.upsert) {
          store.set(id, { _id: id, ...update.$set, ...update.$setOnInsert, crawlCount: 0 });
          return { upsertedCount: 1, modifiedCount: 0 };
        }
        if (existing) {
          Object.assign(existing, update.$set || {});
          return { upsertedCount: 0, modifiedCount: 1 };
        }
        return { upsertedCount: 0, modifiedCount: 0 };
      },
      find: (filter) => ({
        sort: () => ({
          limit: () => ({
            toArray: async () =>
              [...store.values()].filter(
                d => !filter.marketplace || d.marketplace === filter.marketplace
              ),
          }),
        }),
      }),
    }),
  };
}

function makeMaltaClient(status, html) {
  return async () => ({
    client: {
      get: async () => ({ status, data: html }),
    },
  });
}

function sidebarHtml(links) {
  const items = links
    .map(({ href, text }) => `<span class="a-list-item"><a class="a-link-normal" href="${href}">${text}</a></span>`)
    .join('\n');
  return `<html><body><div>${items}</div></body></html>`;
}

function ulHtml(links) {
  const items = links
    .map(({ href, text }) => `<li><a href="${href}">${text}</a></li>`)
    .join('\n');
  return `<html><body><ul class="a-unordered-list">${items}</ul></body></html>`;
}

describe('extractSubcategoryLinks', () => {
  it('parses valid sidebar rh= links', () => {
    const html = sidebarHtml([
      { href: '/s?i=electronics&rh=n:123456&p_85:430580031', text: 'Electronics' },
      { href: '/s?i=computers&rh=n:789012&p_85:430580031', text: 'Computers' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 2);
    assert.ok(links[0].startsWith('/'));
  });

  it('strips # fragments from links', () => {
    const html = sidebarHtml([
      { href: '/s?i=electronics&rh=n:123456&p_85:430580031#results', text: 'Electronics' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 1);
    assert.ok(!links[0].includes('#'));
  });

  it('appends Malta filter when rh= is present but p_85:430580031 is missing', () => {
    const html = sidebarHtml([
      { href: '/s?i=electronics&rh=n:123456', text: 'Electronics' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 1);
    assert.ok(links[0].includes('p_85'));
  });

  it('appends Malta filter via & when only bbn= is present', () => {
    const html = sidebarHtml([
      { href: '/s?bbn=987654', text: 'Category' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 1);
    assert.ok(links[0].includes('p_85'));
  });

  it('ignores /dp/ product links', () => {
    const html = sidebarHtml([
      { href: '/dp/B08N5WRWNW?rh=n:123456', text: 'Product' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 0);
  });

  it('ignores /gp/ links', () => {
    const html = sidebarHtml([
      { href: '/gp/browse?rh=n:123456', text: 'Browse' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 0);
  });

  it('ignores field-keywords links', () => {
    const html = sidebarHtml([
      { href: '/s?field-keywords=laptop&rh=n:123456', text: 'Laptops' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 0);
  });

  it('deduplicates identical paths', () => {
    const html = sidebarHtml([
      { href: '/s?i=electronics&rh=n:123456&p_85:430580031', text: 'Electronics' },
      { href: '/s?i=electronics&rh=n:123456&p_85:430580031', text: 'Electronics again' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 1);
  });

  it('also picks up ul.a-unordered-list /s? rh= links', () => {
    const html = ulHtml([
      { href: '/s?i=kitchen&rh=n:999888', text: 'Kitchen' },
    ]);
    const $ = cheerio.load(html);
    const links = extractSubcategoryLinks($);
    assert.equal(links.length, 1);
  });
});

describe('crawlCategoryTree', () => {
  it('returns [] on non-200 HTTP response', async () => {
    const mockClient = makeMaltaClient(503, '');
    const result = await crawlCategoryTree('DE', '/s?i=electronics&rh=p_85:430580031', mockClient);
    assert.deepEqual(result, []);
  });

  it('returns [] on network error', async () => {
    const errorClient = async () => ({
      client: {
        get: async () => { throw new Error('ECONNREFUSED'); },
      },
    });
    const result = await crawlCategoryTree('DE', '/s?i=electronics&rh=p_85:430580031', errorClient);
    assert.deepEqual(result, []);
  });

  it('returns extracted links on 200', async () => {
    const html = sidebarHtml([
      { href: '/s?i=electronics&rh=n:123456&p_85:430580031', text: 'Electronics' },
      { href: '/s?i=computers&rh=n:789012&p_85:430580031', text: 'Computers' },
    ]);
    const mockClient = makeMaltaClient(200, html);
    const result = await crawlCategoryTree('DE', '/s?i=electronics&rh=p_85:430580031', mockClient);
    assert.ok(result.length >= 2);
  });

  it('does NOT recurse when depth >= MAX_DEPTH (default MAX_DEPTH=2)', async () => {
    // Pass depth=2 which equals the module default MAX_DEPTH=2,
    // so the guard fires and no recursion occurs.
    let callCount = 0;
    const countingClient = async () => {
      callCount++;
      const html = sidebarHtml([
        { href: '/s?i=electronics&rh=n:123456&p_85:430580031', text: 'Electronics' },
        { href: '/s?i=computers&rh=n:789012&p_85:430580031', text: 'Computers' },
      ]);
      return { client: { get: async () => ({ status: 200, data: html }) } };
    };

    // depth=2 == MAX_DEPTH=2, guard fires: returns links without recursing
    const result = await crawlCategoryTree('DE', '/s?i=electronics&rh=p_85:430580031', countingClient, 2);

    assert.equal(callCount, 1);
    assert.ok(result.length >= 2);
  });
});

describe('refreshCategorySeeds', () => {
  async function runRefresh(db, html) {
    const mockHtml = html ?? sidebarHtml([
      { href: '/s?i=electronics&rh=n:111&p_85:430580031', text: 'Sub1' },
      { href: '/s?i=computers&rh=n:222&p_85:430580031', text: 'Sub2' },
    ]);
    const mockClient = makeMaltaClient(200, mockHtml);
    return refreshCategorySeeds({
      getMaltaClient: mockClient,
      getDatabase: () => db,
    });
  }

  it('returns an object with discovered and persisted counts per marketplace', async () => {
    const db = makeDb();
    const results = await runRefresh(db);
    assert.ok(typeof results === 'object');
    assert.ok('DE' in results);
    assert.ok('IT' in results);
    assert.ok('FR' in results);
    assert.ok('ES' in results);
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      assert.ok(typeof results[mp].discovered === 'number');
      assert.ok(typeof results[mp].persisted === 'number');
    }
  });

  it('upserts paths into catalog_category_seeds', async () => {
    const db = makeDb();
    await runRefresh(db);
    const col = db.collection('catalog_category_seeds');
    const all = await col.find({}).sort().limit().toArray();
    assert.ok(all.length > 0);
    for (const doc of all) {
      assert.ok(doc.marketplace);
      assert.ok(doc.path);
      assert.ok(doc.discoveredAt instanceof Date);
    }
  });

  it('is idempotent — second run adds 0 new persisted docs', async () => {
    const db = makeDb();
    await runRefresh(db);
    const second = await runRefresh(db);
    let totalPersistedSecond = 0;
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      totalPersistedSecond += second[mp].persisted;
    }
    assert.equal(totalPersistedSecond, 0);
  });
});

describe('loadCategorySeeds', () => {
  it('returns paths for the requested marketplace only', async () => {
    const db = makeDb([
      { _id: 'DE:/s?i=electronics', marketplace: 'DE', path: '/s?i=electronics', crawlCount: 5, discoveredAt: new Date() },
      { _id: 'IT:/s?i=kitchen', marketplace: 'IT', path: '/s?i=kitchen', crawlCount: 1, discoveredAt: new Date() },
    ]);
    const paths = await loadCategorySeeds('DE', () => db);
    assert.deepEqual(paths, ['/s?i=electronics']);
  });

  it('returns empty array when no seeds exist for marketplace', async () => {
    const db = makeDb([]);
    const paths = await loadCategorySeeds('FR', () => db);
    assert.deepEqual(paths, []);
  });

  it('returns path strings (not full documents)', async () => {
    const db = makeDb([
      { _id: 'DE:/s?i=beauty', marketplace: 'DE', path: '/s?i=beauty', crawlCount: 0, discoveredAt: new Date() },
    ]);
    const paths = await loadCategorySeeds('DE', () => db);
    assert.equal(paths.length, 1);
    assert.equal(typeof paths[0], 'string');
    assert.equal(paths[0], '/s?i=beauty');
  });

  it('returns all matching marketplace paths', async () => {
    const db = makeDb([
      { _id: 'DE:/s?i=a', marketplace: 'DE', path: '/s?i=a', crawlCount: 0, discoveredAt: new Date() },
      { _id: 'DE:/s?i=b', marketplace: 'DE', path: '/s?i=b', crawlCount: 3, discoveredAt: new Date() },
      { _id: 'DE:/s?i=c', marketplace: 'DE', path: '/s?i=c', crawlCount: 10, discoveredAt: new Date() },
    ]);
    const paths = await loadCategorySeeds('DE', () => db);
    assert.equal(paths.length, 3);
    assert.ok(paths.includes('/s?i=a'));
    assert.ok(paths.includes('/s?i=b'));
    assert.ok(paths.includes('/s?i=c'));
  });
});