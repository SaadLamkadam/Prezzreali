/**
 * Pure-function tests for the hot-queries derivation logic.
 *
 * The integration with Mongo (upsert, analytics aggregation) is exercised
 * by the existing search.test.js + analytics.test.js suites that boot a
 * real connection. These tests cover the priority math + seed-list shape.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { priorityFromCount } from './deriveHotQueries.js';
import { SEED_QUERIES } from '../services/hotQueries.js';

describe('priorityFromCount', () => {
  it('returns 0 for non-numeric or non-positive counts', () => {
    assert.equal(priorityFromCount(0), 0);
    assert.equal(priorityFromCount(-1), 0);
    assert.equal(priorityFromCount(NaN), 0);
    assert.equal(priorityFromCount(Infinity), 0);
    assert.equal(priorityFromCount('a'), 0);
  });

  it('returns log10 buckets for typical traffic', () => {
    assert.equal(priorityFromCount(1), 0);
    assert.equal(priorityFromCount(9), 0);
    assert.equal(priorityFromCount(10), 1);
    assert.equal(priorityFromCount(99), 1);
    assert.equal(priorityFromCount(100), 2);
    assert.equal(priorityFromCount(1000), 3);
    assert.equal(priorityFromCount(9999), 3);
    assert.equal(priorityFromCount(10000), 4);
  });

  it('caps at 10 so a viral query can\'t starve the queue', () => {
    assert.equal(priorityFromCount(1e15), 10);
  });

  it('always sits below the seed priority of 100', () => {
    // Seeds are upserted at priority 100; derived queries should never
    // reach that floor regardless of count.
    assert.ok(priorityFromCount(1e20) < 100);
  });
});

describe('SEED_QUERIES', () => {
  it('contains only valid lower-cased non-empty strings', () => {
    assert.ok(Array.isArray(SEED_QUERIES));
    assert.ok(SEED_QUERIES.length > 0);
    for (const q of SEED_QUERIES) {
      assert.equal(typeof q, 'string');
      assert.ok(q.length >= 2, `Seed query too short: ${q}`);
      assert.ok(q.length <= 80, `Seed query too long: ${q}`);
      assert.equal(q, q.trim(), `Seed query has whitespace: ${q}`);
    }
  });

  it('has no duplicates', () => {
    const lower = SEED_QUERIES.map((q) => q.toLowerCase());
    assert.equal(new Set(lower).size, lower.length, 'Duplicate seed queries');
  });
});
