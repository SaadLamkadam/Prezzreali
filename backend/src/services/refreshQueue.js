/**
 * Refresh job queue — backed by a MongoDB collection with priority lanes.
 *
 * Priority tiers (highest to lowest):
 *   INTERACTIVE (300): Explicit product-card verification — must preempt visible-search hydration
 *   CRITICAL (200): Visible search-page hydration in the user-only worker
 *   HIGH (100): Fresh search results, highest-demand marketplaces (DE/IT)
 *   NORMAL (50): Background refresh, lower-demand marketplaces (FR/ES)
 *   LOW (10): Reserved for future use (e.g., bulk historical backfill)
 *
 * Worker pulls jobs by priority DESC, then scheduledFor ASC. Old NORMAL jobs
 * get boosted to HIGH after 30s to prevent starvation. CRITICAL jobs are never
 * deprioritized, ensuring user interactions always jump the queue.
 *
 * Each job gets a TTL lock so a stuck worker can't hold a job forever.
 */

import { getDatabase } from '../db/connection.js';
import { LOCK_TTL_MS } from './freshnessPolicy.js';
import { logger } from '../utils/logger.js';

const PRIORITY = {
  INTERACTIVE: 300,
  CRITICAL: 200,
  HIGH: 100,
  NORMAL: 50,
  LOW: 10,
};

const MAX_RETRIES = 5;
const BASE_RETRY_DELAY_MS = 30 * 1000;
const MAX_RETRY_DELAY_MS = 30 * 60 * 1000;
const STARVATION_BOOST_AFTER_MS = 30 * 1000;
export const MAX_QUEUE_BATCH_SIZE = 32;

export { PRIORITY, MAX_RETRIES };

function buildEnqueueUpdateOne(job, now) {
  const {
    type,
    asin,
    marketplace,
    priority = PRIORITY.NORMAL,
    scheduledFor,
    mode = 'auto',
    force = false,
    reason,
    requestId,
  } = job;
  const upperAsin = asin.toUpperCase();

  if (force) {
    return {
      updateOne: {
        filter: {
          type,
          asin: upperAsin,
          marketplace,
          mode,
          status: 'pending',
          // A user-visible verification needs stable correlation. Without
          // this, a later user's forced check overwrites requestId on the
          // first user's pending job and makes the first status URL return 404.
          ...(requestId ? { requestId } : { requestId: { $exists: false } }),
        },
        update: {
          $set: {
            priority: Math.max(priority, PRIORITY.CRITICAL),
            scheduledFor: now,
            attempts: 0,
            force: true,
            ...(reason ? { reason } : {}),
            ...(requestId ? { requestId } : {}),
          },
          $setOnInsert: {
            type,
            asin: upperAsin,
            marketplace,
            mode,
            status: 'pending',
            retries: 0,
            createdAt: now,
          },
        },
        upsert: true,
      },
    };
  }

  return {
    updateOne: {
      filter: {
        type,
        asin: upperAsin,
        marketplace,
        mode,
        status: { $in: ['pending', 'in_progress'] },
        ...(requestId ? { requestId } : { requestId: { $exists: false } }),
      },
      update: {
        $setOnInsert: {
          type,
          asin: upperAsin,
          marketplace,
          mode,
          status: 'pending',
          priority,
          scheduledFor: scheduledFor || now,
          attempts: 0,
          retries: 0,
          createdAt: now,
          ...(reason ? { reason } : {}),
          ...(requestId ? { requestId } : {}),
        },
      },
      upsert: true,
    },
  };
}

/**
 * Durably enqueue a bounded group with one Mongo bulk call. The Cockroach
 * compatibility layer runs unordered operations concurrently, so one slow
 * marketplace row cannot serialize the whole user-visible acknowledgement.
 */
export async function enqueueMany(jobs, { db = getDatabase(), now = new Date() } = {}) {
  if (!Array.isArray(jobs) || jobs.length === 0) return { acknowledged: true, count: 0 };
  const operations = jobs.map((job) => buildEnqueueUpdateOne(job, now));
  const result = await db.collection('refresh_jobs').bulkWrite(operations, { ordered: false });
  return { acknowledged: result?.acknowledged !== false, count: jobs.length };
}

export function clampQueueBatchSize(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return MAX_QUEUE_BATCH_SIZE;
  return Math.min(MAX_QUEUE_BATCH_SIZE, Math.max(1, Math.floor(parsed)));
}

export function buildQueueClaimFilter(now, { criticalOnly = false } = {}) {
  return {
    status: 'pending',
    scheduledFor: { $lte: now },
    ...(criticalOnly ? { priority: { $gte: PRIORITY.CRITICAL } } : {}),
  };
}

export async function boostStarvingJobs(db, now = new Date(), maxBatch = 8) {
  // Boost old NORMAL priority jobs to HIGH to prevent starvation.
  // CRITICAL and HIGH priority jobs are unaffected — already in fast lanes.
  // Blocked marketplaces are excluded — their jobs should stay at NORMAL until
  // the circuit opens so they don't jump ahead of healthy marketplace jobs.
  const cutoff = new Date(now.getTime() - STARVATION_BOOST_AFTER_MS);

  let blockedMarketplaces = [];
  try {
    const { isMarketplaceBlocked } = await import('./amazonSession.js');
    blockedMarketplaces = ['DE', 'IT', 'FR', 'ES'].filter(mp => isMarketplaceBlocked(mp));
  } catch { /* non-fatal */ }

  const boostFilter = {
    status: 'pending',
    priority: PRIORITY.NORMAL,
    createdAt: { $lt: cutoff },
  };
  if (blockedMarketplaces.length > 0) {
    boostFilter.marketplace = { $nin: blockedMarketplaces };
  }

  // Never promote the whole backlog in one transaction. A large queue can
  // contain hundreds of thousands of documents; loading and locking all of
  // them monopolises a CockroachDB pool connection and can starve the public
  // API. Promote only the next claim-sized page and let subsequent worker
  // ticks make steady progress.
  const limit = clampQueueBatchSize(maxBatch);
  const starving = await db.collection('refresh_jobs')
    .find(boostFilter)
    .sort({ createdAt: 1 })
    .limit(limit)
    .project({ _id: 1 })
    .toArray();

  if (starving.length === 0) return;

  await db.collection('refresh_jobs').updateMany({
    ...boostFilter,
    _id: { $in: starving.map((job) => job._id) },
  }, {
    $set: { priority: PRIORITY.HIGH },
  });
}

/**
 * Enqueue a refresh job. Idempotent while the same tuple is pending or
 * already in progress, but allows a fresh job after a completed/failed one.
 */
/**
 * Enqueue a refresh job.
 *
 * Idempotent on (type, asin, marketplace, mode, status in pending|in_progress)
 * — i.e. two enqueues for the same logical job collapse, but a forced
 * `force: true` call promotes the existing pending job to high priority
 * and reschedules it for now. This matters for the "Check other sellers"
 * button: if a normal background hydrate is already pending, the user's
 * forced offers-mode request shouldn't silently no-op.
 *
 * @param {object} job
 * @param {string} job.type
 * @param {string} job.asin
 * @param {string} job.marketplace
 * @param {number} [job.priority]
 * @param {Date}   [job.scheduledFor]
 * @param {'auto'|'offers'} [job.mode='auto']
 * @param {boolean} [job.force=false]
 * @param {string} [job.reason]  free-form audit string ("user_product_page", etc.)
 */
export async function enqueue(job, options) {
  await enqueueMany([job], options);
}

/**
 * Atomically claim the next due job and lock it.
 */
export async function claimNext() {
  const db = getDatabase();
  const now = new Date();
  const lockExpiresAt = new Date(Date.now() + LOCK_TTL_MS);

  await boostStarvingJobs(db, now, 1);

  const result = await db.collection('refresh_jobs').findOneAndUpdate(
    {
      status: 'pending',
      scheduledFor: { $lte: now },
    },
    {
      $set: {
        status: 'in_progress',
        startedAt: now,
        lockExpiresAt,
      },
    },
    {
      sort: { priority: -1, scheduledFor: 1 },
      returnDocument: 'after',
    }
  );

  return result;
}

/**
 * Claim up to maxBatch due jobs in one queue pass.
 *
 * We first read only candidate ids in queue order, then atomically flip any
 * still-pending candidates to in_progress. The status predicate on updateMany
 * is what prevents double-claim when multiple workers race on the same ids.
 */
export async function claimNextBatch(maxBatch = 8, { criticalOnly = false } = {}) {
  const db = getDatabase();
  const now = new Date();
  const lockExpiresAt = new Date(Date.now() + LOCK_TTL_MS);
  const limit = clampQueueBatchSize(maxBatch);
  const claimToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;

  if (!criticalOnly) {
    await boostStarvingJobs(db, now, limit);
  }

  const pending = await db.collection('refresh_jobs')
    .find(buildQueueClaimFilter(now, { criticalOnly }))
    .sort({ priority: -1, scheduledFor: 1 })
    .limit(limit)
    .project({ _id: 1 })
    .toArray();

  if (pending.length === 0) return [];

  const ids = pending.map((job) => job._id);
  await db.collection('refresh_jobs').updateMany(
    { _id: { $in: ids }, status: 'pending' },
    {
      $set: {
        status: 'in_progress',
        startedAt: now,
        lockExpiresAt,
        claimToken,
      },
    }
  );

  return db.collection('refresh_jobs')
    .find({ _id: { $in: ids }, status: 'in_progress', claimToken })
    .sort({ priority: -1, scheduledFor: 1 })
    .toArray();
}

/**
 * Claim all pending jobs for a specific ASIN that are due now, so they can be
 * processed in parallel across marketplaces. Useful for batching when hydrating
 * the same product across multiple regions in one pass.
 */
export async function claimByAsin(asin) {
  if (!asin) return [];
  const db = getDatabase();
  const now = new Date();
  const lockExpiresAt = new Date(Date.now() + LOCK_TTL_MS);
  const claimToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;

  const pending = await db.collection('refresh_jobs')
    .find({ asin: asin.toUpperCase(), status: 'pending', scheduledFor: { $lte: now } })
    .project({ _id: 1 })
    .toArray();

  if (pending.length === 0) return [];

  const ids = pending.map((job) => job._id);
  const updated = await db.collection('refresh_jobs').updateMany(
    { _id: { $in: ids }, status: 'pending' },
    {
      $set: {
        status: 'in_progress',
        startedAt: now,
        lockExpiresAt,
        claimToken,
      },
    }
  );

  if (updated.modifiedCount === 0) return [];

  return db.collection('refresh_jobs')
    .find({ _id: { $in: ids }, status: 'in_progress', claimToken })
    .toArray();
}

export async function complete(jobId, error = null) {
  const db = getDatabase();
  await db.collection('refresh_jobs').updateOne(
    { _id: jobId },
    {
      $set: {
        status: error ? 'failed' : 'completed',
        finishedAt: new Date(),
        error: error ? String(error.message || error) : null,
      },
      $unset: { lockExpiresAt: '', claimToken: '' },
    }
  );
}

const RETRY_DELAY_BY_REASON = {
  'captcha':          5 * 60_000,   // 5 min — session is flagged, long cool-down
  'rate_limited':     2 * 60_000,   // 2 min — back off gently
  'parse_failure':    30_000,        // 30 sec — likely transient DOM issue
  'network_timeout':  15_000,        // 15 sec — transient
  'circuit_open':     10 * 60_000,  // 10 min — marketplace is hot, don't hammer
  'unknown':          null,          // falls through to exponential backoff
};

export async function retry(job, error = null, reason = 'unknown') {
  const db = getDatabase();
  const attempts = (job.attempts || 0) + 1;
  const now = new Date();

  if (attempts > MAX_RETRIES) {
    await db.collection('refresh_jobs').updateOne(
      { _id: job._id },
      {
        $set: {
          status: 'failed_terminal',
          finishedAt: now,
          attempts,
          error: error ? String(error.message || error) : 'hydration returned no update',
          lastErrorClass: 'transient_exhausted',
          lastFailReason: reason,
        },
        $unset: { lockExpiresAt: '', startedAt: '', claimToken: '' },
      }
    );
    return false;
  }

  // Use reason-specific delay base if available, otherwise default base
  const reasonBaseDelay = RETRY_DELAY_BY_REASON[reason];
  let delayMs;
  if (reasonBaseDelay !== null && reasonBaseDelay !== undefined) {
    // Apply exponential backoff to reason-specific delays too
    delayMs = Math.min(reasonBaseDelay * 2 ** (attempts - 1), MAX_RETRY_DELAY_MS);
  } else {
    delayMs = Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempts - 1), MAX_RETRY_DELAY_MS);
  }

  await db.collection('refresh_jobs').updateOne(
    { _id: job._id },
    {
      $set: {
        status: 'pending',
        scheduledFor: new Date(Date.now() + delayMs),
        attempts,
        error: error ? String(error.message || error) : 'hydration returned no update',
        lastErrorClass: 'transient',
        lastFailReason: reason,
      },
      $unset: { lockExpiresAt: '', startedAt: '', claimToken: '' },
    }
  );
  return true;
}

/**
 * Reclaim jobs whose lock has expired (worker died mid-job).
 */
export async function reclaimStuck() {
  const db = getDatabase();
  const expiredFilter = {
    status: 'in_progress',
    lockExpiresAt: { $lt: new Date() },
  };

  const terminalResult = await db.collection('refresh_jobs').updateMany(
    {
      ...expiredFilter,
      retries: { $gte: MAX_RETRIES },
    },
    {
      $set: {
        status: 'failed_terminal',
        finishedAt: new Date(),
        error: 'lock expired too many times',
        lastErrorClass: 'stuck_exhausted',
      },
      $unset: { lockExpiresAt: '', startedAt: '', claimToken: '' },
    }
  );

  const result = await db.collection('refresh_jobs').updateMany(
    {
      ...expiredFilter,
      $or: [{ retries: { $lt: MAX_RETRIES } }, { retries: { $exists: false } }],
    },
    {
      $set: { status: 'pending' },
      $unset: { lockExpiresAt: '', startedAt: '', claimToken: '' },
      $inc: { retries: 1 },
    }
  );

  if (result.modifiedCount > 0) {
    logger.warn({ reclaimed: result.modifiedCount }, 'Reclaimed stuck refresh jobs');
  }
  if (terminalResult.modifiedCount > 0) {
    logger.warn({ failed: terminalResult.modifiedCount }, 'Dead-lettered stuck refresh jobs');
  }
}

/**
 * Snapshot of current queue depth for /health/deep.
 * Two cheap countDocuments — safe to call on every health poll.
 */
export async function getQueueStats() {
  const db = getDatabase();
  const now = new Date();
  const [pending, stuck] = await Promise.all([
    db.collection('refresh_jobs').countDocuments({ status: 'pending' }),
    db.collection('refresh_jobs').countDocuments({
      status: 'in_progress',
      lockExpiresAt: { $lt: now },
    }),
  ]);
  return { pending, stuck };
}
