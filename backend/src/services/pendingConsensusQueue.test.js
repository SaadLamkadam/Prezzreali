/**
 * pendingConsensusQueue — enqueue, claim, resolve, stats.
 * Uses an in-memory fake db that supports the Mongo ops we touch.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  enqueueForConsensus,
  claimNextPendingConsensus,
  resolvePendingConsensus,
  getPendingConsensusStats,
  PENDING_CONSENSUS_COLLECTION,
  DEFAULT_MAX_ATTEMPTS,
} from './pendingConsensusQueue.js';

// ─── fake db ────────────────────────────────────────────────────────────
let _idCounter = 1;
function makeFakeDb({ shouldFail = false } = {}) {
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
        async findOne(filter) {
          if (shouldFail) throw new Error('mongo down');
          return data.find((d) => matches(d, filter)) || null;
        },
        async insertOne(doc) {
          if (shouldFail) throw new Error('mongo down');
          doc._id = _idCounter++;
          data.push(doc);
          return { insertedId: doc._id };
        },
        async findOneAndUpdate(filter, update, opts) {
          if (shouldFail) throw new Error('mongo down');
          let candidates = data.filter((d) => matches(d, filter));
          if (opts?.sort) {
            const keys = Object.keys(opts.sort);
            candidates.sort((a, b) => {
              for (const k of keys) {
                const dir = opts.sort[k]; // 1 = ascending, -1 = descending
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
          if (shouldFail) throw new Error('mongo down');
          const target = data.find((d) => matches(d, filter));
          if (!target) return { matchedCount: 0 };
          if (update.$set) Object.assign(target, update.$set);
          if (update.$addToSet) {
            for (const [k, v] of Object.entries(update.$addToSet)) {
              if (v.$each) {
                target[k] = Array.from(new Set([...(target[k] || []), ...v.$each]));
              }
            }
          }
          return { matchedCount: 1 };
        },
        aggregate(pipeline) {
          if (shouldFail) {
            return { async toArray() { throw new Error('mongo down'); } };
          }
          // Only support $group: { _id: '$status', n: { $sum: 1 } }
          const group = pipeline.find((p) => p.$group);
          if (!group) return { async toArray() { return []; } };
          const buckets = new Map();
          for (const d of data) {
            const k = d.status;
            buckets.set(k, (buckets.get(k) || 0) + 1);
          }
          return {
            async toArray() {
              return Array.from(buckets.entries()).map(([_id, n]) => ({ _id, n }));
            },
          };
        },
      };
    },
    _data: () => collections,
  };
}

beforeEach(() => { _idCounter = 1; });

const baseFirst = {
  total: 100,
  trust: 'confirmed',
  attemptId: 'a-1',
  observedAt: new Date('2026-05-14T10:00:00Z'),
};

// ─── enqueueForConsensus ────────────────────────────────────────────────
describe('enqueueForConsensus', () => {
  it('creates a new pending row, ASIN uppercased', async () => {
    const db = makeFakeDb();
    const r = await enqueueForConsensus(db, {
      asin: 'b00abc1234',
      marketplace: 'DE',
      firstObservation: baseFirst,
      reasons: ['price-consistency-warning'],
    });
    assert.equal(r, 'enqueued');
    const rows = db._data()[PENDING_CONSENSUS_COLLECTION];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].asin, 'B00ABC1234');
    assert.equal(rows[0].status, 'pending');
    assert.deepEqual(rows[0].reasons, ['price-consistency-warning']);
    assert.equal(rows[0].maxAttempts, DEFAULT_MAX_ATTEMPTS);
  });

  it('is idempotent — second call returns duplicate when pending exists', async () => {
    const db = makeFakeDb();
    await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    const r = await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    assert.equal(r, 'duplicate');
    assert.equal(db._data()[PENDING_CONSENSUS_COLLECTION].length, 1);
  });

  it('returns duplicate when an in_progress row exists', async () => {
    const db = makeFakeDb();
    await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    // Promote to in_progress
    const rows = db._data()[PENDING_CONSENSUS_COLLECTION];
    rows[0].status = 'in_progress';
    const r = await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    assert.equal(r, 'duplicate');
  });

  it('allows re-enqueue after a resolved row', async () => {
    const db = makeFakeDb();
    await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    db._data()[PENDING_CONSENSUS_COLLECTION][0].status = 'resolved-agree';
    const r = await enqueueForConsensus(db, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst });
    assert.equal(r, 'enqueued');
    assert.equal(db._data()[PENDING_CONSENSUS_COLLECTION].length, 2);
  });

  it('returns error on missing args or db error', async () => {
    assert.equal(await enqueueForConsensus(null, { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst }), 'error');
    assert.equal(await enqueueForConsensus(makeFakeDb(), { asin: '', marketplace: 'DE', firstObservation: baseFirst }), 'error');
    assert.equal(await enqueueForConsensus(makeFakeDb(), { asin: 'B00', marketplace: 'DE', firstObservation: null }), 'error');
    assert.equal(
      await enqueueForConsensus(makeFakeDb({ shouldFail: true }), { asin: 'B00', marketplace: 'DE', firstObservation: baseFirst }),
      'error'
    );
  });
});

// ─── claimNextPendingConsensus ──────────────────────────────────────────
describe('claimNextPendingConsensus', () => {
  it('claims the oldest pending row and flips it to in_progress', async () => {
    const db = makeFakeDb();
    const t0 = new Date('2026-05-14T10:00:00Z');
    const t1 = new Date('2026-05-14T11:00:00Z');
    await enqueueForConsensus(db, { asin: 'B0OLD', marketplace: 'DE', firstObservation: baseFirst });
    db._data()[PENDING_CONSENSUS_COLLECTION][0].createdAt = t0;
    await enqueueForConsensus(db, { asin: 'B0NEW', marketplace: 'DE', firstObservation: baseFirst });
    db._data()[PENDING_CONSENSUS_COLLECTION][1].createdAt = t1;

    const claim = await claimNextPendingConsensus(db);
    assert.equal(claim.asin, 'B0OLD');
    assert.equal(claim.status, 'in_progress');
    assert.equal(claim.attempts, 1);
    assert.ok(claim.lockExpiresAt instanceof Date);
  });

  it('returns null when nothing is pending', async () => {
    const db = makeFakeDb();
    const claim = await claimNextPendingConsensus(db);
    assert.equal(claim, null);
  });

  it('reclaims stale in_progress rows (TTL expired)', async () => {
    const db = makeFakeDb();
    await enqueueForConsensus(db, { asin: 'B0', marketplace: 'DE', firstObservation: baseFirst });
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    row.status = 'in_progress';
    row.lockExpiresAt = new Date(Date.now() - 60_000); // expired

    const claim = await claimNextPendingConsensus(db, { now: new Date() });
    assert.ok(claim);
    assert.equal(claim.attempts, 1);
  });

  it('does not reclaim live in_progress rows (TTL still valid)', async () => {
    const db = makeFakeDb();
    await enqueueForConsensus(db, { asin: 'B0', marketplace: 'DE', firstObservation: baseFirst });
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    row.status = 'in_progress';
    row.lockExpiresAt = new Date(Date.now() + 5 * 60_000);

    const claim = await claimNextPendingConsensus(db, { now: new Date() });
    assert.equal(claim, null);
  });

  it('returns null on db error (never throws)', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const claim = await claimNextPendingConsensus(db);
    assert.equal(claim, null);
  });
});

// ─── resolvePendingConsensus ────────────────────────────────────────────
describe('resolvePendingConsensus', () => {
  async function setupClaim(db) {
    await enqueueForConsensus(db, { asin: 'B0', marketplace: 'DE', firstObservation: baseFirst });
    return claimNextPendingConsensus(db);
  }

  it("agree → status='resolved-agree' + stores consensusTotal + diffRatio", async () => {
    const db = makeFakeDb();
    const claim = await setupClaim(db);
    const ok = await resolvePendingConsensus(db, claim, {
      outcome: 'agree',
      diffRatio: 0.01,
      consensusTotal: 101,
    });
    assert.equal(ok, true);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'resolved-agree');
    assert.equal(row.resolvedDiffRatio, 0.01);
    assert.equal(row.resolvedConsensusTotal, 101);
    assert.ok(row.resolvedAt instanceof Date);
    assert.equal(row.lockExpiresAt, null);
  });

  it("disagree → status='resolved-disagree' + stores diffRatio + no consensusTotal", async () => {
    const db = makeFakeDb();
    const claim = await setupClaim(db);
    const ok = await resolvePendingConsensus(db, claim, {
      outcome: 'disagree',
      diffRatio: 0.30,
      reasons: ['diff-0.300'],
    });
    assert.equal(ok, true);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'resolved-disagree');
    assert.equal(row.resolvedDiffRatio, 0.30);
    assert.equal(row.resolvedConsensusTotal, null);
    assert.ok(row.reasons.includes('diff-0.300'));
  });

  it('inconclusive with attempts left → back to pending for retry', async () => {
    const db = makeFakeDb();
    const claim = await setupClaim(db);  // attempts=1, max=3
    const ok = await resolvePendingConsensus(db, claim, {
      outcome: 'inconclusive',
      reasons: ['second-no-total'],
    });
    assert.equal(ok, true);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'pending');
    assert.equal(row.lockExpiresAt, null);
    assert.ok(row.reasons.includes('second-no-total'));
  });

  it('inconclusive after max attempts → dropped', async () => {
    const db = makeFakeDb();
    const claim = await setupClaim(db);
    // simulate attempts == maxAttempts
    claim.attempts = DEFAULT_MAX_ATTEMPTS;
    const ok = await resolvePendingConsensus(db, claim, {
      outcome: 'inconclusive',
      reasons: ['session-failed'],
    });
    assert.equal(ok, true);
    const row = db._data()[PENDING_CONSENSUS_COLLECTION][0];
    assert.equal(row.status, 'dropped');
    assert.ok(row.reasons.includes('session-failed'));
  });

  it('returns false on invalid outcome', async () => {
    const db = makeFakeDb();
    const claim = await setupClaim(db);
    const ok = await resolvePendingConsensus(db, claim, { outcome: 'bogus' });
    assert.equal(ok, false);
  });

  it('returns false on missing args / db error', async () => {
    assert.equal(await resolvePendingConsensus(null, { _id: 1 }, { outcome: 'agree' }), false);
    assert.equal(await resolvePendingConsensus(makeFakeDb(), null, { outcome: 'agree' }), false);
    assert.equal(await resolvePendingConsensus(makeFakeDb(), { _id: 1 }, null), false);
  });
});

// ─── getPendingConsensusStats ───────────────────────────────────────────
describe('getPendingConsensusStats', () => {
  it('counts rows per status', async () => {
    const db = makeFakeDb();
    // Seed manually for variety
    const rows = db._data()[PENDING_CONSENSUS_COLLECTION];
    rows.push({ status: 'pending' });
    rows.push({ status: 'pending' });
    rows.push({ status: 'in_progress' });
    rows.push({ status: 'resolved-agree' });
    rows.push({ status: 'resolved-disagree' });
    rows.push({ status: 'resolved-inconclusive' });
    rows.push({ status: 'dropped' });

    const stats = await getPendingConsensusStats(db);
    assert.deepEqual(stats, {
      pending: 2,
      inProgress: 1,
      resolvedAgree: 1,
      resolvedDisagree: 1,
      resolvedInconclusive: 1,
      dropped: 1,
    });
  });

  it('returns zero-shape on db error (defensive)', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const stats = await getPendingConsensusStats(db);
    assert.equal(stats.pending, 0);
    assert.equal(stats.resolvedAgree, 0);
  });
});
