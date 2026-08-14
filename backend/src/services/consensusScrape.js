/**
 * Consensus scrape — pure decision layer.
 *
 * The point of consensus scraping is to make sure a "suspect" price (one
 * that priceSanity flagged, or one that diverges sharply from history)
 * is not the product of one bad session. Before we write that snapshot
 * as confirmed, a second scrape on a different session must agree.
 *
 * This module is the decision layer:
 *   - classifyObservation classifies a single fresh observation as either
 *     trustable on its own, suspect (needs consensus), or unusable.
 *   - resolveConsensus takes two independent observations and decides:
 *     agree / disagree / inconclusive.
 *
 * Pure functions. No IO. The worker that actually queues + drains
 * pendingConsensus rows + invokes the second scrape lives elsewhere
 * (consensusWorker.js — separate commit).
 *
 * Trust semantics:
 *   - Consensus is an *accuracy* check, not a *delivery* check. It
 *     never elevates shippingPriceSource on its own. A consensus-agree
 *     outcome preserves the trust state that both observations already
 *     carried (Product Truth Rule #1).
 *   - A consensus-disagree outcome must NOT write a snapshot. Better
 *     no-data than fabricated data.
 *   - Consensus-inconclusive (second scrape failed) does not write
 *     either; the original observation stays in pendingConsensus for
 *     a retry on the next worker tick.
 */

const CONFIRMED_TRUST_STATES = new Set(['confirmed', 'cart-simulated']);

export const DEFAULT_AGREEMENT_TOLERANCE = 0.02; // 2%
export const DEFAULT_DRIFT_THRESHOLD = 0.25;     // 25% vs last confirmed

/**
 * Classify a single scrape observation against the last confirmed
 * snapshot. Pure function.
 *
 * Outcomes:
 *   'trust'      — observation is fine to write as confirmed directly.
 *   'suspect'    — large drift vs last confirmed OR caller-flagged
 *                  priceConsistencyWarning. Needs a second-session
 *                  confirmation before writing.
 *   'unusable'   — missing total / non-confirmed trust state /
 *                  unparseable total. Caller's existing snapshot path
 *                  handles it; consensus does not apply.
 *
 * @param {{
 *   newTotal: number|null,
 *   newTrust: string|null,
 *   priorConfirmedTotal?: number|null,
 *   priceConsistencyWarning?: boolean,
 *   driftThreshold?: number,
 * }} input
 * @returns {{
 *   outcome: 'trust' | 'suspect' | 'unusable',
 *   driftRatio: number|null,
 *   reasons: string[],
 * }}
 */
export function classifyObservation({
  newTotal,
  newTrust,
  priorConfirmedTotal = null,
  priceConsistencyWarning = false,
  driftThreshold = DEFAULT_DRIFT_THRESHOLD,
}) {
  const reasons = [];

  if (typeof newTotal !== 'number' || newTotal <= 0) {
    return { outcome: 'unusable', driftRatio: null, reasons: ['no-total'] };
  }
  if (!CONFIRMED_TRUST_STATES.has(newTrust)) {
    return { outcome: 'unusable', driftRatio: null, reasons: ['trust-not-confirmed'] };
  }

  if (priceConsistencyWarning === true) {
    reasons.push('price-consistency-warning');
  }

  let driftRatio = null;
  if (typeof priorConfirmedTotal === 'number' && priorConfirmedTotal > 0) {
    driftRatio = Math.abs(newTotal - priorConfirmedTotal) / priorConfirmedTotal;
    if (driftRatio > driftThreshold) {
      reasons.push(`drift-${driftRatio.toFixed(3)}`);
    }
  }

  if (reasons.length === 0) {
    return { outcome: 'trust', driftRatio, reasons: [] };
  }
  return { outcome: 'suspect', driftRatio, reasons };
}

/**
 * Resolve two independent observations.
 *
 * Inputs are the totals + trust states from two independent sessions.
 * Returns the decision the caller needs:
 *   - 'agree' — both totals within tolerance, both confirmed: write as
 *     confirmed (using the second observation's total as the consensus
 *     value; both are valid, both within tolerance).
 *   - 'disagree' — confirmed totals diverge beyond tolerance: do NOT
 *     write. Surface for review.
 *   - 'inconclusive' — second observation lacks a confirmed total
 *     (session failed mid-flight, hit a captcha, etc.). Caller should
 *     keep the row in pendingConsensus and retry later.
 *
 * Tolerance is symmetric on the larger of the two totals to avoid
 * lopsided judgments when the values are close.
 *
 * @param {{
 *   firstTotal: number|null,
 *   firstTrust: string|null,
 *   secondTotal: number|null,
 *   secondTrust: string|null,
 *   tolerance?: number,
 * }} input
 * @returns {{
 *   outcome: 'agree' | 'disagree' | 'inconclusive',
 *   consensusTotal: number|null,
 *   diffRatio: number|null,
 *   reasons: string[],
 * }}
 */
export function resolveConsensus({
  firstTotal,
  firstTrust,
  secondTotal,
  secondTrust,
  tolerance = DEFAULT_AGREEMENT_TOLERANCE,
}) {
  if (typeof firstTotal !== 'number' || firstTotal <= 0) {
    return { outcome: 'inconclusive', consensusTotal: null, diffRatio: null, reasons: ['first-no-total'] };
  }
  if (!CONFIRMED_TRUST_STATES.has(firstTrust)) {
    return { outcome: 'inconclusive', consensusTotal: null, diffRatio: null, reasons: ['first-trust-not-confirmed'] };
  }
  if (typeof secondTotal !== 'number' || secondTotal <= 0) {
    return { outcome: 'inconclusive', consensusTotal: null, diffRatio: null, reasons: ['second-no-total'] };
  }
  if (!CONFIRMED_TRUST_STATES.has(secondTrust)) {
    return { outcome: 'inconclusive', consensusTotal: null, diffRatio: null, reasons: ['second-trust-not-confirmed'] };
  }

  const denom = Math.max(firstTotal, secondTotal);
  const diffRatio = Math.abs(firstTotal - secondTotal) / denom;

  if (diffRatio <= tolerance) {
    // Both confirmed + within tolerance. Use the second total as the
    // consensus value (more recent), but either would be defensible.
    return {
      outcome: 'agree',
      consensusTotal: secondTotal,
      diffRatio,
      reasons: [],
    };
  }
  return {
    outcome: 'disagree',
    consensusTotal: null,
    diffRatio,
    reasons: [`diff-${diffRatio.toFixed(3)}`],
  };
}
