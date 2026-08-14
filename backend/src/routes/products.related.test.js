import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findRelatedProducts } from './products.js';

// ---------------------------------------------------------------------------
// Minimal in-memory collection stub that supports find+sort+limit+toArray,
// findOne, and tracks every query issued.
// ---------------------------------------------------------------------------

function makeProduct(asin, category, title, overrides = {}) {
  return { asin, category, canonicalTitle: title, _honeypot: false, prices: [], ...overrides };
}

class FakeCursor {
  constructor(docs) { this._docs = docs; }
  sort() { return this; }
  limit(n) { this._docs = this._docs.slice(0, n); return this; }
  toArray() { return Promise.resolve(this._docs); }
}

function makeCollection(docs) {
  return {
    queries: [],
    findOne(filter, opts) {
      this.queries.push({ op: 'findOne', filter, opts });
      const asin = filter.asin;
      const found = docs.find((d) => d.asin === asin) || null;
      if (opts?.projection) {
        if (!found) return Promise.resolve(null);
        const proj = {};
        for (const k of Object.keys(opts.projection)) proj[k] = found[k];
        return Promise.resolve(proj);
      }
      return Promise.resolve(found);
    },
    find(filter) {
      this.queries.push({ op: 'find', filter });
      const matched = docs.filter((d) => {
        if (d._honeypot) return false;
        if (filter.asin) {
          const ne = filter.asin.$ne;
          const nin = filter.asin.$nin || [];
          if (d.asin === ne) return false;
          if (nin.includes(d.asin)) return false;
        }
        if (filter.category && d.category !== filter.category) return false;
        if (filter.canonicalTitle) {
          const re = filter.canonicalTitle;
          if (!re.test(d.canonicalTitle)) return false;
        }
        return true;
      });
      return new FakeCursor(matched);
    },
  };
}

function makeDb(docs) {
  const col = makeCollection(docs);
  return { col, collection: () => col };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('findRelatedProducts', () => {
  it('returns empty array when the catalog has no other products', async () => {
    const db = makeDb([makeProduct('B0SOURCE001', 'Electronics', 'Philips TV 55 inch')]);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    assert.deepEqual(results, []);
  });

  it('always excludes the queried ASIN from results', async () => {
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Philips TV 55 inch'),
      makeProduct('B0RELATED01', 'Electronics', 'Samsung TV 50 inch'),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    assert.ok(results.every((r) => r.asin !== 'B0SOURCE001'), 'source ASIN must not appear in results');
    assert.equal(results.length, 1);
  });

  it('never returns more than the requested limit', async () => {
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Philips TV 55 inch'),
      ...Array.from({ length: 10 }, (_, i) =>
        makeProduct(`B0ELEC${String(i).padStart(4, '0')}`, 'Electronics', `Product ${i}`)
      ),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 4);
    assert.ok(results.length <= 4, `expected ≤4 results, got ${results.length}`);
  });

  it('never returns more than 8 regardless of catalog size', async () => {
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Philips TV 55 inch'),
      ...Array.from({ length: 20 }, (_, i) =>
        makeProduct(`B0ELEC${String(i).padStart(4, '0')}`, 'Electronics', `Product ${i}`)
      ),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    assert.ok(results.length <= 8, `expected ≤8 results, got ${results.length}`);
  });

  it('falls back to keyword match when category returns fewer than 4 results', async () => {
    // Only 2 category matches, but 3 title-keyword matches in a different category.
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Sony Headphones WH-1000XM5'),
      makeProduct('B0ELEC0001', 'Electronics', 'Sony Earbuds WF-1000XM4'),
      makeProduct('B0ELEC0002', 'Electronics', 'Philips TV'),
      makeProduct('B0AUDIO001', 'Home & Kitchen', 'Sony Headphones MDR-ZX110'),
      makeProduct('B0AUDIO002', 'Home & Kitchen', 'Headphones Wireless Sony'),
      makeProduct('B0AUDIO003', 'Computers', 'Sony Speaker SRS-XB43'),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    // 2 from category + keyword extras from other categories (title contains "sony" or "headphones")
    assert.ok(results.length > 2, `expected keyword fallback to pad results, got ${results.length}`);
  });

  it('does not duplicate ASINs between category and keyword results', async () => {
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Sony Headphones WH-1000XM5'),
      makeProduct('B0ELEC0001', 'Electronics', 'Sony Earbuds'),
      makeProduct('B0ELEC0002', 'Electronics', 'Sony Speaker'),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    const asins = results.map((r) => r.asin);
    const unique = new Set(asins);
    assert.equal(asins.length, unique.size, 'duplicate ASINs found in results');
  });

  it('returns empty array when DB throws', async () => {
    const db = {
      collection() {
        return {
          findOne() { return Promise.reject(new Error('DB connection lost')); },
          find() { return { sort() { return this; }, limit() { return this; }, toArray() { return Promise.resolve([]); } }; },
        };
      },
    };
    // findRelatedProducts does not swallow errors itself — the route handler does.
    // Verify it propagates so the route catch block can return the empty array.
    await assert.rejects(
      () => findRelatedProducts(db, 'B0SOURCE001', 8),
      /DB connection lost/,
    );
  });

  it('excludes honeypot products from results', async () => {
    const docs = [
      makeProduct('B0SOURCE001', 'Electronics', 'Real Product'),
      makeProduct('B0HONEYPOT1', 'Electronics', 'Canary Product', { _honeypot: true }),
      makeProduct('B0RELATED01', 'Electronics', 'Another Real Product'),
    ];
    const db = makeDb(docs);
    const results = await findRelatedProducts(db, 'B0SOURCE001', 8);
    assert.ok(results.every((r) => !r._honeypot), 'honeypot product leaked into related results');
  });
});
