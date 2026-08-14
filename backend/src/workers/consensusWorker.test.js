/**
 * consensusWorker — integration tests with fake db + stubbed scrape/write.
 * Locks the end-to-end flow:
 *   claim → second scrape → resolveConsensus → write (only on agree) →
 *   resolvePendingConsensus.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  tickOnce,
  runConsensusWorkerForever,
} from './consensusWorker.js';
import {
  enqueueForConsensus,
  PENDING_CONSENSUS_COLLECTION,
  DEFAULT_MAX_ATTEMPTS,
} from '../services/pendingConsensusQueue.js';
import { _resetWorkerStateForTests, getWorkerState } from '../state/workerState.js';

// ─── fake db (same shape used in pendingConsensusQueue.test) ────────────
let _idCounter = 1;
function makeFakeDb() {
  const collections = { [PENDING_CONSENSUS_COLLECTION]: [] };
  function matches(doc, filter) {
    if (!filter) return true;
    for (const k of Object.keys(filter)) {
      const v = filter[k];
      if (k === '$or' && Array.isArray(v)) {
        if (!v.some((sub) => matches(doc, sub))) return false;
        continue;
      }
      if (typeof v === 'object' && v !== null && !(v instanceof Date)) {
        if (v.$in && Array.isArray(v.$in)) {
          if (!v.$in.includes(doc[k])) return false;
          continue;
        }
        if (v.$lt !== undefined) {
          if (!(doc[k] !== null && doc[k] < v.$lt)) return false;
          continue;
        }
      }
      if (doc[k] !== v) return false;
    }
    return true;
  }
  return {
    collection(name) {
      if (!(name in collections)) collections[name] = [];
      const data = collections[name];
      return {
        async findOne(filter) { return data.find((d) => matches(d, filter)) || null; },
        async insertOne(doc) {
          doc._id = _idCounter++;
          data.push(doc);
          return { insertedId: doc._id };
        },
        async findOneAndUpdate(filter, update, opts) {
          let candidates = data.filter((d) => matches(d, filter));
          if (opts?.sort) {
            const keys = Object.keys(opts.sort);
            candidates.sort((a, b) => {
              for (const k of keys) {
                const dir = opts.sort[k];
                const va = a[k]?.getTime ? a[k].getTime() : a[k];
                const vb = b[k]?.getTime ? b[k].getTime() : b[k];
                if (va < vb) return -dir;
                if (va > vb) return dir;
              }
              return 0;
            });
          }
          const target = candidates[0];
          if (!target) return null;
          if (update.$set) Object.assign(target, update.$set);
          if (update.$inc) {
            for (const [k, v] of Object.entries(update.$inc)) {
              target[k] = (target[k] || 0) + v;
            }
          }
          return target;
        },
        async updateOne(filter, update) {
          const target = data.find((d) => matches(d, filter));
          if (!target) return { matchedCount: 0 };
          if (update.$set) Object.assign(target, update.$set);
          if (update.$addToSet) {
            for (const [k, v] of Object.entries(update.$addToSet)) {
              if (v.$each) target[k] = Array.from(new Set([...(target[k] || []), ...v.$each]));
            }
          }
          return { matchedCount: 1 };
        },
      };
    },
    _data: () => collections,
  };
}

const QUIET = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

beforeEach(() => {
  _idCounter = 1;
  _resetWorkerStateForTests();
});

async function seedPending(db, overrides = {}) {
  await enqueueForConsensus(db, {
    asin: 'B0AGREE0001',
    marketplace: 'DE',
    firstObservation: {
      total: 100,
      trust: 'confirmed',
      attemptId: 'a-1',
      observedAt: new Date('2026-05-14T10:00:00Z'),
    },
    ...overrides,
  });
}

// ─── tickOnce ───────────────────────────────────────────────────────────
describe('consensusWorker.tickOnce', () => {
  it('idle when no pending row', async () => {
    const db = makeFakeDb();
    const writes = [];
    const writeFn = async (snap) => writes.push(snap);
    const scrapeFn = async () => ({ total: 100, trust: 'confirmed' });
    const r = await tickOnce({ db, scrapeFn, writeFn, logger: QUIET });
    assert.equal(r.outcome, 'idle');
    assert.equal(r.claim, null);
    assert.equal(writes.length, 0);
  });

  it('agree path: writes snapshot with consensusTotal and marks resolved-agree', async () => {
    const db = makeFakeDb();
    await seedPending(db);
    const writes = [];
    const writeFn = async (snap) => writes.push(snap);
    const scrapeFn = async () => ({ total: 101, trust: 'confirmed' }); // 1% diff
    const r = await tickOnce({ db, scrapeFn, writeFn, logger: QUIET });
    assert.equal(r.outcome, 'agree');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].asin, 'B0AGREE0001');
    assert.equal(writes[0].marketplace, 'DE');
    assert.equal(writes[0].consensusTotal, 101);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'resolved-agree');
    assert.equal(row.resolvedConsensusTotal, 101);
  });

  it('disagree path: does NOT write, marks resolved-disagree', async () => {
    const db = makeFakeDb();
    await seedPending(db);
    const writes = [];
    const writeFn = async (snap) => writes.push(snap);
    const scrapeFn = async () => ({ total: 150, trust: 'confirmed' }); // 50% diff
    const r = await tickOnce({ db, scrapeFn, writeFn, logger: QUIET });
    assert.equal(r.outcome, 'disagree');
    assert.equal(writes.length, 0); // CRITICAL — never writes on disagree
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'resolved-disagree');
  });

  it('inconclusive when second scrape returns no total: row stays pending for retry', async () => {
    const db = makeFakeDb();
    await seedPending(db);
    const writes = [];
    const scrapeFn = async () => ({ total: null, trust: null });
    const r = await tickOnce({ db, scrapeFn, writeFn: async () => writes.push('x'), logger: QUIET });
    assert.equal(r.outcome, 'inconclusive');
    assert.equal(writes.length, 0);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'pending'); // back to pending for retry
  });

  it('inconclusive when scrapeFn throws: caught + recorded, row stays pending for retry', async () => {
    const db = makeFakeDb();
    await seedPending(db);
    const writes = [];
    const scrapeFn = async () => { throw new Error('captcha'); };
    const r = await tickOnce({ db, scrapeFn, writeFn: async () => writes.push('x'), logger: QUIET });
    assert.equal(r.outcome, 'inconclusive');
    assert.equal(writes.length, 0);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'pending');
    assert.ok(row.reasons.some((s) => s.startsWith('second-scrape-error')));
  });

  it('inconclusive when writeFn throws AFTER agree: snapshot is not "agreed", row stays pending', async () => {
    // Critical: write-after-agree failure must not leave the system in a
    // state where consensus says "agree" but no snapshot was actually written.
    const db = makeFakeDb();
    await seedPending(db);
    const writes = [];
    const scrapeFn = async () => ({ total: 101, trust: 'confirmed' });
    const writeFn = async () => { throw new Error('snapshot write failed'); };
    const r = await tickOnce({ db, scrapeFn, writeFn, logger: QUIET });
    assert.equal(r.outcome, 'inconclusive');
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'pending');
    assert.ok(row.reasons.some((s) => s.startsWith('write-error')));
  });

  it('inconclusive after exhausting attempts → dropped', async () => {
    const db = makeFakeDb();
    await seedPending(db, { maxAttempts: 1 });
    const scrapeFn = async () => ({ total: null, trust: null });
    const r = await tickOnce({ db, scrapeFn, writeFn: async () => {}, logger: QUIET });
    assert.equal(r.outcome, 'inconclusive');
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'dropped');
  });

  it('throws on missing deps (early fail-fast)', async () => {
    await assert.rejects(() => tickOnce({}));
    await assert.rejects(() => tickOnce({ db: {}, scrapeFn: () => {}, writeFn: 'not-a-fn' }));
  });
});

// ─── runConsensusWorkerForever — lifecycle ──────────────────────────────
describe('runConsensusWorkerForever lifecycle', () => {
  it('logs disabled and returns immediately when enabled=false', async () => {
    const logs = [];
    await runConsensusWorkerForever({
      db: makeFakeDb(),
      scrapeFn: async () => ({ total: null, trust: null }),
      writeFn: async () => {},
      logger: { info: (...a) => logs.push(a), warn: () => {}, error: () => {} },
      enabled: false,
    });
    assert.ok(
      logs.some((l) => JSON.stringify(l).toLowerCase().includes('disabled')),
      'expected disabled log line'
    );
    assert.equal(getWorkerState().consensusWorker.running, false);
  });
});
