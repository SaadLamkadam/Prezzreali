/**
 * cascadeTrigger — pure decision tests.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computePriceDelta,
  computeCascadeTargets,
  shouldEnqueueCascade,
  CASCADE_OFFSETS_HOURS,
  DEFAULT_DELTA_THRESHOLD,
} from './cascadeTrigger.js';

// ─── computePriceDelta ──────────────────────────────────────────────────
describe('computePriceDelta', () => {
  it('no-prior when new total is missing', () => {
    const r = computePriceDelta({ priorTotal: 100, newTotal: null, priorTrust: 'confirmed', newTrust: 'confirmed' });
    assert.equal(r.verdict, 'no-prior');
  });

  it('no-prior when prior total is missing', () => {
    const r = computePriceDelta({ priorTotal: null, newTotal: 100, priorTrust: 'confirmed', newTrust: 'confirmed' });
    assert.equal(r.verdict, 'no-prior');
  });

  it('not-confirmed when prior trust is estimated', () => {
    const r = computePriceDelta({ priorTotal: 100, newTotal: 120, priorTrust: 'estimated', newTrust: 'confirmed' });
    assert.equal(r.verdict, 'not-confirmed');
  });

  it('not-confirmed when new trust is inferred', () => {
    const r = computePriceDelta({ priorTotal: 100, newTotal: 120, priorTrust: 'confirmed', newTrust: 'inferred' });
    assert.equal(r.verdict, 'not-confirmed');
  });

  it('cart-simulated counts as confirmed for cascade purposes', () => {
    const r = computePriceDelta({
      priorTotal: 100, newTotal: 120,
      priorTrust: 'cart-simulated', newTrust: 'cart-simulated',
    });
    assert.equal(r.verdict, 'delta');
  });

  it('mixes confirmed + cart-simulated as both still trustworthy', () => {
    const r = computePriceDelta({
      priorTotal: 100, newTotal: 120,
      priorTrust: 'confirmed', newTrust: 'cart-simulated',
    });
    assert.equal(r.verdict, 'delta');
  });

  it('noise when |delta| / prior is below threshold', () => {
    const r = computePriceDelta({
      priorTotal: 100, newTotal: 101,
      priorTrust: 'confirmed', newTrust: 'confirmed',
    });
    assert.equal(r.verdict, 'noise');
    assert.equal(Number(r.ratio.toFixed(4)), 0.01);
  });

  it('delta when ratio is at or above threshold', () => {
    const r = computePriceDelta({
      priorTotal: 100, newTotal: 103,
      priorTrust: 'confirmed', newTrust: 'confirmed',
      threshold: DEFAULT_DELTA_THRESHOLD,
    });
    assert.equal(r.verdict, 'delta');
    assert.equal(Number(r.ratio.toFixed(2)), 0.03);
  });

  it('delta direction does not matter (drops as well as rises)', () => {
    const up = computePriceDelta({ priorTotal: 100, newTotal: 120, priorTrust: 'confirmed', newTrust: 'confirmed' });
    const down = computePriceDelta({ priorTotal: 120, newTotal: 100, priorTrust: 'confirmed', newTrust: 'confirmed' });
    assert.equal(up.verdict, 'delta');
    assert.equal(down.verdict, 'delta');
  });

  it('treats zero / negative totals as no-prior (defensive)', () => {
    assert.equal(computePriceDelta({ priorTotal: 0, newTotal: 100, priorTrust: 'confirmed', newTrust: 'confirmed' }).verdict, 'no-prior');
    assert.equal(computePriceDelta({ priorTotal: 100, newTotal: 0, priorTrust: 'confirmed', newTrust: 'confirmed' }).verdict, 'no-prior');
    assert.equal(computePriceDelta({ priorTotal: -5, newTotal: 100, priorTrust: 'confirmed', newTrust: 'confirmed' }).verdict, 'no-prior');
  });

  it('respects caller-supplied threshold', () => {
    // 1% diff is "delta" at 0.5% threshold, "noise" at 5%
    const lo = computePriceDelta({ priorTotal: 100, newTotal: 101, priorTrust: 'confirmed', newTrust: 'confirmed', threshold: 0.005 });
    const hi = computePriceDelta({ priorTotal: 100, newTotal: 101, priorTrust: 'confirmed', newTrust: 'confirmed', threshold: 0.05 });
    assert.equal(lo.verdict, 'delta');
    assert.equal(hi.verdict, 'noise');
  });
});

// ─── computeCascadeTargets ──────────────────────────────────────────────
describe('computeCascadeTargets', () => {
  const NOW = new Date('2026-05-14T10:00:00Z');

  it('DE delta cascades to IT(+2h), FR(+4h), ES(+6h)', () => {
    const targets = computeCascadeTargets({
      asin: 'b00xxxxxxx', sourceMarketplace: 'DE', ratio: 0.05, now: NOW,
    });
    assert.equal(targets.length, 3);
    const by = Object.fromEntries(targets.map((t) => [t.marketplace, t]));
    assert.ok(by.IT && by.FR && by.ES);
    assert.equal(by.IT.scheduledFor.getTime(), NOW.getTime() + 2 * 3600 * 1000);
    assert.equal(by.FR.scheduledFor.getTime(), NOW.getTime() + 4 * 3600 * 1000);
    assert.equal(by.ES.scheduledFor.getTime(), NOW.getTime() + 6 * 3600 * 1000);
    // ASIN uppercased
    for (const t of targets) assert.equal(t.asin, 'B00XXXXXXX');
  });

  it('reason encodes source marketplace and ratio', () => {
    const [t] = computeCascadeTargets({
      asin: 'B0XX', sourceMarketplace: 'DE', ratio: 0.123, now: NOW,
    });
    assert.match(t.reason, /^cascade-from-DE-delta-0\.123$/);
  });

  it('UK never cascades (geographically + tax-wise separate)', () => {
    const targets = computeCascadeTargets({
      asin: 'B0XX', sourceMarketplace: 'UK', ratio: 0.05, now: NOW,
    });
    assert.equal(targets.length, 0);
  });

  it('returns [] for unknown source marketplace', () => {
    assert.deepEqual(computeCascadeTargets({ asin: 'B0', sourceMarketplace: 'ZZ', ratio: 0.05 }), []);
  });

  it('returns [] for missing/empty asin', () => {
    assert.deepEqual(computeCascadeTargets({ asin: '', sourceMarketplace: 'DE', ratio: 0.05 }), []);
    assert.deepEqual(computeCascadeTargets({ asin: null, sourceMarketplace: 'DE', ratio: 0.05 }), []);
  });

  it('does not include the source marketplace in its own cascade', () => {
    const targets = computeCascadeTargets({ asin: 'B0XX', sourceMarketplace: 'IT', ratio: 0.05, now: NOW });
    assert.equal(targets.length, 3);
    assert.ok(targets.every((t) => t.marketplace !== 'IT'));
  });

  it('CASCADE_OFFSETS_HOURS is frozen (locked schedule)', () => {
    assert.throws(() => {
      CASCADE_OFFSETS_HOURS.DE = {};
    });
  });
});

// ─── shouldEnqueueCascade (idempotency) ─────────────────────────────────
describe('shouldEnqueueCascade', () => {
  const target = { asin: 'B0XX', marketplace: 'IT' };
  const HOUR_MS = 60 * 60 * 1000;

  it('returns true when no prior enqueues exist', () => {
    assert.equal(shouldEnqueueCascade(target, [], 6 * HOUR_MS), true);
  });

  it('returns false when a matching enqueue is within the window', () => {
    const recent = [{ asin: 'B0XX', marketplace: 'IT', createdAt: new Date(Date.now() - 1 * HOUR_MS) }];
    assert.equal(shouldEnqueueCascade(target, recent, 6 * HOUR_MS), false);
  });

  it('returns true when matching enqueue is older than window', () => {
    const recent = [{ asin: 'B0XX', marketplace: 'IT', createdAt: new Date(Date.now() - 10 * HOUR_MS) }];
    assert.equal(shouldEnqueueCascade(target, recent, 6 * HOUR_MS), true);
  });

  it('ignores enqueues for a different ASIN or marketplace', () => {
    const recent = [
      { asin: 'B0YY', marketplace: 'IT', createdAt: new Date(Date.now() - 1 * HOUR_MS) },
      { asin: 'B0XX', marketplace: 'FR', createdAt: new Date(Date.now() - 1 * HOUR_MS) },
    ];
    assert.equal(shouldEnqueueCascade(target, recent, 6 * HOUR_MS), true);
  });

  it('handles createdAt as ISO string', () => {
    const recent = [
      { asin: 'B0XX', marketplace: 'IT', createdAt: new Date(Date.now() - 1 * HOUR_MS).toISOString() },
    ];
    assert.equal(shouldEnqueueCascade(target, recent, 6 * HOUR_MS), false);
  });

  it('treats bad inputs as "enqueue" (defensive — better to over-cascade than under)', () => {
    assert.equal(shouldEnqueueCascade(null, [], 100), true);
    assert.equal(shouldEnqueueCascade(target, null, 100), true);
    assert.equal(shouldEnqueueCascade(target, [], 0), true);
    assert.equal(shouldEnqueueCascade(target, [], -1), true);
  });
});
