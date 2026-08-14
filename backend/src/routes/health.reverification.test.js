import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getReverificationHealth } from './health.js';

function makeDb({ pending = 0, oldestLastChecked = null, lastSweep = null } = {}) {
  return {
    collection(name) {
      if (name === 'products') {
        return {
          aggregate() {
            return {
              async toArray() {
                if (pending === 0) return [];
                return [{ _id: null, pending, oldestLastChecked }];
              },
            };
          },
        };
      }
      if (name === 'cron_runs') {
        return {
          find() {
            return {
              sort() {
                return {
                  limit() {
                    return {
                      async toArray() {
                        return lastSweep ? [lastSweep] : [];
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`unexpected collection: ${name}`);
    },
  };
}

let savedSkipDb;
beforeEach(() => {
  savedSkipDb = process.env.SKIP_DB;
  delete process.env.SKIP_DB;
});
afterEach(() => {
  if (savedSkipDb !== undefined) process.env.SKIP_DB = savedSkipDb;
  else delete process.env.SKIP_DB;
});

describe('getReverificationHealth', () => {
  it('returns the expected shape when DB has flagged rows + a sweep history', async () => {
    const oldestLastChecked = new Date(Date.now() - 30 * 60 * 1000);
    const sweptAt = new Date(Date.now() - 5 * 60 * 1000);
    const db = makeDb({
      pending: 7,
      oldestLastChecked,
      lastSweep: {
        name: 'reverification-sweep',
        status: 'success',
        finishedAt: sweptAt,
        enqueuedCount: 7,
      },
    });

    const snap = await getReverificationHealth({ db });
    assert.equal(snap.pending, 7);
    assert.equal(snap.oldestAgeMinutes, 30);
    assert.equal(snap.lastSweepAt, sweptAt.toISOString());
    assert.equal(snap.lastSweepStatus, 'success');
    assert.equal(snap.lastSweepEnqueuedCount, 7);
  });

  it('returns zeros / nulls when nothing is flagged and no sweep has run', async () => {
    const db = makeDb({ pending: 0, lastSweep: null });
    const snap = await getReverificationHealth({ db });
    assert.equal(snap.pending, 0);
    assert.equal(snap.oldestAgeMinutes, null);
    assert.equal(snap.lastSweepAt, null);
    assert.equal(snap.lastSweepStatus, null);
    assert.equal(snap.lastSweepEnqueuedCount, null);
  });

  it('returns all-null payload when SKIP_DB=true without touching DB', async () => {
    process.env.SKIP_DB = 'true';
    let touched = false;
    const db = {
      collection() {
        touched = true;
        throw new Error('should not be called');
      },
    };
    const snap = await getReverificationHealth({ db });
    assert.equal(touched, false);
    assert.equal(snap.pending, 0);
    assert.equal(snap.oldestAgeMinutes, null);
    assert.equal(snap.lastSweepAt, null);
    assert.equal(snap.lastSweepStatus, null);
    assert.equal(snap.lastSweepEnqueuedCount, null);
  });

  it('reports lastSweepStatus failed when most recent sweep failed', async () => {
    const sweptAt = new Date();
    const db = makeDb({
      pending: 3,
      oldestLastChecked: sweptAt,
      lastSweep: {
        name: 'reverification-sweep',
        status: 'failed',
        finishedAt: sweptAt,
        enqueuedCount: 0,
      },
    });
    const snap = await getReverificationHealth({ db });
    assert.equal(snap.lastSweepStatus, 'failed');
    assert.equal(snap.lastSweepEnqueuedCount, 0);
  });
});
