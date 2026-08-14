import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runReverificationSweep, MAX_ENQUEUE_PER_CYCLE } from './reverificationSweep.js';
import { PRIORITY } from '../services/refreshQueue.js';

const silentLogger = { info() {}, error() {}, warn() {}, debug() {} };

function makeFakeDb(products, { failFind = false, cronRuns = [] } = {}) {
  return {
    cronRuns,
    collection(name) {
      if (name === 'cron_runs') {
        return {
          async insertOne(doc) {
            cronRuns.push(doc);
            return { acknowledged: true };
          },
        };
      }
      if (name === 'products') {
        return {
          find(filter) {
            return {
              project() {
                return {
                  limit() {
                    return {
                      async toArray() {
                        if (failFind) throw new Error('boom');
                        return products.filter((p) =>
                          (p.prices || []).some((px) => px.needsReverification)
                        );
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

describe('runReverificationSweep', () => {
  it('enqueues one HIGH-priority job per flagged marketplace row', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };
    const cronRuns = [];
    const products = [];
    for (let i = 0; i < 5; i++) {
      products.push({
        asin: `B00${i}`,
        prices: [{ marketplace: 'DE', needsReverification: true }],
      });
    }
    const db = makeFakeDb(products, { cronRuns });

    const result = await runReverificationSweep({ db, enqueue: fakeEnqueue, logger: silentLogger });

    assert.equal(result.status, 'success');
    assert.equal(result.enqueuedCount, 5);
    assert.equal(calls.length, 5);
    for (const job of calls) {
      assert.equal(job.type, 'hydrate');
      assert.equal(job.priority, PRIORITY.HIGH);
      assert.equal(job.reason, 'reverification_sweep');
    }
    assert.equal(cronRuns.length, 1);
    assert.equal(cronRuns[0].name, 'reverification-sweep');
    assert.equal(cronRuns[0].status, 'success');
    assert.equal(cronRuns[0].enqueuedCount, 5);
  });

  it('enqueues one job per flagged marketplace when a product has multiple', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };
    const db = makeFakeDb([
      {
        asin: 'B0MULTI',
        prices: [
          { marketplace: 'DE', needsReverification: true },
          { marketplace: 'IT', needsReverification: true },
          { marketplace: 'FR', needsReverification: false },
        ],
      },
    ]);

    const result = await runReverificationSweep({ db, enqueue: fakeEnqueue, logger: silentLogger });

    assert.equal(result.enqueuedCount, 2);
    assert.deepEqual(calls.map((j) => j.marketplace).sort(), ['DE', 'IT']);
  });

  it('writes a cron_runs row with enqueuedCount=0 when nothing is flagged', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };
    const cronRuns = [];
    const db = makeFakeDb([], { cronRuns });

    const result = await runReverificationSweep({ db, enqueue: fakeEnqueue, logger: silentLogger });

    assert.equal(result.enqueuedCount, 0);
    assert.equal(calls.length, 0);
    assert.equal(cronRuns.length, 1);
    assert.equal(cronRuns[0].status, 'success');
    assert.equal(cronRuns[0].enqueuedCount, 0);
  });

  it('caps enqueues at MAX_ENQUEUE_PER_CYCLE even when more rows are flagged', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };
    const cronRuns = [];
    // 250 distinct products, each with one flagged marketplace.
    const products = [];
    for (let i = 0; i < 250; i++) {
      products.push({
        asin: `B${String(i).padStart(5, '0')}`,
        prices: [{ marketplace: 'DE', needsReverification: true }],
      });
    }
    // To simulate the cap in the find().limit() call, our fake limit() ignores
    // the cap and returns everything; the in-loop cap guard should still hold.
    const db = makeFakeDb(products, { cronRuns });

    const result = await runReverificationSweep({ db, enqueue: fakeEnqueue, logger: silentLogger });

    assert.equal(result.enqueuedCount, MAX_ENQUEUE_PER_CYCLE);
    assert.equal(calls.length, MAX_ENQUEUE_PER_CYCLE);
    assert.equal(cronRuns[0].enqueuedCount, MAX_ENQUEUE_PER_CYCLE);
  });

  it('returns early when SKIP_DB=true and does not touch DB', async () => {
    process.env.SKIP_DB = 'true';
    let dbTouched = false;
    const fakeDb = {
      collection() {
        dbTouched = true;
        throw new Error('should not be called');
      },
    };
    const result = await runReverificationSweep({ db: fakeDb, enqueue: async () => {}, logger: silentLogger });
    assert.equal(result.status, 'skipped');
    assert.equal(result.enqueuedCount, 0);
    assert.equal(dbTouched, false);
  });

  it('writes a failed cron_runs row when the products query throws', async () => {
    const cronRuns = [];
    const db = makeFakeDb([], { failFind: true, cronRuns });

    const result = await runReverificationSweep({ db, enqueue: async () => {}, logger: silentLogger });

    assert.equal(result.status, 'failed');
    assert.equal(result.enqueuedCount, 0);
    assert.equal(cronRuns.length, 1);
    assert.equal(cronRuns[0].status, 'failed');
  });
});
