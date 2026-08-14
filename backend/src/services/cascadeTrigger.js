/**
 * Marketplace cascade trigger.
 *
 * When a confirmed price change lands in one marketplace, Amazon usually
 * re-prices the same ASIN in adjacent EU marketplaces within a few hours.
 * The cascade trigger pre-queues those marketplaces at staggered offsets
 * so the refresh worker hits them while the change is fresh.
 *
 * This module is the decision layer:
 *   - computePriceDelta — pure delta math, classifies as confirmed change
 *     or noise.
 *   - computeCascadeTargets — pure: given a source marketplace + ASIN +
 *     confirmed delta, returns the list of (marketplace, scheduledFor,
 *     reason) cascade entries to enqueue.
 *
 * No IO in this file. The hookup into writeConfirmedOfferSnapshot's caller
 * lives elsewhere (or in a follow-up PR) so cascade detection can ship
 * standalone and be tested in isolation.
 *
 * Trust semantics:
 *   - Cascade only fires for confirmed Malta-deliverable price changes
 *     (shippingPriceSource ∈ {confirmed, cart-simulated}). It must NEVER
 *     fire from estimated / inferred shipping deltas — that would amplify
 *     scrape pressure on signal we already know is unreliable. (Product
 *     Truth Rule #1.)
 *   - Cascade is a hint to the refresh worker, not a price source.
 *     It never elevates shippingPriceSource on the target marketplaces.
 */

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES', 'UK'];

/**
 * Source → target offsets. DE is the EU bellwether marketplace; price
 * changes there reliably propagate to IT, FR, ES within ~2-6h. Offsets
 * are conservative — we want to scrape while the change is real, not
 * the same minute the original signal landed.
 *
 * Offsets that share a row are scraped on different cycles to avoid all
 * four marketplaces hammering Amazon simultaneously.
 *
 * Format: hours after the source change.
 */
export const CASCADE_OFFSETS_HOURS = Object.freeze({
  DE: { IT: 2, FR: 4, ES: 6 },
  IT: { DE: 2, FR: 3, ES: 5 },
  FR: { DE: 3, IT: 4, ES: 5 },
  ES: { DE: 4, IT: 5, FR: 6 },
  UK: {}, // UK is geographically + tax-wise separate; do not cascade.
});

/**
 * Default threshold below which we treat a price diff as noise (decimal
 * rounding, currency drift). Above this, a confirmed total delta triggers
 * cascade. Configurable per call.
 */
export const DEFAULT_DELTA_THRESHOLD = 0.02; // 2%

/**
 * Trust states that are valid cascade triggers. Mirrors Product Truth
 * Rule #1 — never cascade from estimated / inferred deliveries.
 */
const CONFIRMED_TRUST_STATES = new Set(['confirmed', 'cart-simulated']);

/**
 * Pure delta math. Returns:
 *   - 'no-prior'           prior snapshot missing or its total is null
 *   - 'not-confirmed'      either side lacks a confirmed trust state
 *   - 'noise'              delta ratio below threshold
 *   - 'delta'              real confirmed change
 *
 * @param {{
 *   priorTotal: number|null,
 *   newTotal: number|null,
 *   priorTrust: string|null,
 *   newTrust: string|null,
 *   threshold?: number,
 * }} input
 * @returns {{
 *   verdict: 'no-prior'|'not-confirmed'|'noise'|'delta',
 *   ratio: number|null,
 * }}
 */
export function computePriceDelta({
  priorTotal,
  newTotal,
  priorTrust,
  newTrust,
  threshold = DEFAULT_DELTA_THRESHOLD,
}) {
  if (typeof newTotal !== 'number' || newTotal <= 0) {
    return { verdict: 'no-prior', ratio: null };
  }
  if (!CONFIRMED_TRUST_STATES.has(newTrust)) {
    return { verdict: 'not-confirmed', ratio: null };
  }
  if (typeof priorTotal !== 'number' || priorTotal <= 0) {
    return { verdict: 'no-prior', ratio: null };
  }
  if (!CONFIRMED_TRUST_STATES.has(priorTrust)) {
    return { verdict: 'not-confirmed', ratio: null };
  }
  const ratio = Math.abs(newTotal - priorTotal) / priorTotal;
  if (ratio < threshold) return { verdict: 'noise', ratio };
  return { verdict: 'delta', ratio };
}

/**
 * Compute the cascade enqueue targets for a confirmed delta in the given
 * source marketplace. Returns an empty array when:
 *   - sourceMarketplace is not in our offset table
 *   - no offsets configured for the source (e.g. UK)
 *
 * @param {{
 *   asin: string,
 *   sourceMarketplace: string,
 *   ratio: number,
 *   now?: Date,
 * }} input
 * @returns {Array<{
 *   asin: string,
 *   marketplace: string,
 *   scheduledFor: Date,
 *   reason: string,
 * }>}
 */
export function computeCascadeTargets({
  asin,
  sourceMarketplace,
  ratio,
  now = new Date(),
}) {
  if (typeof asin !== 'string' || asin.length === 0) return [];
  if (!MARKETPLACES.includes(sourceMarketplace)) return [];
  const offsets = CASCADE_OFFSETS_HOURS[sourceMarketplace];
  if (!offsets) return [];

  const targets = [];
  for (const [mp, hours] of Object.entries(offsets)) {
    if (mp === sourceMarketplace) continue;
    const scheduledFor = new Date(now.getTime() + hours * 60 * 60 * 1000);
    targets.push({
      asin: asin.toUpperCase(),
      marketplace: mp,
      scheduledFor,
      reason: `cascade-from-${sourceMarketplace}-delta-${ratio.toFixed(3)}`,
    });
  }
  return targets;
}

/**
 * Idempotency check: has this cascade target already been enqueued within
 * the offset window? Pure function over the list of recent enqueues a
 * caller has loaded.
 *
 * Returns true if the target is fresh (i.e. NOT recently enqueued).
 *
 * @param {{ asin: string, marketplace: string }} target
 * @param {Array<{ asin: string, marketplace: string, createdAt: Date|string, reason?: string }>} recentEnqueues
 * @param {number} windowMs    consider enqueues within this many ms "recent"
 * @returns {boolean}
 */
export function shouldEnqueueCascade(target, recentEnqueues, windowMs) {
  if (!target || !Array.isArray(recentEnqueues)) return true;
  if (typeof windowMs !== 'number' || windowMs <= 0) return true;
  const cutoff = Date.now() - windowMs;
  return !recentEnqueues.some((r) => {
    if (!r || r.asin !== target.asin || r.marketplace !== target.marketplace) return false;
    const createdAtMs = r.createdAt instanceof Date
      ? r.createdAt.getTime()
      : new Date(r.createdAt).getTime();
    return Number.isFinite(createdAtMs) && createdAtMs >= cutoff;
  });
}
