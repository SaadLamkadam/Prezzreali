/**
 * Tests for the stochastic timing helper.
 *
 * The point of humanDelayMs is to break the deterministic timing fingerprint
 * that ML bot-detectors latch onto. These tests verify the distribution has
 * the right shape, not the exact values — pseudo-random output cannot be
 * asserted point-wise.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { humanDelayMs } from './timing.js';

function sample(n, base, opts = {}) {
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = humanDelayMs(base, opts);
  return out;
}

function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stddev(xs) {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

describe('humanDelayMs', () => {
  it('returns the floor when base is below the floor and no reading pause fires', () => {
    // Force deterministic RNG that never triggers reading pause and stays
    // in the lower half of the jitter range.
    const rng = () => 0.49; // jitter = (0.49-0.5)*2*base*0.4 = -0.008*base ≈ 0
    const out = humanDelayMs(100, { rng, minMs: 500 });
    assert.equal(out, 500);
  });

  it('mean is approximately the base over a large sample (1000 draws, no reading pause)', () => {
    const xs = sample(1000, 1500, { readingPauseProb: 0 });
    const m = mean(xs);
    // ±5% of base is plenty of headroom for a 1000-draw stochastic check.
    assert.ok(m > 1500 * 0.95 && m < 1500 * 1.05, `mean ${m} not near 1500 ±5%`);
  });

  it('stddev is non-zero — timing is actually randomized', () => {
    const xs = sample(500, 1500, { readingPauseProb: 0 });
    assert.ok(stddev(xs) > 100, 'expected stddev > 100ms');
  });

  it('all draws respect minMs floor', () => {
    const xs = sample(500, 600, { variancePct: 0.9, readingPauseProb: 0, minMs: 500 });
    assert.ok(Math.min(...xs) >= 500, `min ${Math.min(...xs)} fell below 500`);
  });

  it('reading pause fires roughly at the configured probability', () => {
    // 30% reading pause, deterministic detection: a draw above base*1.5 is
    // almost certainly a reading-pause draw (variance alone is ±40%).
    const N = 1000;
    const xs = sample(N, 1500, { readingPauseProb: 0.3, readingPauseMaxMs: 8000 });
    const longCount = xs.filter((v) => v > 1500 * 1.5).length;
    // Allow wide tolerance: actual rate should be 0.3 ± 0.1 over 1000 draws.
    assert.ok(longCount > N * 0.15 && longCount < N * 0.45, `long-draw count ${longCount} out of plausible range`);
  });

  it('readingPauseProb=0 produces no reading pause spikes', () => {
    const N = 1000;
    const xs = sample(N, 1500, { readingPauseProb: 0, variancePct: 0.4 });
    // Without reading pause, max is bounded by base + base*variancePct.
    const max = Math.max(...xs);
    assert.ok(max <= 1500 * 1.4 + 1, `max ${max} exceeded variance ceiling`);
  });

  it('is deterministic when rng is fixed (regression-friendly)', () => {
    const seq = [0.1, 0.9, 0.2, 0.8, 0.5];
    let i = 0;
    const rng = () => seq[i++ % seq.length];
    const a = humanDelayMs(2000, { rng });
    i = 0;
    const b = humanDelayMs(2000, { rng });
    assert.equal(a, b);
  });
});
