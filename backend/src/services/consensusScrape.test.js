/**
 * consensusScrape — pure decision tests.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyObservation,
  resolveConsensus,
  DEFAULT_AGREEMENT_TOLERANCE,
  DEFAULT_DRIFT_THRESHOLD,
} from './consensusScrape.js';

// ─── classifyObservation ────────────────────────────────────────────────
describe('classifyObservation', () => {
  it('trust when total is confirmed and no warnings, no prior to drift from', () => {
    const r = classifyObservation({
      newTotal: 100,
      newTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'trust');
    assert.equal(r.reasons.length, 0);
  });

  it('trust when within drift threshold of prior confirmed', () => {
    const r = classifyObservation({
      newTotal: 110,
      newTrust: 'confirmed',
      priorConfirmedTotal: 100, // 10% drift, below 25% threshold
    });
    assert.equal(r.outcome, 'trust');
    assert.equal(Number(r.driftRatio.toFixed(2)), 0.10);
  });

  it('suspect when drift exceeds threshold', () => {
    const r = classifyObservation({
      newTotal: 150,
      newTrust: 'confirmed',
      priorConfirmedTotal: 100, // 50% drift
    });
    assert.equal(r.outcome, 'suspect');
    assert.ok(r.reasons.some((s) => s.startsWith('drift-')));
  });

  it('suspect when caller flags priceConsistencyWarning', () => {
    const r = classifyObservation({
      newTotal: 100,
      newTrust: 'confirmed',
      priceConsistencyWarning: true,
    });
    assert.equal(r.outcome, 'suspect');
    assert.ok(r.reasons.includes('price-consistency-warning'));
  });

  it('suspect combines multiple reasons', () => {
    const r = classifyObservation({
      newTotal: 200,
      newTrust: 'confirmed',
      priorConfirmedTotal: 100, // 100% drift
      priceConsistencyWarning: true,
    });
    assert.equal(r.outcome, 'suspect');
    assert.equal(r.reasons.length, 2);
    assert.ok(r.reasons.includes('price-consistency-warning'));
    assert.ok(r.reasons.some((s) => s.startsWith('drift-')));
  });

  it('unusable when total is missing', () => {
    assert.equal(
      classifyObservation({ newTotal: null, newTrust: 'confirmed' }).outcome,
      'unusable'
    );
    assert.equal(
      classifyObservation({ newTotal: 0, newTrust: 'confirmed' }).outcome,
      'unusable'
    );
    assert.equal(
      classifyObservation({ newTotal: -5, newTrust: 'confirmed' }).outcome,
      'unusable'
    );
  });

  it('unusable when trust is not in CONFIRMED set', () => {
    for (const t of ['estimated', 'inferred', 'missing', 'stale', null, '']) {
      assert.equal(
        classifyObservation({ newTotal: 100, newTrust: t }).outcome,
        'unusable',
        `trust=${JSON.stringify(t)} should be unusable`
      );
    }
  });

  it('cart-simulated counts as confirmed', () => {
    assert.equal(
      classifyObservation({ newTotal: 100, newTrust: 'cart-simulated' }).outcome,
      'trust'
    );
  });

  it('respects custom driftThreshold', () => {
    // 10% drift is "suspect" at 5% threshold, "trust" at 25% (default)
    const tight = classifyObservation({
      newTotal: 110, newTrust: 'confirmed', priorConfirmedTotal: 100, driftThreshold: 0.05,
    });
    const loose = classifyObservation({
      newTotal: 110, newTrust: 'confirmed', priorConfirmedTotal: 100, driftThreshold: 0.25,
    });
    assert.equal(tight.outcome, 'suspect');
    assert.equal(loose.outcome, 'trust');
  });

  it('ignores priorConfirmedTotal when null/missing/non-positive', () => {
    const noPrior = classifyObservation({ newTotal: 100, newTrust: 'confirmed', priorConfirmedTotal: null });
    const zeroPrior = classifyObservation({ newTotal: 100, newTrust: 'confirmed', priorConfirmedTotal: 0 });
    const negPrior = classifyObservation({ newTotal: 100, newTrust: 'confirmed', priorConfirmedTotal: -10 });
    assert.equal(noPrior.outcome, 'trust');
    assert.equal(zeroPrior.outcome, 'trust');
    assert.equal(negPrior.outcome, 'trust');
    assert.equal(noPrior.driftRatio, null);
    assert.equal(zeroPrior.driftRatio, null);
  });
});

// ─── resolveConsensus ───────────────────────────────────────────────────
describe('resolveConsensus', () => {
  it('agree when both totals within tolerance and both confirmed', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 101, secondTrust: 'confirmed', // 1% diff < 2%
    });
    assert.equal(r.outcome, 'agree');
    assert.equal(r.consensusTotal, 101); // second wins (more recent)
    assert.ok(r.diffRatio <= DEFAULT_AGREEMENT_TOLERANCE);
  });

  it('agree when totals are identical', () => {
    const r = resolveConsensus({
      firstTotal: 99.99, firstTrust: 'confirmed',
      secondTotal: 99.99, secondTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'agree');
    assert.equal(r.diffRatio, 0);
  });

  it('disagree when totals diverge beyond tolerance', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 150, secondTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'disagree');
    assert.equal(r.consensusTotal, null);
    assert.ok(r.reasons.some((s) => s.startsWith('diff-')));
  });

  it('inconclusive when second total is missing', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: null, secondTrust: null,
    });
    assert.equal(r.outcome, 'inconclusive');
    assert.equal(r.consensusTotal, null);
    assert.ok(r.reasons.includes('second-no-total'));
  });

  it('inconclusive when first total is missing', () => {
    const r = resolveConsensus({
      firstTotal: null, firstTrust: null,
      secondTotal: 100, secondTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'inconclusive');
    assert.ok(r.reasons.includes('first-no-total'));
  });

  it('inconclusive when second trust is estimated/inferred (untrustworthy)', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 100, secondTrust: 'estimated',
    });
    assert.equal(r.outcome, 'inconclusive');
    assert.ok(r.reasons.includes('second-trust-not-confirmed'));
  });

  it('inconclusive when first trust is not confirmed', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'inferred',
      secondTotal: 100, secondTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'inconclusive');
    assert.ok(r.reasons.includes('first-trust-not-confirmed'));
  });

  it('mixes confirmed + cart-simulated as both still trustworthy', () => {
    const r = resolveConsensus({
      firstTotal: 100, firstTrust: 'cart-simulated',
      secondTotal: 100, secondTrust: 'confirmed',
    });
    assert.equal(r.outcome, 'agree');
  });

  it('respects custom tolerance', () => {
    // 3% diff: 'disagree' at default 2%, 'agree' at 5%
    const tight = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 103, secondTrust: 'confirmed',
    });
    const loose = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 103, secondTrust: 'confirmed',
      tolerance: 0.05,
    });
    assert.equal(tight.outcome, 'disagree');
    assert.equal(loose.outcome, 'agree');
  });

  it('tolerance is computed against the larger total (symmetric)', () => {
    // diff=2, max=102 → 2/102 ≈ 0.0196 < 0.02 → agree
    const a = resolveConsensus({
      firstTotal: 100, firstTrust: 'confirmed',
      secondTotal: 102, secondTrust: 'confirmed',
    });
    assert.equal(a.outcome, 'agree');
    // Reversed: max=102 unchanged, still agree
    const b = resolveConsensus({
      firstTotal: 102, firstTrust: 'confirmed',
      secondTotal: 100, secondTrust: 'confirmed',
    });
    assert.equal(b.outcome, 'agree');
  });

  it('rejects non-positive totals (defensive)', () => {
    assert.equal(
      resolveConsensus({ firstTotal: 0, firstTrust: 'confirmed', secondTotal: 100, secondTrust: 'confirmed' }).outcome,
      'inconclusive'
    );
    assert.equal(
      resolveConsensus({ firstTotal: 100, firstTrust: 'confirmed', secondTotal: -5, secondTrust: 'confirmed' }).outcome,
      'inconclusive'
    );
  });
});

// ─── public surface sanity ──────────────────────────────────────────────
describe('consensusScrape public surface', () => {
  it('exposes documented constants', () => {
    assert.equal(typeof DEFAULT_AGREEMENT_TOLERANCE, 'number');
    assert.equal(typeof DEFAULT_DRIFT_THRESHOLD, 'number');
    assert.ok(DEFAULT_AGREEMENT_TOLERANCE < DEFAULT_DRIFT_THRESHOLD);
  });
});
