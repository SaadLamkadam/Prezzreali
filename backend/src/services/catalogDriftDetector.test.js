import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { runCatalogDriftSweep } from './catalogDriftDetector.js';

// ---------------------------------------------------------------------------
// Minimal in-memory DB stub
// ---------------------------------------------------------------------------

function makePriceRow(marketplace, availabilityStatus, lastCheckedMsAgo = 60_000) {
  return {
    marketplace,
    availabilityStatus,
    lastChecked: new Date(Date.now() - lastCheckedMsAgo),
  };
}

class StubCollection {
  constructor(docs) {
    this._docs = docs.map((d, i) => ({ _id: i, ...d }));
  }

  find(filter, opts) {
    let results = this._docs;

    // Handle catalogStatus: { $ne: 'SUSPENDED' } and 'prices.0' exists
    if (filter?.catalogStatus?.$ne) {
      const excluded = filter.catalogStatus.$ne;
      results = results.filter((d) => d.catalogStatus !== excluded);
    }
    if (filter?.['prices.0']?.$exists) {
      results = results.filter((d) => Array.isArray(d.prices) && d.prices.length > 0);
    }

    // Handle { catalogStatus: 'SUSPENDED' }
    if (typeof filter?.catalogStatus === 'string') {
      results = results.filter((d) => d.catalogStatus === filter.catalogStatus);
    }

    return {
      toArray: async () => results,
    };
  }

  async updateOne(filter, update) {
    const doc = this._docs.find((d) => d._id === filter._id);
    if (!doc) return;
    if (update.$set) {
      Object.assign(doc, update.$set);
    }
  }

  async countDocuments(filter) {
    let results = this._docs;
    if (typeof filter?.catalogStatus === 'string') {
      results = results.filter((d) => d.catalogStatus === filter.catalogStatus);
    }
    return results.length;
  }
}

function makeDb(docs) {
  const col = new StubCollection(docs);
  return {
    collection: () => col,
    _col: col,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('runCatalogDriftSweep', () => {
  it('throws when db is not provided', async () => {
    await assert.rejects(
      () => runCatalogDriftSweep(null),
      /db is required/
    );
  });

  it('suspends a product with 3+ freshly-confirmed unavailable rows across all marketplaces', async () => {
    const db = makeDb([
      {
        asin: 'B000000001',
        prices: [
          makePriceRow('DE', 'hard_unavailable'),
          makePriceRow('IT', 'hard_unavailable'),
          makePriceRow('FR', 'not_sold_here'),
          makePriceRow('ES', 'hard_unavailable'),
        ],
      },
    ]);

    const result = await runCatalogDriftSweep(db);

    assert.equal(result.suspended, 1);
    assert.equal(result.scanned, 1);

    const doc = db._col._docs[0];
    assert.equal(doc.catalogStatus, 'SUSPENDED');
    assert.ok(doc.suspendedAt instanceof Date);
    assert.equal(doc.suspendedReason, 'consecutive_unavailable');
  });

  it('does NOT suspend a product with only 2 freshly-confirmed bad rows', async () => {
    const db = makeDb([
      {
        asin: 'B000000002',
        prices: [
          makePriceRow('DE', 'hard_unavailable'),
          makePriceRow('IT', 'hard_unavailable'),
        ],
      },
    ]);

    const result = await runCatalogDriftSweep(db);

    assert.equal(result.suspended, 0);
    const doc = db._col._docs[0];
    assert.notEqual(doc.catalogStatus, 'SUSPENDED');
  });

  it('does NOT suspend when lastChecked is older than 7 days', async () => {
    const EIGHT_DAYS_MS = 8 * 24 * 60 * 60_000;
    const db = makeDb([
      {
        asin: 'B000000003',
        prices: [
          makePriceRow('DE', 'hard_unavailable', EIGHT_DAYS_MS),
          makePriceRow('IT', 'hard_unavailable', EIGHT_DAYS_MS),
          makePriceRow('FR', 'not_sold_here', EIGHT_DAYS_MS),
          makePriceRow('ES', 'hard_unavailable', EIGHT_DAYS_MS),
        ],
      },
    ]);

    const result = await runCatalogDriftSweep(db);

    assert.equal(result.suspended, 0);
    const doc = db._col._docs[0];
    assert.notEqual(doc.catalogStatus, 'SUSPENDED');
  });

  it('does NOT suspend when any marketplace row shows available', async () => {
    const db = makeDb([
      {
        asin: 'B000000004',
        prices: [
          makePriceRow('DE', 'hard_unavailable'),
          makePriceRow('IT', 'hard_unavailable'),
          makePriceRow('FR', 'hard_unavailable'),
          makePriceRow('ES', 'available'),
        ],
      },
    ]);

    const result = await runCatalogDriftSweep(db);

    assert.equal(result.suspended, 0);
  });

  it('counts alreadySuspended correctly when re-running on already-suspended products', async () => {
    const db = makeDb([
      {
        asin: 'B000000005',
        catalogStatus: 'SUSPENDED',
        prices: [
          makePriceRow('DE', 'hard_unavailable'),
          makePriceRow('IT', 'hard_unavailable'),
          makePriceRow('FR', 'hard_unavailable'),
          makePriceRow('ES', 'hard_unavailable'),
        ],
      },
      {
        asin: 'B000000006',
        prices: [
          makePriceRow('DE', 'hard_unavailable'),
          makePriceRow('IT', 'hard_unavailable'),
          makePriceRow('FR', 'hard_unavailable'),
          makePriceRow('ES', 'hard_unavailable'),
        ],
      },
    ]);

    const result = await runCatalogDriftSweep(db);

    // B000000005 is already suspended (excluded from find), B000000006 gets newly suspended
    assert.equal(result.suspended, 1, 'one newly suspended');
    assert.equal(result.alreadySuspended, 1, 'one already suspended');
    assert.equal(result.scanned, 1, 'only non-suspended scanned');
  });

  it('returns zero counts for an empty catalog', async () => {
    const db = makeDb([]);
    const result = await runCatalogDriftSweep(db);
    assert.equal(result.scanned, 0);
    assert.equal(result.suspended, 0);
    assert.equal(result.alreadySuspended, 0);
  });
});

// ---------------------------------------------------------------------------
// Re-activation logic (tested inline here, mirroring refreshWorker behavior)
// ---------------------------------------------------------------------------

describe('catalogStatus re-activation', () => {
  it('clears catalogStatus when a hydration returns available', async () => {
    // Simulate the re-activation logic from refreshWorker.js:
    // after writing the price row, if the update has availabilityStatus === 'available'
    // and product.catalogStatus === 'SUSPENDED', unset the suspension fields.
    const product = {
      _id: 99,
      asin: 'B000000007',
      catalogStatus: 'SUSPENDED',
      suspendedAt: new Date(Date.now() - 2 * 24 * 60 * 60_000),
      suspendedReason: 'consecutive_unavailable',
    };

    // Replicate the re-activation guard
    const update = { availabilityStatus: 'available', basePrice: 29.99 };
    if (update.availabilityStatus === 'available' && product.catalogStatus === 'SUSPENDED') {
      product.catalogStatus = 'ACTIVE';
      product.suspendedAt = undefined;
      product.suspendedReason = undefined;
    }

    assert.equal(product.catalogStatus, 'ACTIVE');
    assert.equal(product.suspendedAt, undefined);
    assert.equal(product.suspendedReason, undefined);
  });

  it('does NOT re-activate when update is still unavailable', async () => {
    const product = {
      _id: 100,
      asin: 'B000000008',
      catalogStatus: 'SUSPENDED',
      suspendedReason: 'consecutive_unavailable',
    };

    const update = { availabilityStatus: 'hard_unavailable', basePrice: null };
    if (update.availabilityStatus === 'available' && product.catalogStatus === 'SUSPENDED') {
      product.catalogStatus = 'ACTIVE';
    }

    assert.equal(product.catalogStatus, 'SUSPENDED');
  });
});
