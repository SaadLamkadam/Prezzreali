/**
 * Tests for the worker-state singleton that backs GET /api/health/workers.
 *
 * The singleton answers "is the worker actually running right now?" — which
 * is distinct from the config-flag answer in workerMode. These tests lock
 * in the state-transition semantics so future workers can't silently fail
 * to report their liveness.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setRefreshWorkerRunning,
  recordDrain,
  recordRefreshWorkerError,
  setSearchRefreshWorkerRunning,
  recordSearchRefreshTickState,
  getWorkerState,
  _resetWorkerStateForTests,
} from './workerState.js';

describe('workerState — refreshWorker', () => {
  beforeEach(() => _resetWorkerStateForTests());

  it('default state reports not running and zero counters', () => {
    const s = getWorkerState();
    assert.equal(s.refreshWorker.running, false);
    assert.equal(s.refreshWorker.startedAt, null);
    assert.equal(s.refreshWorker.lastDrainAt, null);
    assert.equal(s.refreshWorker.drainedSince, 0);
    assert.equal(s.refreshWorker.consecutiveErrors, 0);
  });

  it('setRefreshWorkerRunning(true) sets running and stamps startedAt once', () => {
    setRefreshWorkerRunning(true);
    const first = getWorkerState().refreshWorker.startedAt;
    assert.ok(first, 'startedAt set');
    assert.equal(getWorkerState().refreshWorker.running, true);

    // Calling true again must not reset startedAt — that would lie about boot time
    setRefreshWorkerRunning(true);
    assert.equal(getWorkerState().refreshWorker.startedAt, first);
  });

  it('setRefreshWorkerRunning(false) clears running but keeps startedAt', () => {
    setRefreshWorkerRunning(true);
    const startedAt = getWorkerState().refreshWorker.startedAt;
    setRefreshWorkerRunning(false);
    const s = getWorkerState();
    assert.equal(s.refreshWorker.running, false);
    assert.equal(s.refreshWorker.startedAt, startedAt);
  });

  it('recordDrain accumulates drainedSince and updates lastDrainAt', () => {
    recordDrain(5);
    recordDrain(7);
    const s = getWorkerState();
    assert.equal(s.refreshWorker.drainedSince, 12);
    assert.equal(s.refreshWorker.lastBatchSize, 7);
    assert.ok(s.refreshWorker.lastDrainAt, 'lastDrainAt set');
  });

  it('recordDrain resets consecutiveErrors back to zero', () => {
    recordRefreshWorkerError();
    recordRefreshWorkerError();
    assert.equal(getWorkerState().refreshWorker.consecutiveErrors, 2);
    recordDrain(1);
    assert.equal(getWorkerState().refreshWorker.consecutiveErrors, 0);
  });

  it('recordRefreshWorkerError accumulates without clobbering drain counters', () => {
    recordDrain(3);
    recordRefreshWorkerError();
    recordRefreshWorkerError();
    const s = getWorkerState();
    assert.equal(s.refreshWorker.drainedSince, 3);
    assert.equal(s.refreshWorker.consecutiveErrors, 2);
  });
});

describe('workerState — searchRefreshWorker', () => {
  beforeEach(() => _resetWorkerStateForTests());

  it('setSearchRefreshWorkerRunning(true) stamps startedAt once', () => {
    setSearchRefreshWorkerRunning(true);
    const first = getWorkerState().searchRefreshWorker.startedAt;
    setSearchRefreshWorkerRunning(true);
    assert.equal(getWorkerState().searchRefreshWorker.startedAt, first);
  });

  it('recordSearchRefreshTickState({ ok: true }) bumps queriesRefreshedSince and clears failures', () => {
    recordSearchRefreshTickState({ ok: false });
    recordSearchRefreshTickState({ ok: false });
    assert.equal(getWorkerState().searchRefreshWorker.consecutiveFailures, 2);
    recordSearchRefreshTickState({ ok: true });
    const s = getWorkerState();
    assert.equal(s.searchRefreshWorker.queriesRefreshedSince, 1);
    assert.equal(s.searchRefreshWorker.consecutiveFailures, 0);
    assert.ok(s.searchRefreshWorker.lastTickAt);
  });

  it('recordSearchRefreshTickState({ ok: false }) increments consecutiveFailures', () => {
    recordSearchRefreshTickState({ ok: false });
    recordSearchRefreshTickState({ ok: false });
    recordSearchRefreshTickState({ ok: false });
    const s = getWorkerState();
    assert.equal(s.searchRefreshWorker.consecutiveFailures, 3);
    assert.equal(s.searchRefreshWorker.queriesRefreshedSince, 0);
  });

  it('idle tick updates lastTickAt but leaves counters untouched', () => {
    // Operators need a heartbeat even when there is nothing stale to
    // refresh — otherwise /api/health/workers can't distinguish a healthy
    // idle worker from a stalled one.
    recordSearchRefreshTickState({ ok: true });
    const baseline = getWorkerState().searchRefreshWorker;
    assert.equal(baseline.queriesRefreshedSince, 1);

    recordSearchRefreshTickState({ ok: true, idle: true });
    const after = getWorkerState().searchRefreshWorker;
    assert.equal(after.queriesRefreshedSince, 1, 'queriesRefreshedSince unchanged');
    assert.equal(after.consecutiveFailures, 0);
    assert.ok(after.lastTickAt, 'lastTickAt updated');
  });

  it('idle tick does NOT clear consecutiveFailures', () => {
    // If the worker was failing and then transitions to idle (e.g. queue
    // drained), we must keep the failure count visible — only a successful
    // real refresh proves recovery.
    recordSearchRefreshTickState({ ok: false });
    recordSearchRefreshTickState({ ok: false });
    recordSearchRefreshTickState({ ok: true, idle: true });
    assert.equal(getWorkerState().searchRefreshWorker.consecutiveFailures, 2);
  });
});

describe('getWorkerState — defensive copy', () => {
  beforeEach(() => _resetWorkerStateForTests());

  it('returns a fresh object on each call so callers cannot mutate internal state', () => {
    setRefreshWorkerRunning(true);
    const a = getWorkerState();
    a.refreshWorker.running = false;
    a.refreshWorker.drainedSince = 9999;
    const b = getWorkerState();
    assert.equal(b.refreshWorker.running, true);
    assert.equal(b.refreshWorker.drainedSince, 0);
  });
});
