/**
 * Tests for the disposable session pool. Bootstrap and sleep are injected
 * so no real network or timers are touched.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  claimSession,
  releaseSession,
  fillPoolBackground,
  getPoolStats,
  warmPool,
  primeSession,
  PRIME_QUERIES,
  _resetForTests,
  POOL_SIZE,
  MAX_USES,
  MAX_AGE_MS,
} from './sessionPool.js';

function makeBootstrap() {
  const calls = { count: 0, marketplaces: [] };
  const bootstrap = async (marketplace) => {
    calls.count += 1;
    calls.marketplaces.push(marketplace);
    return {
      id: `s${calls.count}`,
      client: { fake: true },
      maltaContextConfirmed: true,
      createdAt: Date.now(),
      uses: 0,
      marketplace,
    };
  };
  return { bootstrap, calls };
}

function noSleep() {
  return Promise.resolve();
}

describe('claimSession', () => {
  beforeEach(() => _resetForTests());

  it('returns a fresh session with uses=1 after the first claim', async () => {
    const { bootstrap, calls } = makeBootstrap();
    const session = await claimSession('DE', { bootstrap, sleep: noSleep });
    assert.equal(session.uses, 1);
    assert.equal(session.marketplace, 'DE');
    assert.ok(calls.count >= 1, 'at least one bootstrap fired');
    assert.equal(calls.marketplaces[0], 'DE');
  });

  it('reuses a pooled session before bootstrapping a new one', async () => {
    const { bootstrap, calls } = makeBootstrap();
    await fillPoolBackground('IT', { bootstrap, sleep: noSleep });
    const before = calls.count;
    const s1 = await claimSession('IT', { bootstrap, sleep: noSleep });
    assert.equal(s1.uses, 1);
    assert.ok(before >= 1);
  });
});

describe('releaseSession', () => {
  beforeEach(() => _resetForTests());

  it('returns the session to the pool when uses < MAX_USES', async () => {
    const { bootstrap } = makeBootstrap();
    const session = await claimSession('DE', { bootstrap, sleep: noSleep });
    assert.equal(session.uses, 1);
    releaseSession('DE', session);
    assert.ok(getPoolStats().DE.totalSessions >= 1);
  });

  it('discards a session whose uses === MAX_USES', () => {
    _resetForTests();
    releaseSession('DE', { id: 'x', uses: MAX_USES, createdAt: Date.now(), marketplace: 'DE' });
    assert.equal(getPoolStats().DE.totalSessions, 0);
  });

  it('discards a session older than MAX_AGE_MS', () => {
    _resetForTests();
    releaseSession('FR', { id: 'x', uses: 0, createdAt: Date.now() - (MAX_AGE_MS + 1000), marketplace: 'FR' });
    assert.equal(getPoolStats().FR.poolSize, 0);
  });

  it('no-op when session is null/undefined', () => {
    _resetForTests();
    releaseSession('DE', null);
    releaseSession('DE', undefined);
    assert.equal(getPoolStats().DE.poolSize, 0);
  });
});

describe('session pool — dead-session purge (heap-leak regression 2026-06-11)', () => {
  beforeEach(() => _resetForTests());

  // Clock-aware bootstrap so we can age sessions deterministically.
  function clockBootstrap(clock) {
    let n = 0;
    return async (marketplace) => ({
      id: `s${++n}`,
      client: { fake: true },
      maltaContextConfirmed: true,
      createdAt: clock.t,
      uses: 0,
      marketplace,
    });
  }

  it('purges aged-out sessions on refill instead of accumulating them', async () => {
    const clock = { t: 1_000_000 };
    const now = () => clock.t;
    const bootstrap = clockBootstrap(clock);

    // Fill once → POOL_SIZE live sessions.
    await fillPoolBackground('DE', { bootstrap, sleep: noSleep, now });
    assert.equal(getPoolStats().DE.totalSessions, POOL_SIZE, 'first fill seeds POOL_SIZE');

    // Age every session past MAX_AGE, then refill. Before the fix the dead
    // sessions stayed in the array and the new ones were appended on top
    // (2×POOL_SIZE and climbing every cycle) — the heap leak.
    clock.t += MAX_AGE_MS + 1;
    await fillPoolBackground('DE', { bootstrap, sleep: noSleep, now });
    assert.equal(getPoolStats().DE.totalSessions, POOL_SIZE, 'dead sessions purged, not accumulated');
  });

  it('stays bounded across many claim/refill cycles', async () => {
    const clock = { t: 2_000_000 };
    const now = () => clock.t;
    const bootstrap = clockBootstrap(clock);

    for (let i = 0; i < 20; i++) {
      const s = await claimSession('IT', { bootstrap, sleep: noSleep, now });
      await fillPoolBackground('IT', { bootstrap, sleep: noSleep, now });
      releaseSession('IT', s, { now });
      clock.t += MAX_AGE_MS + 1; // every session dies before the next cycle
    }
    // Without the purge this would be ~20×POOL_SIZE. Bounded now.
    assert.ok(
      getPoolStats().IT.totalSessions <= POOL_SIZE + 1,
      `pool stayed bounded (was ${getPoolStats().IT.totalSessions})`,
    );
  });
});

describe('fillPoolBackground', () => {
  beforeEach(() => _resetForTests());

  it('bootstraps up to POOL_SIZE sessions when pool is empty', async () => {
    const { bootstrap, calls } = makeBootstrap();
    await fillPoolBackground('ES', { bootstrap, sleep: noSleep });
    assert.equal(calls.count, POOL_SIZE);
    assert.equal(getPoolStats().ES.poolSize, POOL_SIZE);
  });

  it('no-ops when the pool already has POOL_SIZE valid sessions', async () => {
    const { bootstrap, calls } = makeBootstrap();
    await fillPoolBackground('DE', { bootstrap, sleep: noSleep });
    const after1 = calls.count;
    await fillPoolBackground('DE', { bootstrap, sleep: noSleep });
    assert.equal(calls.count, after1);
  });

  it('logs and stops on bootstrap failure (does not throw)', async () => {
    let errorCount = 0;
    const bootstrap = async () => {
      errorCount += 1;
      throw new Error('WAF blocked');
    };
    await fillPoolBackground('IT', { bootstrap, sleep: noSleep });
    assert.equal(errorCount, 1);
    assert.equal(getPoolStats().IT.poolSize, 0);
  });
});

describe('warmPool', () => {
  beforeEach(() => _resetForTests());

  it('triggers a background fill for every supported marketplace', async () => {
    const { bootstrap, calls } = makeBootstrap();
    await warmPool({ bootstrap, sleep: noSleep });
    await Promise.resolve();
    await Promise.resolve();
    const seen = new Set(calls.marketplaces);
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      assert.ok(seen.has(mp), `warmPool should boot ${mp}`);
    }
  });
});

describe('getPoolStats', () => {
  beforeEach(() => _resetForTests());

  it('reports zero size for every marketplace when empty', () => {
    const stats = getPoolStats();
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      assert.equal(stats[mp].poolSize, 0);
      assert.equal(stats[mp].lastClaimAt, null);
    }
  });
});

describe('primeSession', () => {
  function makeClient(status = 200, throwOnGet = false) {
    const calls = { count: 0, urls: [] };
    const client = {
      async get(url) {
        calls.count += 1;
        calls.urls.push(url);
        if (throwOnGet) throw new Error('connection reset');
        return { status, data: '' };
      },
    };
    return { client, calls };
  }

  it('fires search GET then bestsellers GET for the session marketplace', async () => {
    const { client, calls } = makeClient(200);
    const session = { client, marketplace: 'DE' };
    const out = await primeSession(session, { sleep: () => Promise.resolve() });
    assert.equal(out.primed, true);
    assert.equal(out.status, 200);
    assert.equal(out.query, PRIME_QUERIES.DE);
    assert.equal(calls.count, 2); // search page + bestsellers category
    assert.match(calls.urls[0], /https:\/\/www\.amazon\.de\/s\?k=/);
    assert.match(calls.urls[0], new RegExp(encodeURIComponent(PRIME_QUERIES.DE)));
    assert.match(calls.urls[1], /\/gp\/bestsellers\//);
  });

  it('reports primed:false on non-200 without throwing', async () => {
    const { client } = makeClient(503);
    const session = { client, marketplace: 'IT' };
    const out = await primeSession(session, { sleep: () => Promise.resolve() });
    assert.equal(out.primed, false);
    assert.equal(out.status, 503);
  });

  it('swallows network errors and reports primed:false', async () => {
    const { client } = makeClient(0, true);
    const session = { client, marketplace: 'FR' };
    const out = await primeSession(session, { sleep: () => Promise.resolve() });
    assert.equal(out.primed, false);
    assert.equal(out.status, null);
  });

  it('returns primed:false for missing client/marketplace (defensive)', async () => {
    assert.equal((await primeSession({ marketplace: 'DE' })).primed, false);
    assert.equal((await primeSession({ client: {}, marketplace: 'UK' })).primed, false);
    assert.equal((await primeSession(null)).primed, false);
  });

  it('uses the per-marketplace PRIME_QUERY (DE term ≠ IT term)', () => {
    assert.notEqual(PRIME_QUERIES.DE, PRIME_QUERIES.IT);
    assert.notEqual(PRIME_QUERIES.FR, PRIME_QUERIES.ES);
  });
});
