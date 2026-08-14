/**
 * Worker telemetry — counter contract tests.
 *
 * Locks the per-marketplace dispatch, p50/p95 derivation, and the
 * fold-back-on-flush-failure behaviour. Mirrors the cacheMetrics test
 * shape so a future engineer reading both sees the same idiom.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  recordHydration,
  recordSearchRefreshTick,
  recordScraperCacheOutcome,
  getSnapshot,
  flushPendingWorkerMetrics,
  _resetForTests,
  _peekFlushable,
} from './workerMetrics.js';

beforeEach(() => {
  _resetForTests();
});

function fakeDb({ shouldFail = false } = {}) {
  const calls = [];
  return {
    calls,
    collection() {
      return {
        async updateOne(filter, update, options) {
          calls.push({ filter, update, options });
          if (shouldFail) throw new Error('mongo down');
        },
      };
    },
  };
}

describe('recordHydration — per-marketplace dispatch', () => {
  it('rejects unknown marketplaces silently (never grows the map)', () => {
    recordHydration({ marketplace: 'UK', ok: true });
    const s = getSnapshot();
    assert.equal(s.byMarketplace.UK, undefined);
    // The four tracked marketplaces are still empty.
    assert.equal(s.byMarketplace.DE.attempts, 0);
  });

  it('counts attempts/successes/failures and resets consecutiveFailures on success', () => {
    recordHydration({ marketplace: 'DE', ok: false, reason: 'WAF' });
    recordHydration({ marketplace: 'DE', ok: false, reason: 'WAF' });
    recordHydration({ marketplace: 'DE', ok: true });
    const s = getSnapshot();
    assert.equal(s.byMarketplace.DE.attempts, 3);
    assert.equal(s.byMarketplace.DE.successes, 1);
    assert.equal(s.byMarketplace.DE.failures, 2);
    assert.equal(s.byMarketplace.DE.consecutiveFailures, 0);
    assert.equal(s.byMarketplace.DE.maxConsecutiveFailures, 2);
  });

  it('successRate is null on a fresh marketplace, not 0/0', () => {
    const s = getSnapshot();
    assert.equal(s.byMarketplace.IT.successRate, null);
  });

  it('computes p50/p95 from latency samples', () => {
    for (let i = 1; i <= 100; i += 1) {
      recordHydration({ marketplace: 'IT', ok: true, latencyMs: i });
    }
    const s = getSnapshot();
    // p50 ≈ 50ms, p95 ≈ 95ms — exact-ish given the percentile picker.
    assert.ok(s.byMarketplace.IT.p50LatencyMs >= 49 && s.byMarketplace.IT.p50LatencyMs <= 51);
    assert.ok(s.byMarketplace.IT.p95LatencyMs >= 94 && s.byMarketplace.IT.p95LatencyMs <= 96);
  });

  it('sanitises hostile reason keys', () => {
    recordHydration({
      marketplace: 'FR',
      ok: false,
      reason: 'we.tried$something with newline\n',
    });
    const s = getSnapshot();
    const keys = Object.keys(s.byMarketplace.FR.blockedReasons);
    assert.equal(keys.length, 1);
    assert.ok(!keys[0].includes('$'));
    assert.ok(!keys[0].includes('.'));
  });
});

describe('recordSearchRefreshTick', () => {
  it('counts attempts and updates lastTickAt', () => {
    recordSearchRefreshTick({ ok: true });
    recordSearchRefreshTick({ ok: false });
    const s = getSnapshot();
    assert.equal(s.searchRefresh.attempts, 2);
    assert.equal(s.searchRefresh.successes, 1);
    assert.equal(s.searchRefresh.failures, 1);
    assert.ok(s.searchRefresh.lastTickAt);
  });
});

describe('flushPendingWorkerMetrics', () => {
  it('persists deltas as $inc and resets the flushable view', async () => {
    recordHydration({ marketplace: 'DE', ok: true, latencyMs: 100 });
    recordHydration({ marketplace: 'DE', ok: false, reason: 'WAF', latencyMs: 200 });
    recordSearchRefreshTick({ ok: true });

    const db = fakeDb();
    const out = await flushPendingWorkerMetrics({ db });
    assert.equal(db.calls.length, 1);
    const update = db.calls[0].update;
    assert.equal(update.$inc['byMarketplace.DE.attempts'], 2);
    assert.equal(update.$inc['byMarketplace.DE.successes'], 1);
    assert.equal(update.$inc['byMarketplace.DE.failures'], 1);
    assert.equal(update.$inc['byMarketplace.DE.blockedReasons.WAF'], 1);
    assert.equal(update.$inc['searchRefresh.attempts'], 1);
    assert.ok(update.$max['byMarketplace.DE.lastSuccessAt'] instanceof Date);
    assert.ok(update.$max['byMarketplace.DE.lastFailureAt'] instanceof Date);

    // Flushable drained.
    const fl = _peekFlushable();
    assert.equal(fl.byMarketplace.DE.attempts, 0);
    assert.equal(fl.searchRefresh.attempts, 0);
    // Lifetime preserved.
    const s = getSnapshot();
    assert.equal(s.byMarketplace.DE.attempts, 2);

    assert.ok(out.hour instanceof Date);
  });

  it('folds delta back into flushable on Mongo failure', async () => {
    recordHydration({ marketplace: 'IT', ok: true });
    const db = fakeDb({ shouldFail: true });
    await assert.rejects(flushPendingWorkerMetrics({ db, logger: { warn: () => {} } }));
    const fl = _peekFlushable();
    assert.equal(fl.byMarketplace.IT.attempts, 1);
    assert.equal(fl.byMarketplace.IT.successes, 1);
  });

  it('upserts the current UTC hour bucket', async () => {
    recordSearchRefreshTick({ ok: true });
    const db = fakeDb();
    await flushPendingWorkerMetrics({ db });
    const filterHour = db.calls[0].filter.hour;
    assert.equal(filterHour.getUTCMinutes(), 0);
    assert.equal(filterHour.getUTCSeconds(), 0);
  });
});

describe('recordScraperCacheOutcome — skip-rate telemetry', () => {
  it('starts with zero counts and null skippableRate', () => {
    const snap = getSnapshot();
    assert.equal(snap.scraperCache.observed, 0);
    assert.equal(snap.scraperCache.skippableRate, null);
    for (const v of Object.values(snap.scraperCache.outcomes)) {
      assert.equal(v, 0);
    }
  });

  it('bumps the counter for each known outcome', () => {
    recordScraperCacheOutcome('no-prior');
    recordScraperCacheOutcome('fingerprint-match');
    recordScraperCacheOutcome('fingerprint-match');
    recordScraperCacheOutcome('fingerprint-changed');
    recordScraperCacheOutcome('not-modified-304');
    recordScraperCacheOutcome('incomplete');

    const snap = getSnapshot();
    assert.equal(snap.scraperCache.outcomes['no-prior'], 1);
    assert.equal(snap.scraperCache.outcomes['fingerprint-match'], 2);
    assert.equal(snap.scraperCache.outcomes['fingerprint-changed'], 1);
    assert.equal(snap.scraperCache.outcomes['not-modified-304'], 1);
    assert.equal(snap.scraperCache.outcomes['incomplete'], 1);
    assert.equal(snap.scraperCache.observed, 6);
    // Skippable = fingerprint-match (2) + not-modified-304 (1) = 3 / 6
    assert.equal(snap.scraperCache.skippableRate, 0.5);
  });

  it('silently drops unknown outcome strings (forward-compat)', () => {
    recordScraperCacheOutcome('totally-new-outcome');
    recordScraperCacheOutcome('fingerprint-match');
    const snap = getSnapshot();
    assert.equal(snap.scraperCache.observed, 1);
    assert.equal(snap.scraperCache.outcomes['fingerprint-match'], 1);
  });

  it('skippableRate is null until at least one observation', () => {
    assert.equal(getSnapshot().scraperCache.skippableRate, null);
    recordScraperCacheOutcome('no-prior');
    assert.equal(getSnapshot().scraperCache.skippableRate, 0);
  });
});
