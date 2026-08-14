/**
 * Tests for the Phase 5 real catalog bootstrap.
 *
 * Coverage:
 *   1. dry run writes nothing (script source has no DB writes)
 *   2. real run inserts valid ASINs as stub rows
 *   3. invalid ASINs rejected (regex)
 *   4. duplicate ASINs skipped within input batch
 *   5. existing products not duplicated (idempotent re-run)
 *   6. search-miss ASIN hints can be queued
 *   7. summary includes all required counts
 *   8. real bootstrap does NOT import scraper / hydrator / fetch client
 *   9. bootstrap does not run on server.js startup (audit)
 *  10. public user routes do not import the bootstrap entry (audit)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  classifyAsins,
  runCatalogBootstrap,
} from './catalog-bootstrap.js';
import { CATALOG_MARKETPLACES } from '../config/catalogAsinSeeds.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ── In-memory fake db that implements the slice of Mongo surface we use. ─────
function makeFakeDb({ initialProducts = [], initialSearchMisses = [] } = {}) {
  const collections = {
    products: structuredClone(initialProducts),
    search_misses: structuredClone(initialSearchMisses),
  };
  const writeLog = { inserts: 0, updates: 0 };

  function collection(name) {
    if (!(name in collections)) collections[name] = [];
    const data = collections[name];

    return {
      async findOne(filter) {
        if (filter && typeof filter.asin === 'string') {
          return data.find((d) => d.asin === filter.asin) || null;
        }
        return null;
      },
      async insertOne(doc) {
        writeLog.inserts++;
        data.push({ ...doc });
        return { acknowledged: true };
      },
      async updateOne(filter, update) {
        writeLog.updates++;
        const idx = data.findIndex((d) => d.asin === filter.asin);
        if (idx === -1) return { acknowledged: true, matchedCount: 0 };
        const target = data[idx];
        if (update.$push && update.$push.prices) {
          const each = update.$push.prices.$each || [update.$push.prices];
          target.prices = [...(target.prices || []), ...each];
        }
        if (update.$set) {
          for (const k of Object.keys(update.$set)) target[k] = update.$set[k];
        }
        data[idx] = target;
        return { acknowledged: true, matchedCount: 1 };
      },
      find(_filter, _opts) {
        return { async toArray() { return [...data]; } };
      },
      async countDocuments() {
        return data.length;
      },
    };
  }

  return { db: { collection }, collections, writeLog };
}

// ── 1. Dry run writes nothing ────────────────────────────────────────────────
describe('catalog:bootstrap:dry — write safety', () => {
  it('dry run script source has no insert/update/enqueue calls', () => {
    const src = readFileSync(path.join(HERE, 'catalog-bootstrap-dry.js'), 'utf8');
    assert.ok(!/\.insertOne\(/.test(src), 'dry run must not insertOne');
    assert.ok(!/\.updateOne\(/.test(src), 'dry run must not updateOne');
    assert.ok(!/enqueue\(/.test(src), 'dry run must not enqueue');
  });
});

// ── 2. classifyAsins purity ──────────────────────────────────────────────────
describe('classifyAsins', () => {
  it('separates valid, invalid, duplicates', () => {
    const r = classifyAsins([
      { asin: 'B09V3KXJPB', source: 'SEED' },
      { asin: 'B09V3KXJPB', source: 'MANUAL' }, // dup
      { asin: 'short', source: 'SEED' },         // invalid
      { asin: 'b09v3kxjpb', source: 'SEED' },    // invalid (lowercase)
      { asin: 'B0BDHWDR12', source: 'SEED' },
    ]);
    assert.equal(r.valid.length, 2);
    assert.equal(r.duplicates.length, 1);
    assert.equal(r.invalid.length, 2);
    for (const i of r.invalid) assert.equal(i.reason, 'INVALID_ASIN_FORMAT');
  });
});

// ── 3. Real run inserts ──────────────────────────────────────────────────────
describe('runCatalogBootstrap — persistence', () => {
  it('inserts a stub row per valid ASIN with all marketplace stubs', async () => {
    const { db, collections, writeLog } = makeFakeDb();
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: ['B09V3KXJPB', 'B0BDHWDR12'],
      includeSearchMisses: false,
    });
    assert.equal(summary.newlyInserted, 2);
    assert.equal(summary.queuedForHydration, 2);
    assert.equal(summary.amazonCallsMade, 0);
    assert.equal(collections.products.length, 2);
    for (const p of collections.products) {
      assert.equal(p.catalogStatus, 'QUEUED_FOR_HYDRATION');
      assert.equal(p.sourceMethod, 'SEED');
      assert.equal(p.prices.length, CATALOG_MARKETPLACES.length);
      for (const row of p.prices) {
        assert.equal(row.needsHydration, true);
        assert.equal(row.basePrice, null);
      }
    }
    assert.equal(writeLog.inserts, 2);
  });

  it('rejects invalid ASINs (10-char uppercase rule)', async () => {
    const { db, collections } = makeFakeDb();
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: ['short', 'b09v3kxjpb', 'B09V3KXJPB'],
      includeSearchMisses: false,
    });
    assert.equal(summary.invalidAsins.length, 2);
    assert.equal(summary.validAsins, 1);
    assert.equal(collections.products.length, 1);
  });

  it('skips duplicates within the input batch', async () => {
    const { db, collections } = makeFakeDb();
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: ['B09V3KXJPB', 'B09V3KXJPB', 'B09V3KXJPB'],
      includeSearchMisses: false,
    });
    assert.equal(summary.duplicatesSkipped, 2);
    assert.equal(summary.newlyInserted, 1);
    assert.equal(collections.products.length, 1);
  });

  it('does not duplicate existing products on re-run (idempotent)', async () => {
    const { db, collections } = makeFakeDb();
    const seedAsins = ['B09V3KXJPB', 'B0BDHWDR12'];
    await runCatalogBootstrap({ db, seedAsins, includeSearchMisses: false });
    const summary = await runCatalogBootstrap({ db, seedAsins, includeSearchMisses: false });
    assert.equal(summary.newlyInserted, 0);
    assert.equal(summary.existingProducts, 2);
    assert.equal(collections.products.length, 2);
    // Existing rows already had every marketplace stub — no extra hydration queue churn.
    assert.equal(summary.queuedForHydration, 0);
  });

  it('queues missing marketplaces on existing products without overwriting prices', async () => {
    const { db, collections } = makeFakeDb({
      initialProducts: [
        {
          asin: 'B09V3KXJPB',
          title: 'pre-existing',
          prices: [
            { marketplace: 'DE', basePrice: 100, shippingPrice: 0, totalPrice: 100, needsHydration: false },
          ],
        },
      ],
    });
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: ['B09V3KXJPB'],
      includeSearchMisses: false,
    });
    assert.equal(summary.newlyInserted, 0);
    assert.equal(summary.existingProducts, 1);
    assert.equal(summary.queuedForHydration, 1);
    const row = collections.products[0];
    // Confirmed DE price preserved.
    const de = row.prices.find((p) => p.marketplace === 'DE');
    assert.equal(de.basePrice, 100);
    assert.equal(de.needsHydration, false);
    // Missing marketplaces appended as stubs.
    for (const mp of ['IT', 'FR', 'ES']) {
      const stub = row.prices.find((p) => p.marketplace === mp);
      assert.ok(stub, `missing stub for ${mp}`);
      assert.equal(stub.needsHydration, true);
      assert.equal(stub.basePrice, null);
    }
    assert.equal(row.catalogStatus, 'QUEUED_FOR_HYDRATION');
    assert.equal(row.sourceMethod, 'EXISTING');
  });

  it('reads ASIN hints from search_misses when enabled', async () => {
    const { db, collections } = makeFakeDb({
      initialSearchMisses: [
        { query: 'samsung tv', asinHints: ['B0CHX2F5QR'] },
        { query: 'odd', asinHints: ['notanasin'] },
      ],
    });
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: [],
      includeSearchMisses: true,
    });
    assert.equal(summary.searchMissAsinsRead, 2);
    assert.equal(summary.validAsins, 1);
    assert.equal(summary.invalidAsins.length, 1);
    assert.equal(collections.products.length, 1);
    assert.equal(collections.products[0].sourceMethod, 'SEARCH_MISS');
  });

  it('summary contains all required counts', async () => {
    const { db } = makeFakeDb();
    const summary = await runCatalogBootstrap({
      db,
      seedAsins: ['B09V3KXJPB'],
      includeSearchMisses: false,
    });
    for (const k of [
      'totalInputs',
      'validAsins',
      'invalidAsins',
      'duplicatesSkipped',
      'existingProducts',
      'newlyInserted',
      'queuedForHydration',
      'failuresByReason',
      'searchMissAsinsRead',
      'amazonCallsMade',
    ]) {
      assert.ok(k in summary, `summary missing key: ${k}`);
    }
    assert.equal(summary.amazonCallsMade, 0);
  });

  it('records failures with reason when DB throws', async () => {
    // db.findOne throws for one ASIN, succeeds for the other.
    const calls = { count: 0 };
    const fakeDb = {
      collection() {
        return {
          async findOne(filter) {
            calls.count++;
            if (filter.asin === 'B09V3KXJPB') throw new Error('boom');
            return null;
          },
          async insertOne() { return { acknowledged: true }; },
          async updateOne() { return { acknowledged: true }; },
          find() { return { async toArray() { return []; } }; },
        };
      },
    };
    const summary = await runCatalogBootstrap({
      db: fakeDb,
      seedAsins: ['B09V3KXJPB', 'B0BDHWDR12'],
      includeSearchMisses: false,
    });
    assert.equal(summary.failuresByReason.length, 1);
    assert.equal(summary.failuresByReason[0].reason, 'boom');
  });
});

// ── 8. Real bootstrap module imports no scraper / hydrator / fetch client ───
describe('catalog:bootstrap — no live scrape import surface', () => {
  it('source does not import any scraper, http client, or hydrator', () => {
    const src = readFileSync(path.join(HERE, 'catalog-bootstrap.js'), 'utf8');
    assert.ok(!/from ['"](?:got-scraping|axios|cheerio|node-fetch|undici)['"]/.test(src),
      'must not import scraping or HTTP libs');
    assert.ok(!/amazonSession|amazonSearch|productHydrator|deliveryHydrat|priceSnapshot/.test(src),
      'must not import Amazon services / hydrator / snapshot writer');
    assert.ok(!/refreshQueue|enqueue\(/.test(src),
      'must not import or invoke the refresh queue');
  });
});

// ── 9. server.js does not invoke bootstrap on startup ────────────────────────
describe('server.js — bootstrap is not auto-invoked', () => {
  it('server.js does not import the catalog-bootstrap entry', () => {
    const src = readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
    assert.ok(!/catalog-bootstrap/.test(src),
      'server.js must not reference catalog-bootstrap (only npm script may invoke)');
  });
});

// ── 10. Public route handlers do not import bootstrap ────────────────────────
import { readdirSync } from 'node:fs';

describe('public routes — no bootstrap trigger surface', () => {
  it('no file under src/routes imports catalog-bootstrap', () => {
    const routesDir = path.join(HERE, '..', 'routes');
    const files = readdirSync(routesDir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
    assert.ok(files.length > 0, 'expected route files to audit');
    for (const f of files) {
      const src = readFileSync(path.join(routesDir, f), 'utf8');
      assert.ok(
        !/catalog-bootstrap/.test(src),
        `route ${f} must not reference catalog-bootstrap`,
      );
      assert.ok(
        !/runCatalogBootstrap/.test(src),
        `route ${f} must not invoke runCatalogBootstrap`,
      );
    }
  });
});
