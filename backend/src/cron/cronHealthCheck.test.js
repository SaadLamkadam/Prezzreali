import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findStaleCrons, runCronHealthCheck, CHECKS } from './cronHealthCheck.js';

const NOW = new Date('2026-05-07T08:00:00Z').getTime();
// 30min ago — within the tightest maxGapMs (stale-products = 90min)
const RECENTLY = new Date(NOW - 30 * 60 * 1000);
const THIRTY_HOURS_AGO = new Date(NOW - 30 * 60 * 60 * 1000);

// Build a lastRuns array with all CHECKS entries at a given finishedAt,
// optionally overriding specific entries.
function allFresh(overrides = {}) {
  return CHECKS.map((c) => ({
    name: c.name,
    finishedAt: overrides[c.name] ?? RECENTLY,
  }));
}

describe('findStaleCrons', () => {
  it('flags every cron that has never run', () => {
    const stale = findStaleCrons([], NOW);
    assert.equal(stale.length, CHECKS.length);
    assert.ok(stale.every((s) => s.lastSuccessAt === null));
    assert.ok(stale.every((s) => s.gapMs === Infinity));
  });

  it('flags a cron whose last success is older than its maxGapMs', () => {
    const lastRuns = allFresh({ 'daily-delivery-refresh': THIRTY_HOURS_AGO });
    const stale = findStaleCrons(lastRuns, NOW);
    assert.equal(stale.length, 1);
    assert.equal(stale[0].name, 'daily-delivery-refresh');
    assert.ok(stale[0].gapMs > 26 * 60 * 60 * 1000);
  });

  it('does not flag crons that ran inside their window', () => {
    const stale = findStaleCrons(allFresh(), NOW);
    assert.equal(stale.length, 0);
  });
});

function makeDb(rows) {
  return {
    collection() {
      return {
        async findOne(filter) {
          const matches = rows
            .filter((r) => r.name === filter.name && r.status === filter.status)
            .sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt));
          return matches[0] ?? null;
        },
      };
    },
  };
}

// Build db rows from allFresh() with optional overrides.
function freshDb(overrides = {}) {
  return makeDb(
    allFresh(overrides).map((r) => ({ ...r, status: 'success' })),
  );
}

describe('runCronHealthCheck', () => {
  it('returns ok when every tracked cron is fresh', async () => {
    const db = freshDb();
    const calls = { warn: [], info: [] };
    const logger = {
      info(...a) { calls.info.push(a); },
      warn(...a) { calls.warn.push(a); },
      error() {},
    };
    const result = await runCronHealthCheck({ db, logger, now: NOW });
    assert.equal(result.ok, true);
    assert.equal(result.stale.length, 0);
    assert.equal(calls.warn.length, 0);
    assert.equal(calls.info.length, 1);
  });

  it('emits an ALERT warn line for a single stale cron', async () => {
    const db = freshDb({ 'daily-delivery-refresh': THIRTY_HOURS_AGO });
    const calls = { warn: [], info: [] };
    const logger = {
      info() {},
      warn(...a) { calls.warn.push(a); },
      error() {},
    };
    const result = await runCronHealthCheck({ db, logger, now: NOW });
    assert.equal(result.ok, false);
    assert.deepEqual(result.stale, ['daily-delivery-refresh']);
    assert.equal(calls.warn.length, 1);
    const [, msg] = calls.warn[0];
    assert.match(msg, /^ALERT:/);
    assert.match(msg, /daily delivery refresh/);
  });

  it('emits an alert when the cron has never run', async () => {
    // Only daily-delivery-refresh missing; all others fresh
    const rows = allFresh()
      .filter((r) => r.name !== 'daily-delivery-refresh')
      .map((r) => ({ ...r, status: 'success' }));
    const db = makeDb(rows);
    const calls = { warn: [], info: [] };
    const logger = {
      info() {},
      warn(...a) { calls.warn.push(a); },
      error() {},
    };
    const result = await runCronHealthCheck({ db, logger, now: NOW });
    assert.equal(result.ok, false);
    assert.deepEqual(result.stale, ['daily-delivery-refresh']);
    assert.equal(calls.warn.length, 1);
    const [ctx] = calls.warn[0];
    assert.equal(ctx.lastSuccessAt, null);
  });
});
