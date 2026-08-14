/**
 * Tests for the time-aware throughput scheduler.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getThroughputMultiplier,
  getGlobalMultiplier,
  scaleBatch,
  PEAK_MULTIPLIER,
  VALLEY_MULTIPLIER,
  DEFAULT_MULTIPLIER,
  BATCH_FLOOR,
  BATCH_CEILING,
} from './throughputSchedule.js';

describe('getThroughputMultiplier', () => {
  it('returns the VALLEY multiplier during DE valley hours (02-05 UTC)', () => {
    for (const h of [2, 3, 4, 5]) {
      assert.equal(getThroughputMultiplier('DE', h), VALLEY_MULTIPLIER, `DE hour ${h} should be valley`);
    }
  });

  it('returns the PEAK multiplier during DE peak hours (09, 11, 18, 21 UTC)', () => {
    for (const h of [9, 11, 18, 21]) {
      assert.equal(getThroughputMultiplier('DE', h), PEAK_MULTIPLIER, `DE hour ${h} should be peak`);
    }
  });

  it('returns DEFAULT for hours outside peak/valley', () => {
    assert.equal(getThroughputMultiplier('DE', 7), DEFAULT_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 14), DEFAULT_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 23), DEFAULT_MULTIPLIER);
  });

  it('returns DEFAULT for unknown marketplace', () => {
    assert.equal(getThroughputMultiplier('UK', 3), DEFAULT_MULTIPLIER);
    assert.equal(getThroughputMultiplier('', 3), DEFAULT_MULTIPLIER);
  });

  it('returns DEFAULT when hour is invalid', () => {
    assert.equal(getThroughputMultiplier('DE', -1), DEFAULT_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 24), DEFAULT_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 'three'), DEFAULT_MULTIPLIER);
  });

  it('FR valley starts an hour earlier than DE/IT/ES (per spec)', () => {
    assert.equal(getThroughputMultiplier('FR', 1), VALLEY_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 1), DEFAULT_MULTIPLIER);
  });

  it('ES peak shifted later than DE/IT (Spain prime-time slips)', () => {
    assert.equal(getThroughputMultiplier('ES', 22), PEAK_MULTIPLIER);
    assert.equal(getThroughputMultiplier('DE', 22), DEFAULT_MULTIPLIER);
  });
});

describe('getGlobalMultiplier', () => {
  it('returns valley multiplier at hour 3 (all four markets are in valley)', () => {
    assert.equal(getGlobalMultiplier(3), VALLEY_MULTIPLIER);
  });

  it('returns peak multiplier at hour 10 — IT/DE/ES at peak even though FR is also at peak', () => {
    // hour 10: DE=default(11 only), FR=peak, IT=default(11 only), ES=peak.
    // Actually DE peak is [9,11,18,21]; 10 is default. So MIN is peak (FR + ES).
    assert.equal(getGlobalMultiplier(10), PEAK_MULTIPLIER);
  });

  it('returns the lowest multiplier across markets (conservative)', () => {
    // hour 18: DE peak, IT peak, FR peak, ES default → min = peak.
    assert.equal(getGlobalMultiplier(18), PEAK_MULTIPLIER);
  });

  it('returns DEFAULT when no market is in any special window', () => {
    // hour 15 — no peak or valley anywhere.
    assert.equal(getGlobalMultiplier(15), DEFAULT_MULTIPLIER);
  });
});

describe('scaleBatch', () => {
  it('amplifies during valley hours and respects ceiling', () => {
    // 16 * 2.0 = 32 — exactly at the ceiling.
    assert.equal(scaleBatch(16, 3), 32);
  });

  it('throttles during peak hours and respects floor', () => {
    // 16 * 0.3 = 4.8 → rounds to 5, above floor of 3.
    assert.equal(scaleBatch(16, 9), 5);
  });

  it('clamps to BATCH_CEILING when scaled value exceeds it', () => {
    // 30 * 2.0 = 60, ceiling is 32.
    assert.equal(scaleBatch(30, 3), BATCH_CEILING);
  });

  it('clamps to BATCH_FLOOR when scaled value falls below it', () => {
    // 5 * 0.3 = 1.5 → rounds to 2 → clamped up to floor (3).
    assert.equal(scaleBatch(5, 9), BATCH_FLOOR);
  });

  it('returns floor for invalid base inputs', () => {
    assert.equal(scaleBatch(0, 3), BATCH_FLOOR);
    assert.equal(scaleBatch(-5, 3), BATCH_FLOOR);
    assert.equal(scaleBatch(NaN, 3), BATCH_FLOOR);
  });

  it('returns the base when no window applies (default multiplier 1.0)', () => {
    assert.equal(scaleBatch(16, 15), 16);
  });

  it('honours custom floor/ceiling in opts', () => {
    assert.equal(scaleBatch(50, 3, { min: 5, max: 40 }), 40); // would be 100, clamp to 40
    assert.equal(scaleBatch(1, 9, { min: 10, max: 50 }), 10); // 0.3 → clamp up to 10
  });
});
