import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import TruthFirstEngine from './truth-first-engine.js';

// ── G1: _getMockDiscoveryCandidates production guard ─────────────────────────

describe('TruthFirstEngine._getMockDiscoveryCandidates — production guard', () => {
  let engine;

  beforeEach(() => {
    engine = new TruthFirstEngine();
  });

  it('returns [] in production NODE_ENV', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const result = engine._getMockDiscoveryCandidates('iphone');
      assert.deepEqual(result, []);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('returns [] in production even for known mock keys', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      assert.deepEqual(engine._getMockDiscoveryCandidates('macbook'), []);
      assert.deepEqual(engine._getMockDiscoveryCandidates('airpods'), []);
      assert.deepEqual(engine._getMockDiscoveryCandidates('unknownkey'), []);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('returns non-empty candidates in test/development', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const result = engine._getMockDiscoveryCandidates('iphone');
      assert.ok(result.length > 0, 'should return mock candidates in test mode');
      // Verify returned objects have the expected shape
      const candidate = result[0];
      assert.ok(typeof candidate.asin === 'string');
      assert.ok(candidate.asin.length > 0);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('returns non-empty candidates when NODE_ENV is undefined', () => {
    const original = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    try {
      const result = engine._getMockDiscoveryCandidates('macbook');
      assert.ok(result.length > 0);
    } finally {
      if (original !== undefined) {
        process.env.NODE_ENV = original;
      }
    }
  });

  it('returned mock candidates do not surface fake ASINs when production guard fires', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      // Known fake ASINs from the mock data
      const fakeAsins = ['B0DHF4Z89H', 'B0CHXFT2Z8', 'B0CHHRD529',
        'B0D5L3NQJX', 'B0CM5LYRM9', 'B0CHXFT111', 'B0CHXFT222', 'B00000000X'];
      const result = engine._getMockDiscoveryCandidates('iphone');
      const resultAsins = result.map((c) => c.asin);
      for (const fakeAsin of fakeAsins) {
        assert.ok(!resultAsins.includes(fakeAsin), `fake ASIN ${fakeAsin} must not appear in production`);
      }
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});
