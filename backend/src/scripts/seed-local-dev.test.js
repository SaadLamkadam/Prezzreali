/**
 * Pure-data tests for the local-dev seed module. No Mongo, no network.
 * Locks the safety guards required by INV-SEED-001..006.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SEED_PRODUCTS,
  SEED_MARKER,
  isSafeLocalMongoUri,
  isSafeDbName,
} from './seed-local-dev-data.js';

const ASIN_RE = /^[A-Z0-9]{10}$/;
const VALID_CATEGORIES = ['Electronics', 'Home', 'Beauty', 'Gaming'];
const VALID_AVAILABILITY = ['available', 'restricted', 'no_malta_shipping', 'hard_unavailable', 'not_sold_here'];
const VALID_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

describe('local-dev seed: Mongo URI safety (INV-SEED-001)', () => {
  it('accepts mongodb://localhost', () => {
    assert.equal(isSafeLocalMongoUri('mongodb://localhost:27017/malta_price_compare'), true);
  });
  it('accepts mongodb://mongo (docker service)', () => {
    assert.equal(isSafeLocalMongoUri('mongodb://admin:pw@mongo:27017/malta_price_compare?authSource=admin'), true);
  });
  it('accepts mongodb://127.0.0.1', () => {
    assert.equal(isSafeLocalMongoUri('mongodb://127.0.0.1:27017'), true);
  });
  it('rejects mongodb+srv:// (Atlas)', () => {
    assert.equal(isSafeLocalMongoUri('mongodb+srv://user:pw@cluster0.mongodb.net/malta_price_compare'), false);
  });
  it('rejects remote host', () => {
    assert.equal(isSafeLocalMongoUri('mongodb://prod.example.com:27017/db'), false);
  });
  it('rejects non-mongodb scheme', () => {
    assert.equal(isSafeLocalMongoUri('https://localhost:27017'), false);
  });
  it('rejects empty/missing', () => {
    assert.equal(isSafeLocalMongoUri(''), false);
    assert.equal(isSafeLocalMongoUri(undefined), false);
  });
  it('rejects replica set with one remote host', () => {
    assert.equal(
      isSafeLocalMongoUri('mongodb://localhost:27017,prod.example.com:27017/db'),
      false,
    );
  });
});

describe('local-dev seed: DB name safety (INV-SEED-001)', () => {
  it('accepts malta_price_compare', () => {
    assert.equal(isSafeDbName('malta_price_compare'), true);
  });
  it('rejects production', () => {
    assert.equal(isSafeDbName('production'), false);
  });
  it('rejects prezzreali-prod', () => {
    assert.equal(isSafeDbName('prezzreali-prod'), false);
  });
  it('rejects atlas-anything', () => {
    assert.equal(isSafeDbName('my_atlas_db'), false);
  });
  it('rejects empty', () => {
    assert.equal(isSafeDbName(''), false);
  });
});

describe('local-dev seed: documents (INV-SEED-002, 003, 005, 006)', () => {
  it('every product has a queryable seed marker', () => {
    for (const p of SEED_PRODUCTS) {
      // marker is applied at write-time; here we assert SEED_MARKER itself
      // contains the fields we filter on.
      assert.ok(SEED_MARKER.seeded === true, 'seeded === true');
      assert.equal(SEED_MARKER.source, 'DEV_SEED');
      assert.equal(SEED_MARKER.seedVersion, 'local-dev-v1');
      assert.ok(p.asin, 'product has asin');
    }
  });

  it('all ASINs are unique', () => {
    const seen = new Set();
    for (const p of SEED_PRODUCTS) {
      assert.equal(seen.has(p.asin), false, `duplicate ASIN ${p.asin}`);
      seen.add(p.asin);
    }
  });

  it('all ASINs match the production schema regex', () => {
    for (const p of SEED_PRODUCTS) {
      assert.match(p.asin, ASIN_RE, `ASIN ${p.asin} fails ${ASIN_RE}`);
    }
  });

  it('every category is in VALID_CATEGORIES', () => {
    for (const p of SEED_PRODUCTS) {
      assert.ok(VALID_CATEGORIES.includes(p.category), `category ${p.category}`);
    }
  });

  it('every product has all four marketplace rows in canonical order', () => {
    for (const p of SEED_PRODUCTS) {
      assert.equal(p.prices.length, 4, `product ${p.asin}`);
      const mps = p.prices.map((r) => r.marketplace);
      assert.deepEqual(mps, VALID_MARKETPLACES);
    }
  });

  it('every price row uses a valid availabilityStatus', () => {
    for (const p of SEED_PRODUCTS) {
      for (const r of p.prices) {
        assert.ok(VALID_AVAILABILITY.includes(r.availabilityStatus), r.availabilityStatus);
      }
    }
  });

  it('no row has totalPrice set (rule: only confirmed/cart-simulated may set totalPrice)', () => {
    for (const p of SEED_PRODUCTS) {
      for (const r of p.prices) {
        assert.equal(r.totalPrice, null, `${p.asin} ${r.marketplace}`);
      }
    }
  });

  it('no row uses a confirmed/cart-simulated shippingPriceSource (INV-SEED-005)', () => {
    const FORBIDDEN = new Set(['confirmed', 'cart-simulated']);
    for (const p of SEED_PRODUCTS) {
      for (const r of p.prices) {
        if (r.shippingPriceSource != null) {
          assert.equal(
            FORBIDDEN.has(r.shippingPriceSource),
            false,
            `${p.asin} ${r.marketplace} shippingPriceSource=${r.shippingPriceSource}`,
          );
        }
      }
    }
  });

  it('every product set covers at least one available, one pending, one unavailable across marketplaces (INV-SEED-006)', () => {
    let totalAvailable = 0;
    let totalPending = 0;
    let totalUnavailable = 0;
    for (const p of SEED_PRODUCTS) {
      for (const r of p.prices) {
        if (r.availabilityStatus === 'available' && !r.needsHydration) totalAvailable += 1;
        else if (r.availabilityStatus === 'available' && r.needsHydration) totalPending += 1;
        else if (r.availabilityStatus === 'no_malta_shipping') totalUnavailable += 1;
      }
    }
    assert.ok(totalAvailable >= 1, 'at least one available row');
    assert.ok(totalPending >= 1, 'at least one pending row');
    assert.ok(totalUnavailable >= 1, 'at least one unavailable row');
  });

  it('seed catalog size is between 5 and 10 (INV-SEED-002 hint)', () => {
    assert.ok(SEED_PRODUCTS.length >= 5 && SEED_PRODUCTS.length <= 10);
  });
});
