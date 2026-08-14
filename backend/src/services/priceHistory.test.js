/**
 * Unit tests for the price history service.
 *
 * All DB paths use in-memory mocks — no real MongoDB required.
 * The pure computeZScore function is tested with deterministic arrays.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appendPriceSnapshot, getRollingWindow, computeZScore } from './priceHistory.js';

// ---------------------------------------------------------------------------
// computeZScore — pure function, no DB
// ---------------------------------------------------------------------------

describe('computeZScore', () => {
  it('returns null when window has fewer than 5 entries', () => {
    const window = [
      { basePrice: 100 },
      { basePrice: 110 },
      { basePrice: 90 },
      { basePrice: 105 },
    ];
    assert.equal(computeZScore(95, window), null);
  });

  it('returns null for an empty window', () => {
    assert.equal(computeZScore(100, []), null);
  });

  it('returns null when currentPrice is not a finite number', () => {
    const window = [
      { basePrice: 100 },
      { basePrice: 110 },
      { basePrice: 90 },
      { basePrice: 105 },
      { basePrice: 95 },
    ];
    assert.equal(computeZScore(null, window), null);
    assert.equal(computeZScore(NaN, window), null);
    assert.equal(computeZScore(Infinity, window), null);
  });

  it('returns correct Z-score for a known window', () => {
    // values: [10, 20, 30, 40, 50] → mean=30, variance=200, stddev≈14.142
    const window = [
      { basePrice: 10 },
      { basePrice: 20 },
      { basePrice: 30 },
      { basePrice: 40 },
      { basePrice: 50 },
    ];
    const result = computeZScore(10, window);
    assert.ok(result !== null);
    // mean = 30, stddev = sqrt(200) ≈ 14.1421
    // z = (10 - 30) / 14.1421 ≈ -1.4142
    assert.ok(Math.abs(result.zScore - (-1.41)) < 0.01, `zScore was ${result.zScore}`);
    assert.ok(Math.abs(result.mean - 30) < 0.001);
    assert.ok(Math.abs(result.stddev - Math.sqrt(200)) < 0.001);
    assert.equal(result.sampleSize, 5);
  });

  it('returns zScore=0 when all window prices are identical', () => {
    const window = [
      { basePrice: 50 },
      { basePrice: 50 },
      { basePrice: 50 },
      { basePrice: 50 },
      { basePrice: 50 },
    ];
    const result = computeZScore(50, window);
    assert.ok(result !== null);
    assert.equal(result.zScore, 0);
    assert.equal(result.stddev, 0);
  });

  it('negative Z-score when current price is below the mean', () => {
    const window = [
      { basePrice: 100 },
      { basePrice: 105 },
      { basePrice: 110 },
      { basePrice: 95 },
      { basePrice: 90 },
    ];
    const result = computeZScore(70, window);
    assert.ok(result !== null);
    assert.ok(result.zScore < 0, 'price below mean should yield negative Z-score');
  });
});

// ---------------------------------------------------------------------------
// appendPriceSnapshot — mock DB
// ---------------------------------------------------------------------------

describe('appendPriceSnapshot', () => {
  it('inserts a document with the correct shape', async () => {
    const inserted = [];
    const mockDb = {
      collection: () => ({
        insertOne: async (doc) => { inserted.push(doc); },
      }),
    };

    const priceRow = {
      basePrice: 49.99,
      source: 'product-page',
      verificationTier: 'confirmed',
    };
    await appendPriceSnapshot(mockDb, 'B0TEST00001', 'DE', priceRow);

    assert.equal(inserted.length, 1);
    const doc = inserted[0];
    assert.equal(doc.asin, 'B0TEST00001');
    assert.equal(doc.marketplace, 'DE');
    assert.equal(doc.basePrice, 49.99);
    assert.ok(doc.timestamp instanceof Date);
    assert.equal(doc.sourceMethod, 'product-page');
  });

  it('normalises asin to uppercase', async () => {
    const inserted = [];
    const mockDb = {
      collection: () => ({
        insertOne: async (doc) => { inserted.push(doc); },
      }),
    };
    await appendPriceSnapshot(mockDb, 'b0lower001', 'IT', { basePrice: 20, source: 'scrape' });
    assert.equal(inserted[0].asin, 'B0LOWER001');
  });

  it('skips insert when basePrice is null', async () => {
    const inserted = [];
    const mockDb = {
      collection: () => ({
        insertOne: async (doc) => { inserted.push(doc); },
      }),
    };
    await appendPriceSnapshot(mockDb, 'B0NULL0001', 'FR', { basePrice: null });
    assert.equal(inserted.length, 0);
  });

  it('skips insert when basePrice is NaN', async () => {
    const inserted = [];
    const mockDb = {
      collection: () => ({
        insertOne: async (doc) => { inserted.push(doc); },
      }),
    };
    await appendPriceSnapshot(mockDb, 'B0NAN00001', 'ES', { basePrice: NaN });
    assert.equal(inserted.length, 0);
  });

  it('throws when db is missing', async () => {
    await assert.rejects(
      () => appendPriceSnapshot(null, 'B0TEST00001', 'DE', { basePrice: 10 }),
      { message: 'appendPriceSnapshot: db, asin, and marketplace are required' }
    );
  });
});

// ---------------------------------------------------------------------------
// getRollingWindow — mock DB
// ---------------------------------------------------------------------------

describe('getRollingWindow', () => {
  function makeMockDb(docs) {
    return {
      collection: () => ({
        find: (filter, opts) => ({
          sort: () => ({
            toArray: async () => {
              // Simulate the timestamp $gte filter
              const cutoff = filter.timestamp.$gte;
              return docs
                .filter((d) => d.timestamp >= cutoff)
                .map(({ basePrice, timestamp }) => ({ basePrice, timestamp }));
            },
          }),
        }),
      }),
    };
  }

  it('returns only documents within the time window', async () => {
    const now = Date.now();
    const docs = [
      { asin: 'B0TEST00001', marketplace: 'DE', basePrice: 80, timestamp: new Date(now - 5 * 24 * 60 * 60 * 1000) },
      { asin: 'B0TEST00001', marketplace: 'DE', basePrice: 90, timestamp: new Date(now - 20 * 24 * 60 * 60 * 1000) },
      // This one is outside a 30-day window (35 days ago)
      { asin: 'B0TEST00001', marketplace: 'DE', basePrice: 999, timestamp: new Date(now - 35 * 24 * 60 * 60 * 1000) },
    ];
    const db = makeMockDb(docs);
    const result = await getRollingWindow(db, 'B0TEST00001', 'DE', 30);
    // The 35-day-old entry should be excluded
    assert.equal(result.length, 2);
    assert.ok(result.every((r) => r.basePrice !== 999));
  });

  it('returns empty array when no documents match', async () => {
    const db = makeMockDb([]);
    const result = await getRollingWindow(db, 'B0EMPTY0001', 'IT', 30);
    assert.deepEqual(result, []);
  });

  it('throws when db is missing', async () => {
    await assert.rejects(
      () => getRollingWindow(null, 'B0TEST00001', 'DE'),
      { message: 'getRollingWindow: db, asin, and marketplace are required' }
    );
  });
});
