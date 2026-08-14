/**
 * pending_consensus queue — staging area for observations that need a
 * second-session confirmation before being written as confirmed.
 *
 * Flow:
 *   1. Caller (priceSanity / future Phase 5c hook) detects a suspect
 *      observation and calls enqueueForConsensus.
 *   2. consensusWorker.tickOnce claims one pending row at a time,
 *      atomically locking it with a TTL.
 *   3. Worker runs a second scrape on an independent session, calls
 *      resolveConsensus, and calls resolvePendingConsensus with the
 *      outcome (agree | disagree | inconclusive).
 *   4. The OfferSnapshot write only happens on 'agree' — disagree and
 *      inconclusive resolve to status markers, never a snapshot write.
 *
 * Schema (pending_consensus collection):
 *   { asin, marketplace,
 *     firstObservation: { total, trust, attemptId, observedAt },
 *     status: 'pending' | 'in_progress' | 'resolved-agree'
 *            | 'resolved-disagree' | 'resolved-inconclusive' | 'dropped',
 *     reasons: string[],           // from classifyObservation
 *     attempts: number,            // worker tick attempts on this row
 *     maxAttempts: number,         // retry cap
 *     lockExpiresAt: Date|null,    // TTL lock while in_progress
 *     resolvedAt: Date|null,
 *     resolvedDiffRatio: number|null,
 *     resolvedConsensusTotal: number|null,
 *     createdAt, updatedAt
 *   }
 *
 * Trust semantics:
 *   This collection holds observations that have NOT yet been written
 *   to offer_snapshots. The existing snapshot read path is unchanged —
 *   pending_consensus is invisible to /api/products. (Product Truth
 *   Rule #1 / snapshot preservation rule.)
 */

import { logger } from '../utils/logger.js';

export const PENDING_CONSENSUS_COLLECTION = 'pending_consensus';
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_LOCK_TTL_MS = 2 * 60 * 1000; // 2 min

const VALID_STATUS = new Set([
  'pending',
  'in_progress',
  'resolved-agree',
  'resolved-disagree',
  'resolved-inconclusive',
  'dropped',
]);

/**
 * Add an observation to the pending_consensus queue. Idempotent on
 * (asin, marketplace) — if a row already exists with a non-terminal
 * status, this is a no-op. New observations after a resolved row will
 * upsert as a fresh pending row.
 *
 * Returns:
 *   'enqueued'    — new row created
 *   'duplicate'   — pending/in_progress row already exists
 *   'error'       — DB failure
 *
 * @param {object} db
 * @param {{
 *   asin: string,
 *   marketplace: string,
 *   firstObservation: { total: number, trust: string, attemptId?: string, observedAt?: Date },
 *   reasons?: string[],
 *   maxAttempts?: number,
 * }} input
 * @returns {Promise<'enqueued'|'duplicate'|'error'>}
 */
export async function enqueueForConsensus(
  db,
  { asin, marketplace, firstObservation, reasons = [], maxAttempts = DEFAULT_MAX_ATTEMPTS }
) {
  if (!db || !asin || !marketplace || !firstObservation) return 'error';
  const upperAsin = asin.toUpperCase();
  try {
    const col = db.collection(PENDING_CONSENSUS_COLLECTION);
    const existing = await col.findOne({
      asin: upperAsin,
      marketplace,
      status: { $in: ['pending', 'in_progress'] },
    });
    if (existing) return 'duplicate';

    const now = new Date();
    await col.insertOne({
      asin: upperAsin,
      marketplace,
      firstObservation: {
        total: firstObservation.total,
        trust: firstObservation.trust,
        attemptId: firstObservation.attemptId || null,
        observedAt: firstObservation.observedAt || now,
      },
      status: 'pending',
      reasons: Array.isArray(reasons) ? reasons.slice() : [],
      attempts: 0,
      maxAttempts,
      lockExpiresAt: null,
      resolvedAt: null,
      resolvedDiffRatio: null,
      resolvedConsensusTotal: null,
      createdAt: now,
      updatedAt: now,
    });
    return 'enqueued';
  } catch (err) {
    logger.warn(
      { err: err.message, asin, marketplace },
      'enqueueForConsensus failed'
    );
    return 'error';
  }
}

/**
 * Atomically claim the next pending row and lock it with a TTL. Returns
 * the claimed row or null when nothing is due. Stale in_progress rows
 * (lock expired) are re-claimable so a crashed worker doesn't strand
 * pending work forever.
 *
 * @param {object} db
 * @param {{ now?: Date, lockTtlMs?: number }} [opts]
 * @returns {Promise<object|null>}
 */
export async function claimNextPendingConsensus(db, opts = {}) {
  if (!db) return null;
  const now = opts.now || new Date();
  const lockTtlMs = opts.lockTtlMs || DEFAULT_LOCK_TTL_MS;
  const lockExpiresAt = new Date(now.getTime() + lockTtlMs);
  try {
    const col = db.collection(PENDING_CONSENSUS_COLLECTION);
    const filter = {
      $or: [
        { status: 'pending' },
        { status: 'in_progress', lockExpiresAt: { $lt: now } },
      ],
    };
    const update = {
      $set: {
        status: 'in_progress',
        lockExpiresAt,
        updatedAt: now,
      },
      $inc: { attempts: 1 },
    };
    // Atomic claim. Sort oldest first so we drain the queue fairly.
    const claimed = await col.findOneAndUpdate(filter, update, {
      sort: { createdAt: 1 },
      returnDocument: 'after',
    });
    // Mongo driver returns the doc directly on newer versions, or
    // wrapped in { value } on older ones. Tolerate both.
    return claimed && (claimed.value || claimed.asin) ? (claimed.value || claimed) : null;
  } catch (err) {
    logger.warn({ err: err.message }, 'claimNextPendingConsensus failed');
    return null;
  }
}

/**
 * Mark a claimed row resolved (or back to pending for retry). Caller
 * passes the consensus outcome from resolveConsensus + optional fields.
 *
 * Outcomes vs status:
 *   'agree'        → status='resolved-agree'   (caller writes snapshot)
 *   'disagree'     → status='resolved-disagree' (caller writes NOTHING)
 *   'inconclusive' → if attempts < maxAttempts: status='pending' (retry)
 *                    else:                       status='dropped'
 *
 * @param {object} db
 * @param {{ _id: any, attempts: number, maxAttempts: number }} claim
 * @param {{
 *   outcome: 'agree'|'disagree'|'inconclusive',
 *   diffRatio?: number|null,
 *   consensusTotal?: number|null,
 *   reasons?: string[],
 * }} resolution
 */
export async function resolvePendingConsensus(db, claim, resolution) {
  if (!db || !claim || !claim._id || !resolution) return false;
  try {
    const col = db.collection(PENDING_CONSENSUS_COLLECTION);
    const now = new Date();
    let status;
    let extra = {};
    if (resolution.outcome === 'agree') {
      status = 'resolved-agree';
      extra = {
        resolvedDiffRatio: resolution.diffRatio ?? null,
        resolvedConsensusTotal: resolution.consensusTotal ?? null,
      };
    } else if (resolution.outcome === 'disagree') {
      status = 'resolved-disagree';
      extra = { resolvedDiffRatio: resolution.diffRatio ?? null };
    } else if (resolution.outcome === 'inconclusive') {
      // Retry path: only when we have attempts left.
      if ((claim.attempts ?? 0) < (claim.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)) {
        await col.updateOne(
          { _id: claim._id },
          {
            $set: {
              status: 'pending',
              lockExpiresAt: null,
              updatedAt: now,
            },
            $addToSet: resolution.reasons?.length
              ? { reasons: { $each: resolution.reasons } }
              : {},
          }
        );
        return true;
      }
      status = 'dropped';
    } else {
      return false;
    }
    if (!VALID_STATUS.has(status)) return false;
    await col.updateOne(
      { _id: claim._id },
      {
        $set: {
          status,
          resolvedAt: now,
          updatedAt: now,
          lockExpiresAt: null,
          ...extra,
        },
        $addToSet: resolution.reasons?.length
          ? { reasons: { $each: resolution.reasons } }
          : {},
      }
    );
    return true;
  } catch (err) {
    logger.warn({ err: err.message }, 'resolvePendingConsensus failed');
    return false;
  }
}

/**
 * Aggregate stats for ops. Returns counts per status — same shape ops
 * uses for /api/health/refresh-queue.
 *
 * @param {object} db
 */
export async function getPendingConsensusStats(db) {
  const out = {
    pending: 0,
    inProgress: 0,
    resolvedAgree: 0,
    resolvedDisagree: 0,
    resolvedInconclusive: 0,
    dropped: 0,
  };
  if (!db) return out;
  try {
    const rows = await db
      .collection(PENDING_CONSENSUS_COLLECTION)
      .aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])
      .toArray();
    for (const r of rows) {
      if (r._id === 'pending') out.pending = r.n;
      else if (r._id === 'in_progress') out.inProgress = r.n;
      else if (r._id === 'resolved-agree') out.resolvedAgree = r.n;
      else if (r._id === 'resolved-disagree') out.resolvedDisagree = r.n;
      else if (r._id === 'resolved-inconclusive') out.resolvedInconclusive = r.n;
      else if (r._id === 'dropped') out.dropped = r.n;
    }
    return out;
  } catch (err) {
    logger.warn({ err: err.message }, 'getPendingConsensusStats failed');
    return out;
  }
}
