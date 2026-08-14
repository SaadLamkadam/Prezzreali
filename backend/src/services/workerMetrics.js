/**
 * Persistent worker telemetry — what cacheMetrics is to /api/search,
 * this is to the hydration + search-refresh workers.
 *
 * Process-local in-memory counters with a 5-min flush to
 * worker_metrics_hourly. Survives restart via the Mongo rollups.
 *
 * Operator question this answers: "is the worker pulling its weight?"
 *   - Per-marketplace hydration success rate
 *   - Consecutive WAF/captcha responses (canary for tightening blocks)
 *   - p50 / p95 hydration latency
 *   - Last-success / last-failure timestamps per marketplace
 *
 * Existing surfaces it complements:
 *   - cacheMetrics — search-time hit/miss + click-throughs (S6/S8)
 *   - amazonSession.getMetricsSnapshot() — rolling 50-fetch window
 *
 * This module is the long-history view: hourly buckets, 90-day TTL,
 * persistent across restarts.
 */

import { logger as defaultLogger } from '../utils/logger.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

function emptyMarketplace() {
  return {
    attempts: 0,
    successes: 0,
    failures: 0,
    consecutiveFailures: 0,
    maxConsecutiveFailures: 0,
    blockedReasons: {},
    latencySamples: [], // bounded — see addLatencySample
    lastSuccessAt: null,
    lastFailureAt: null,
    contextConfirmed: 0,
    contextUnconfirmed: 0,
  };
}

function emptyScraperCache() {
  return {
    outcomes: {
      'no-prior': 0,
      'fingerprint-match': 0,
      'fingerprint-changed': 0,
      'not-modified-304': 0,
      'incomplete': 0,
    },
  };
}

function emptyState() {
  const byMarketplace = {};
  for (const mp of MARKETPLACES) byMarketplace[mp] = emptyMarketplace();
  return {
    byMarketplace,
    searchRefresh: {
      attempts: 0,
      successes: 0,
      failures: 0,
      lastTickAt: null,
    },
    scraperCache: emptyScraperCache(),
  };
}

const LATENCY_SAMPLE_CAP = 200;

const state = {
  startedAt: new Date(),
  ...emptyState(),
};
let flushable = emptyState();

function getMarketplaceTarget(target, marketplace) {
  if (!MARKETPLACES.includes(marketplace)) return null;
  return target.byMarketplace[marketplace];
}

function addLatencySample(arr, ms) {
  arr.push(ms);
  if (arr.length > LATENCY_SAMPLE_CAP) arr.shift();
}

/**
 * Record a hydration attempt outcome. Called once per worker job —
 * before retry escalation. Latency is the wall-clock time spent in
 * the hydrate() call; pass `null` if not measured.
 */
export function recordHydration({ marketplace, ok, reason, latencyMs }) {
  for (const target of [state, flushable]) {
    const mp = getMarketplaceTarget(target, marketplace);
    if (!mp) continue;
    mp.attempts += 1;
    if (ok) {
      mp.successes += 1;
      mp.consecutiveFailures = 0;
      mp.lastSuccessAt = new Date();
    } else {
      mp.failures += 1;
      mp.consecutiveFailures += 1;
      if (mp.consecutiveFailures > mp.maxConsecutiveFailures) {
        mp.maxConsecutiveFailures = mp.consecutiveFailures;
      }
      mp.lastFailureAt = new Date();
      const key = (reason || 'unknown').toString().replace(/[$.\s]/g, '_').slice(0, 64);
      mp.blockedReasons[key] = (mp.blockedReasons[key] || 0) + 1;
    }
    if (typeof latencyMs === 'number' && latencyMs >= 0 && latencyMs < 60_000) {
      addLatencySample(mp.latencySamples, latencyMs);
    }
  }
}

/**
 * Record whether a hydration session had confirmed Malta context.
 * High contextUnconfirmed rate means the glow address-change POST is failing.
 */
export function recordMaltaContextOutcome({ marketplace, confirmed }) {
  for (const target of [state, flushable]) {
    const mp = getMarketplaceTarget(target, marketplace);
    if (!mp) continue;
    if (confirmed) mp.contextConfirmed += 1;
    else mp.contextUnconfirmed += 1;
  }
}

/**
 * Record a scraper-cache decision outcome. Tracks how often a scrape
 * would have been skipped (fingerprint-match / not-modified-304) vs
 * required a full parse. Used to measure the conditional-HTTP win
 * before flipping the actual skip-parse gate on.
 *
 * Unknown outcome strings are silently dropped — defensive against
 * future outcome enum additions.
 */
export function recordScraperCacheOutcome(outcome) {
  for (const target of [state, flushable]) {
    if (!target.scraperCache) target.scraperCache = emptyScraperCache();
    if (outcome in target.scraperCache.outcomes) {
      target.scraperCache.outcomes[outcome] += 1;
    }
  }
}

/**
 * Record one search-refresh worker tick outcome. Cheap counter for
 * the "is the cache-warmer actually running?" question.
 */
export function recordSearchRefreshTick({ ok, error }) {
  for (const target of [state, flushable]) {
    target.searchRefresh.attempts += 1;
    if (ok) target.searchRefresh.successes += 1;
    else target.searchRefresh.failures += 1;
    target.searchRefresh.lastTickAt = new Date();
    void error; // logged elsewhere; not bucketed here
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function summariseMarketplace(mp) {
  const sorted = [...mp.latencySamples].sort((a, b) => a - b);
  const total = mp.successes + mp.failures;
  return {
    attempts: mp.attempts,
    successes: mp.successes,
    failures: mp.failures,
    successRate: total > 0 ? mp.successes / total : null,
    consecutiveFailures: mp.consecutiveFailures,
    maxConsecutiveFailures: mp.maxConsecutiveFailures,
    blockedReasons: { ...mp.blockedReasons },
    p50LatencyMs: percentile(sorted, 50),
    p95LatencyMs: percentile(sorted, 95),
    sampleCount: sorted.length,
    lastSuccessAt: mp.lastSuccessAt ? mp.lastSuccessAt.toISOString() : null,
    lastFailureAt: mp.lastFailureAt ? mp.lastFailureAt.toISOString() : null,
    contextConfirmed: mp.contextConfirmed || 0,
    contextUnconfirmed: mp.contextUnconfirmed || 0,
    contextConfirmRate: (mp.contextConfirmed || 0) + (mp.contextUnconfirmed || 0) > 0
      ? (mp.contextConfirmed || 0) / ((mp.contextConfirmed || 0) + (mp.contextUnconfirmed || 0))
      : null,
  };
}

export function getSnapshot() {
  const byMarketplace = {};
  for (const mp of MARKETPLACES) {
    byMarketplace[mp] = summariseMarketplace(state.byMarketplace[mp]);
  }
  const sr = state.searchRefresh;
  const srTotal = sr.successes + sr.failures;

  // Scraper-cache skip-rate. Numerator = outcomes that would have let us
  // skip the full parse (fingerprint-match + not-modified-304). Denominator
  // = all observed outcomes. Null when nothing observed yet.
  const sc = state.scraperCache || emptyScraperCache();
  const scTotal = Object.values(sc.outcomes).reduce((a, b) => a + b, 0);
  const scSkippable =
    (sc.outcomes['fingerprint-match'] || 0) +
    (sc.outcomes['not-modified-304'] || 0);

  return {
    startedAt: state.startedAt.toISOString(),
    uptimeSeconds: Math.floor((Date.now() - state.startedAt.getTime()) / 1000),
    byMarketplace,
    searchRefresh: {
      attempts: sr.attempts,
      successes: sr.successes,
      failures: sr.failures,
      successRate: srTotal > 0 ? sr.successes / srTotal : null,
      lastTickAt: sr.lastTickAt ? sr.lastTickAt.toISOString() : null,
    },
    scraperCache: {
      outcomes: { ...sc.outcomes },
      observed: scTotal,
      skippableRate: scTotal > 0 ? scSkippable / scTotal : null,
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
 * Persist the flushable counters into worker_metrics_hourly. Same
 * fold-back-on-failure pattern as cacheMetrics so a Mongo blip never
 * loses delta.
 */
export async function flushPendingWorkerMetrics({ db, logger = defaultLogger } = {}) {
  if (!db) throw new Error('flushPendingWorkerMetrics requires { db }');

  const delta = flushable;
  flushable = emptyState();

  const hour = truncateToHour(new Date());

  try {
    const incPaths = {
      'searchRefresh.attempts': delta.searchRefresh.attempts,
      'searchRefresh.successes': delta.searchRefresh.successes,
      'searchRefresh.failures': delta.searchRefresh.failures,
    };
    for (const mp of MARKETPLACES) {
      const m = delta.byMarketplace[mp];
      incPaths[`byMarketplace.${mp}.attempts`] = m.attempts;
      incPaths[`byMarketplace.${mp}.successes`] = m.successes;
      incPaths[`byMarketplace.${mp}.failures`] = m.failures;
      for (const [reason, n] of Object.entries(m.blockedReasons)) {
        incPaths[`byMarketplace.${mp}.blockedReasons.${reason}`] = n;
      }
    }
    for (const k of Object.keys(incPaths)) {
      if (!incPaths[k]) delete incPaths[k];
    }

    const update = { $set: { hour, updatedAt: new Date() } };
    if (Object.keys(incPaths).length > 0) update.$inc = incPaths;

    // $max on the per-marketplace last timestamps so the persistent
    // record reflects the latest seen across flushes within this hour.
    const maxPaths = {};
    for (const mp of MARKETPLACES) {
      const m = delta.byMarketplace[mp];
      if (m.lastSuccessAt) maxPaths[`byMarketplace.${mp}.lastSuccessAt`] = m.lastSuccessAt;
      if (m.lastFailureAt) maxPaths[`byMarketplace.${mp}.lastFailureAt`] = m.lastFailureAt;
      if (m.maxConsecutiveFailures > 0) {
        maxPaths[`byMarketplace.${mp}.maxConsecutiveFailures`] = m.maxConsecutiveFailures;
      }
    }
    if (Object.keys(maxPaths).length > 0) update.$max = maxPaths;

    await db.collection('worker_metrics_hourly').updateOne({ hour }, update, { upsert: true });
    return { hour, delta };
  } catch (err) {
    flushable = mergeStates(flushable, delta);
    if (logger?.warn) logger.warn({ err: err.message }, 'workerMetrics flush failed; folded back');
    throw err;
  }
}

function mergeStates(a, b) {
  const out = emptyState();
  for (const mp of MARKETPLACES) {
    out.byMarketplace[mp].attempts = a.byMarketplace[mp].attempts + b.byMarketplace[mp].attempts;
    out.byMarketplace[mp].successes = a.byMarketplace[mp].successes + b.byMarketplace[mp].successes;
    out.byMarketplace[mp].failures = a.byMarketplace[mp].failures + b.byMarketplace[mp].failures;
    const br = { ...a.byMarketplace[mp].blockedReasons };
    for (const [k, v] of Object.entries(b.byMarketplace[mp].blockedReasons)) {
      br[k] = (br[k] || 0) + v;
    }
    out.byMarketplace[mp].blockedReasons = br;
    out.byMarketplace[mp].lastSuccessAt =
      a.byMarketplace[mp].lastSuccessAt && b.byMarketplace[mp].lastSuccessAt
        ? a.byMarketplace[mp].lastSuccessAt > b.byMarketplace[mp].lastSuccessAt
          ? a.byMarketplace[mp].lastSuccessAt
          : b.byMarketplace[mp].lastSuccessAt
        : a.byMarketplace[mp].lastSuccessAt || b.byMarketplace[mp].lastSuccessAt;
    out.byMarketplace[mp].lastFailureAt =
      a.byMarketplace[mp].lastFailureAt && b.byMarketplace[mp].lastFailureAt
        ? a.byMarketplace[mp].lastFailureAt > b.byMarketplace[mp].lastFailureAt
          ? a.byMarketplace[mp].lastFailureAt
          : b.byMarketplace[mp].lastFailureAt
        : a.byMarketplace[mp].lastFailureAt || b.byMarketplace[mp].lastFailureAt;
    out.byMarketplace[mp].maxConsecutiveFailures = Math.max(
      a.byMarketplace[mp].maxConsecutiveFailures,
      b.byMarketplace[mp].maxConsecutiveFailures
    );
  }
  out.searchRefresh.attempts = a.searchRefresh.attempts + b.searchRefresh.attempts;
  out.searchRefresh.successes = a.searchRefresh.successes + b.searchRefresh.successes;
  out.searchRefresh.failures = a.searchRefresh.failures + b.searchRefresh.failures;
  out.searchRefresh.lastTickAt =
    a.searchRefresh.lastTickAt && b.searchRefresh.lastTickAt
      ? a.searchRefresh.lastTickAt > b.searchRefresh.lastTickAt
        ? a.searchRefresh.lastTickAt
        : b.searchRefresh.lastTickAt
      : a.searchRefresh.lastTickAt || b.searchRefresh.lastTickAt;
  return out;
}

export async function getRecentWorkerRollups({ db, hours = 24 } = {}) {
  if (!db) throw new Error('getRecentWorkerRollups requires { db }');
  const safeHours = Math.min(Math.max(1, hours | 0), 24 * 30);
  const since = truncateToHour(new Date(Date.now() - safeHours * 60 * 60 * 1000));
  return db
    .collection('worker_metrics_hourly')
    .find({ hour: { $gte: since } })
    .sort({ hour: -1 })
    .toArray();
}

export function _resetForTests() {
  state.startedAt = new Date();
  Object.assign(state, emptyState());
  flushable = emptyState();
}

export function _peekFlushable() {
  return JSON.parse(JSON.stringify(flushable));
}
