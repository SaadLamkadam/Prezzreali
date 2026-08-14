/**
 * In-process telemetry for cache-ahead-of-demand.
 *
 * Counts:
 *   - Cache hits / misses on /api/search (split by mode).
 *   - Cache age at hit time, bucketed (under 1m, 1-5m, 5-15m, 15-30m,
 *     30m-1h, 1h+) so we can see whether the worker is keeping pace.
 *   - Worker refresh attempts / successes / failures, with reason buckets.
 *
 * Process-local — counters reset on restart. Persistent rollups can be
 * layered on later via a periodic flush; for now the goal is a cheap,
 * always-on operator dashboard with zero Mongo write amplification.
 */

const AGE_BUCKETS = [
  { key: 'under_1m', limitSec: 60 },
  { key: 'under_5m', limitSec: 5 * 60 },
  { key: 'under_15m', limitSec: 15 * 60 },
  { key: 'under_30m', limitSec: 30 * 60 },
  { key: 'under_1h', limitSec: 60 * 60 },
  { key: 'over_1h', limitSec: Infinity },
];

function emptyAgeBuckets() {
  return AGE_BUCKETS.reduce((acc, b) => {
    acc[b.key] = 0;
    return acc;
  }, {});
}

function emptyState() {
  return {
    search: {
      hits: 0,
      misses: 0,
      byMode: { 'scraped-cached': 0, catalog: 0, 'scraped-live': 0, 'amazon-search': 0 },
    },
    cacheAgeAtHit: emptyAgeBuckets(),
    clickThrough: {
      total: 0,
      byMarketplace: {},
      byCacheAgeBucket: emptyAgeBuckets(),
      withKnownAge: 0,
      withUnknownAge: 0,
    },
    worker: {
      attempts: 0,
      successes: 0,
      failures: 0,
      byReason: {},
      byMarketplaces: {},
      lastSuccessAt: null,
      lastFailureAt: null,
    },
  };
}

// Two views:
//   - lifetime: counters since process start. Backs /api/admin/telemetry.
//   - flushable: counters since last persistent flush. Drained by the
//     periodic flushPendingMetrics() and written into cache_metrics_hourly.
const state = {
  startedAt: new Date(),
  ...emptyState(),
};
let flushable = emptyState();

function bucketForAge(ageSeconds) {
  if (typeof ageSeconds !== 'number' || ageSeconds < 0) return 'unknown';
  for (const b of AGE_BUCKETS) {
    if (ageSeconds < b.limitSec) return b.key;
  }
  return 'over_1h';
}

function bumpByMode(target, mode) {
  if (target.search.byMode[mode] !== undefined) {
    target.search.byMode[mode] += 1;
  } else {
    target.search.byMode[mode] = 1;
  }
}

export function recordSearchOutcome({ mode, cacheAgeSeconds }) {
  if (typeof mode !== 'string') return;
  for (const target of [state, flushable]) {
    if (mode === 'scraped-cached') {
      target.search.hits += 1;
      const bucket = bucketForAge(cacheAgeSeconds);
      if (bucket !== 'unknown') {
        target.cacheAgeAtHit[bucket] = (target.cacheAgeAtHit[bucket] || 0) + 1;
      }
    } else {
      target.search.misses += 1;
    }
    bumpByMode(target, mode);
  }
}

/**
 * Record an affiliate click-through. The optional cacheAgeSeconds is the
 * age of the cache envelope the user saw when they clicked — when it's
 * known, we bucket it the same way as cacheAgeAtHit so the operator can
 * answer "what's the age distribution of data users actually clicked on?".
 */
export function recordClickThrough({ marketplace, cacheAgeSeconds } = {}) {
  for (const target of [state, flushable]) {
    target.clickThrough.total += 1;
    if (typeof marketplace === 'string') {
      target.clickThrough.byMarketplace[marketplace] =
        (target.clickThrough.byMarketplace[marketplace] || 0) + 1;
    }
    if (typeof cacheAgeSeconds === 'number' && cacheAgeSeconds >= 0) {
      target.clickThrough.withKnownAge += 1;
      const bucket = bucketForAge(cacheAgeSeconds);
      if (bucket !== 'unknown') {
        target.clickThrough.byCacheAgeBucket[bucket] =
          (target.clickThrough.byCacheAgeBucket[bucket] || 0) + 1;
      }
    } else {
      target.clickThrough.withUnknownAge += 1;
    }
  }
}

export function recordRefreshAttempt() {
  state.worker.attempts += 1;
  flushable.worker.attempts += 1;
}

export function recordRefreshSuccess({ marketplaces } = {}) {
  const now = new Date();
  state.worker.successes += 1;
  state.worker.lastSuccessAt = now;
  flushable.worker.successes += 1;
  flushable.worker.lastSuccessAt = now;
  if (Array.isArray(marketplaces) && marketplaces.length > 0) {
    const key = [...marketplaces].sort().join(',');
    state.worker.byMarketplaces[key] = (state.worker.byMarketplaces[key] || 0) + 1;
    flushable.worker.byMarketplaces[key] = (flushable.worker.byMarketplaces[key] || 0) + 1;
  }
}

export function recordRefreshFailure({ reason } = {}) {
  const now = new Date();
  const key = reason || 'unknown';
  state.worker.failures += 1;
  state.worker.lastFailureAt = now;
  flushable.worker.failures += 1;
  flushable.worker.lastFailureAt = now;
  state.worker.byReason[key] = (state.worker.byReason[key] || 0) + 1;
  flushable.worker.byReason[key] = (flushable.worker.byReason[key] || 0) + 1;
}

/** Snapshot for /api/admin/telemetry. Pure read of in-process state. */
export function getSnapshot() {
  const totalSearches = state.search.hits + state.search.misses;
  const hitRate = totalSearches > 0 ? state.search.hits / totalSearches : null;
  const totalRefreshes = state.worker.successes + state.worker.failures;
  const successRate = totalRefreshes > 0 ? state.worker.successes / totalRefreshes : null;

  return {
    startedAt: state.startedAt.toISOString(),
    uptimeSeconds: Math.floor((Date.now() - state.startedAt.getTime()) / 1000),
    search: {
      total: totalSearches,
      hits: state.search.hits,
      misses: state.search.misses,
      hitRate,
      byMode: { ...state.search.byMode },
    },
    cacheAgeAtHit: { ...state.cacheAgeAtHit },
    clickThrough: {
      total: state.clickThrough.total,
      withKnownAge: state.clickThrough.withKnownAge,
      withUnknownAge: state.clickThrough.withUnknownAge,
      byMarketplace: { ...state.clickThrough.byMarketplace },
      byCacheAgeBucket: { ...state.clickThrough.byCacheAgeBucket },
    },
    worker: {
      attempts: state.worker.attempts,
      successes: state.worker.successes,
      failures: state.worker.failures,
      successRate,
      byReason: { ...state.worker.byReason },
      byMarketplaces: { ...state.worker.byMarketplaces },
      lastSuccessAt: state.worker.lastSuccessAt ? state.worker.lastSuccessAt.toISOString() : null,
      lastFailureAt: state.worker.lastFailureAt ? state.worker.lastFailureAt.toISOString() : null,
    },
    generatedAt: new Date().toISOString(),
  };
}

function truncateToHour(d) {
  const x = new Date(d);
  x.setUTCMinutes(0, 0, 0);
  return x;
}

/**
 * Drain the flushable counters and persist them into cache_metrics_hourly
 * as an upsert against the current hour bucket. Returns the delta that was
 * persisted so callers can log it.
 *
 * Caller-injected db keeps this module testable without a real Mongo
 * connection. Logger injection makes test assertions on warnings clean.
 */
export async function flushPendingMetrics({ db, logger } = {}) {
  if (!db) throw new Error('flushPendingMetrics requires { db }');
  const delta = flushable;
  // Reset before the await so concurrent record* calls during the upsert
  // accumulate into the next bucket, never lost into the in-flight write.
  flushable = emptyState();

  const hour = truncateToHour(new Date());
  try {
    const incPaths = {
      'search.hits': delta.search.hits,
      'search.misses': delta.search.misses,
      'clickThrough.total': delta.clickThrough.total,
      'clickThrough.withKnownAge': delta.clickThrough.withKnownAge,
      'clickThrough.withUnknownAge': delta.clickThrough.withUnknownAge,
      'worker.attempts': delta.worker.attempts,
      'worker.successes': delta.worker.successes,
      'worker.failures': delta.worker.failures,
    };
    for (const [mode, n] of Object.entries(delta.search.byMode)) {
      incPaths[`search.byMode.${mode}`] = n;
    }
    for (const [bucket, n] of Object.entries(delta.cacheAgeAtHit)) {
      incPaths[`cacheAgeAtHit.${bucket}`] = n;
    }
    for (const [mp, n] of Object.entries(delta.clickThrough.byMarketplace)) {
      const safe = mp.replace(/[$.\s]/g, '_');
      incPaths[`clickThrough.byMarketplace.${safe}`] = n;
    }
    for (const [bucket, n] of Object.entries(delta.clickThrough.byCacheAgeBucket)) {
      incPaths[`clickThrough.byCacheAgeBucket.${bucket}`] = n;
    }
    for (const [reason, n] of Object.entries(delta.worker.byReason)) {
      // Mongo dotted-path needs reason keys to be safe — strip $/. so a
      // hostile reason string can't reach across the document.
      const safe = reason.replace(/[$.\s]/g, '_');
      incPaths[`worker.byReason.${safe}`] = n;
    }
    for (const [tuple, n] of Object.entries(delta.worker.byMarketplaces)) {
      const safe = tuple.replace(/[$.\s]/g, '_');
      incPaths[`worker.byMarketplaces.${safe}`] = n;
    }

    // Drop zero-valued fields so the document doesn't bloat with
    // 'search.byMode.X: 0' entries on every flush of an idle process.
    for (const k of Object.keys(incPaths)) {
      if (!incPaths[k]) delete incPaths[k];
    }

    const update = { $set: { hour, updatedAt: new Date() } };
    if (Object.keys(incPaths).length > 0) update.$inc = incPaths;
    if (delta.worker.lastSuccessAt) {
      update.$max = { ...(update.$max || {}), 'worker.lastSuccessAt': delta.worker.lastSuccessAt };
    }
    if (delta.worker.lastFailureAt) {
      update.$max = { ...(update.$max || {}), 'worker.lastFailureAt': delta.worker.lastFailureAt };
    }

    await db.collection('cache_metrics_hourly').updateOne({ hour }, update, { upsert: true });
    return { hour, delta };
  } catch (err) {
    // On failure, fold the delta back into flushable so the next tick
    // retries. Better double-counted than lost — these are operator
    // metrics, not the source of truth for anything user-visible.
    flushable = mergeStates(flushable, delta);
    if (logger) logger.warn({ err: err.message }, 'cacheMetrics flush failed; folded back');
    throw err;
  }
}

function mergeStates(a, b) {
  return {
    search: {
      hits: a.search.hits + b.search.hits,
      misses: a.search.misses + b.search.misses,
      byMode: mergeCounters(a.search.byMode, b.search.byMode),
    },
    cacheAgeAtHit: mergeCounters(a.cacheAgeAtHit, b.cacheAgeAtHit),
    clickThrough: {
      total: a.clickThrough.total + b.clickThrough.total,
      withKnownAge: a.clickThrough.withKnownAge + b.clickThrough.withKnownAge,
      withUnknownAge: a.clickThrough.withUnknownAge + b.clickThrough.withUnknownAge,
      byMarketplace: mergeCounters(a.clickThrough.byMarketplace, b.clickThrough.byMarketplace),
      byCacheAgeBucket: mergeCounters(a.clickThrough.byCacheAgeBucket, b.clickThrough.byCacheAgeBucket),
    },
    worker: {
      attempts: a.worker.attempts + b.worker.attempts,
      successes: a.worker.successes + b.worker.successes,
      failures: a.worker.failures + b.worker.failures,
      byReason: mergeCounters(a.worker.byReason, b.worker.byReason),
      byMarketplaces: mergeCounters(a.worker.byMarketplaces, b.worker.byMarketplaces),
      lastSuccessAt: laterDate(a.worker.lastSuccessAt, b.worker.lastSuccessAt),
      lastFailureAt: laterDate(a.worker.lastFailureAt, b.worker.lastFailureAt),
    },
  };
}

function mergeCounters(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = (out[k] || 0) + v;
  }
  return out;
}

function laterDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * Read recent rolled-up metrics. Returns rows newest-first.
 */
export async function getRecentRollups({ db, hours = 24 } = {}) {
  if (!db) throw new Error('getRecentRollups requires { db }');
  const safeHours = Math.min(Math.max(1, hours | 0), 24 * 30);
  const since = truncateToHour(new Date(Date.now() - safeHours * 60 * 60 * 1000));
  return db
    .collection('cache_metrics_hourly')
    .find({ hour: { $gte: since } })
    .sort({ hour: -1 })
    .toArray();
}

/** Reset for tests. Not exported on the public surface. */
export function _resetForTests() {
  state.startedAt = new Date();
  Object.assign(state, emptyState());
  flushable = emptyState();
}

/** Test-only — peek at flushable without persisting. */
export function _peekFlushable() {
  return JSON.parse(JSON.stringify(flushable));
}
