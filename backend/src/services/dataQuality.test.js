/**
 * Tests for the inferred-free FP alert threshold logic.
 *
 * The aggregator itself is mostly Mongo aggregation — those paths run
 * against a real DB in integration tests. Here we lock the small but
 * critical decision: when do we fire the FP alert?
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldAlertOnInferredFree,
  INFERRED_FREE_FP_THRESHOLD,
  INFERRED_FREE_MIN_SAMPLE,
  MATCH_RATE_MIN_SAMPLE,
} from './dataQuality.js';

describe('shouldAlertOnInferredFree', () => {
  it('does not fire below the minimum sample size', () => {
    assert.equal(
      shouldAlertOnInferredFree({
        total: INFERRED_FREE_MIN_SAMPLE - 1,
        inferredFreeRate: 0.5,
      }),
      false
    );
  });

  it('does not fire at or below the threshold even with large samples', () => {
    assert.equal(
      shouldAlertOnInferredFree({
        total: 10_000,
        inferredFreeRate: INFERRED_FREE_FP_THRESHOLD,
      }),
      false
    );
  });

  it('fires when both threshold and sample size are exceeded', () => {
    assert.equal(
      shouldAlertOnInferredFree({
        total: INFERRED_FREE_MIN_SAMPLE,
        inferredFreeRate: INFERRED_FREE_FP_THRESHOLD + 0.001,
      }),
      true
    );
  });

  it('threshold is set to a sane value (0.5%–10%)', () => {
    assert.ok(INFERRED_FREE_FP_THRESHOLD > 0.005);
    assert.ok(INFERRED_FREE_FP_THRESHOLD < 0.1);
  });
});

describe('MATCH_RATE_MIN_SAMPLE', () => {
  it('is large enough that a single answer can\'t swing the rate by more than ~3 points', () => {
    // With N=30, one flip moves the rate by 1/30 ≈ 3.3%. Below that
    // the public number is too noisy to publish.
    assert.ok(MATCH_RATE_MIN_SAMPLE >= 30);
  });

  it('is small enough that we can publish within ~1 month of moderate traffic', () => {
    // 30 decisive responses in 30 days = ~1/day, achievable from a
    // small audience. Anything above 200 would gate publishing
    // indefinitely on traffic.
    assert.ok(MATCH_RATE_MIN_SAMPLE <= 200);
  });
});
