/**
 * cacheMetrics — telemetry counter contract.
 *
 * The /api/admin/telemetry surface is only as good as these counters, so
 * we lock the bucketing rules and the hit/miss derivation here.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  recordSearchOutcome,
  recordRefreshAttempt,
  recordRefreshSuccess,
  recordRefreshFailure,
  getSnapshot,
  flushPendingMetrics,
  _resetForTests,
  _peekFlushable,
} from './cacheMetrics.js';

beforeEach(() => {
  _resetForTests();
});

describe('cacheMetrics — search outcomes', () => {
  it('counts scraped-cached as a hit, others as misses', () => {
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 30 });
    recordSearchOutcome({ mode: 'catalog' });
    recordSearchOutcome({ mode: 'scraped-live' });
    recordSearchOutcome({ mode: 'amazon-search' });

    const s = getSnapshot();
    assert.equal(s.search.hits, 1);
    assert.equal(s.search.misses, 3);
    assert.equal(s.search.total, 4);
    assert.equal(Math.round(s.search.hitRate * 100) / 100, 0.25);
    assert.equal(s.search.byMode['scraped-cached'], 1);
    assert.equal(s.search.byMode['catalog'], 1);
  });

  it('hitRate is null when there have been no searches yet', () => {
    const s = getSnapshot();
    assert.equal(s.search.hitRate, null);
  });

  it('age buckets land in the right half-open interval', () => {
    // < 60s → under_1m
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 30 });
    // 60s exactly → under_5m (NOT under_1m)
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 60 });
    // 5m → under_15m
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 5 * 60 });
    // 30m → under_1h
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 30 * 60 });
    // 2h → over_1h
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 2 * 60 * 60 });

    const s = getSnapshot();
    assert.equal(s.cacheAgeAtHit.under_1m, 1);
    assert.equal(s.cacheAgeAtHit.under_5m, 1);
    assert.equal(s.cacheAgeAtHit.under_15m, 1);
    assert.equal(s.cacheAgeAtHit.under_1h, 1);
    assert.equal(s.cacheAgeAtHit.over_1h, 1);
  });

  it('ignores unknown modes for hit/miss but tracks them in byMode', () => {
    recordSearchOutcome({ mode: 'experimental-mode' });
    const s = getSnapshot();
    // Treated as a miss — anything that isn't scraped-cached is a miss.
    assert.equal(s.search.misses, 1);
    assert.equal(s.search.byMode['experimental-mode'], 1);
  });
});

describe('cacheMetrics — worker outcomes', () => {
  it('tracks attempts, successes, failures, and success rate', () => {
    recordRefreshAttempt();
    recordRefreshSuccess({ marketplaces: ['DE', 'IT'] });
    recordRefreshAttempt();
    recordRefreshFailure({ reason: 'WAF' });
    recordRefreshAttempt();
    recordRefreshFailure({ reason: 'empty-scrape' });

    const s = getSnapshot();
    assert.equal(s.worker.attempts, 3);
    assert.equal(s.worker.successes, 1);
    assert.equal(s.worker.failures, 2);
    assert.equal(Math.round(s.worker.successRate * 100) / 100, 0.33);
  });

  it('groups failures by reason and successes by marketplace tuple', () => {
    recordRefreshSuccess({ marketplaces: ['IT', 'DE'] }); // sorted in key
    recordRefreshSuccess({ marketplaces: ['DE', 'IT', 'FR', 'ES'] });
    recordRefreshFailure({ reason: 'WAF' });
    recordRefreshFailure({ reason: 'WAF' });
    recordRefreshFailure({ reason: 'empty-scrape' });

    const s = getSnapshot();
    assert.equal(s.worker.byMarketplaces['DE,IT'], 1);
    assert.equal(s.worker.byMarketplaces['DE,ES,FR,IT'], 1);
    assert.equal(s.worker.byReason['WAF'], 2);
    assert.equal(s.worker.byReason['empty-scrape'], 1);
  });

  it('successRate is null when nothing has happened yet', () => {
    const s = getSnapshot();
    assert.equal(s.worker.successRate, null);
  });
});

// Stub Mongo collection that mimics the .updateOne signature we use.
function makeFakeDb({ shouldFail = false } = {}) {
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

describe('cacheMetrics — flushPendingMetrics', () => {
  it('persists deltas as $inc and resets the flushable view', async () => {
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 30 });
    recordSearchOutcome({ mode: 'catalog' });
    recordRefreshAttempt();
    recordRefreshSuccess({ marketplaces: ['DE', 'IT'] });
    recordRefreshFailure({ reason: 'WAF' });

    const db = makeFakeDb();
    const out = await flushPendingMetrics({ db });

    assert.equal(db.calls.length, 1);
    const update = db.calls[0].update;
    assert.equal(update.$inc['search.hits'], 1);
    assert.equal(update.$inc['search.misses'], 1);
    assert.equal(update.$inc['search.byMode.scraped-cached'], 1);
    assert.equal(update.$inc['search.byMode.catalog'], 1);
    assert.equal(update.$inc['cacheAgeAtHit.under_1m'], 1);
    assert.equal(update.$inc['worker.successes'], 1);
    assert.equal(update.$inc['worker.failures'], 1);
    assert.equal(update.$inc['worker.byMarketplaces.DE,IT'], 1);
    assert.equal(update.$inc['worker.byReason.WAF'], 1);
    assert.ok(update.$max['worker.lastSuccessAt']);
    assert.ok(update.$max['worker.lastFailureAt']);

    // Lifetime view (state) preserved — flushable drained.
    const lifetime = getSnapshot();
    assert.equal(lifetime.search.hits, 1);
    const flushable = _peekFlushable();
    assert.equal(flushable.search.hits, 0);
    assert.equal(flushable.search.misses, 0);
    assert.equal(flushable.worker.attempts, 0);

    assert.ok(out.delta);
    assert.ok(out.hour instanceof Date);
  });

  it('truncates to the current UTC hour on the upsert filter', async () => {
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 1 });
    const db = makeFakeDb();
    await flushPendingMetrics({ db });
    const filterHour = db.calls[0].filter.hour;
    assert.equal(filterHour.getUTCMinutes(), 0);
    assert.equal(filterHour.getUTCSeconds(), 0);
    assert.equal(filterHour.getUTCMilliseconds(), 0);
  });

  it('emits no $inc when flushable is empty (still upserts the hour bucket)', async () => {
    const db = makeFakeDb();
    await flushPendingMetrics({ db });
    const update = db.calls[0].update;
    assert.equal(update.$inc, undefined);
    assert.ok(update.$set.hour);
  });

  it('sanitises hostile keys in worker.byReason ($, ., space → _)', async () => {
    recordRefreshFailure({ reason: 'we.tried$something with space' });
    const db = makeFakeDb();
    await flushPendingMetrics({ db });
    const incKeys = Object.keys(db.calls[0].update.$inc || {});
    const reasonKey = incKeys.find((k) => k.startsWith('worker.byReason.'));
    assert.ok(reasonKey);
    // No raw $ or . inside the dotted-path tail.
    const tail = reasonKey.replace('worker.byReason.', '');
    assert.ok(!tail.includes('$'));
    assert.ok(!tail.includes('.'));
    assert.ok(!tail.includes(' '));
  });

  it('on Mongo failure, folds the delta back into flushable for retry', async () => {
    recordSearchOutcome({ mode: 'scraped-cached', cacheAgeSeconds: 1 });
    recordRefreshAttempt();
    recordRefreshFailure({ reason: 'WAF' });

    const db = makeFakeDb({ shouldFail: true });
    const noopLogger = { warn: () => {} };
    await assert.rejects(flushPendingMetrics({ db, logger: noopLogger }));

    const flushable = _peekFlushable();
    // Delta restored — next tick will retry it.
    assert.equal(flushable.search.hits, 1);
    assert.equal(flushable.worker.attempts, 1);
    assert.equal(flushable.worker.failures, 1);
    assert.equal(flushable.worker.byReason.WAF, 1);
  });
});
