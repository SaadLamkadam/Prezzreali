import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  boostStarvingJobs,
  buildQueueClaimFilter,
  clampQueueBatchSize,
  enqueue,
  enqueueMany,
  PRIORITY,
} from './refreshQueue.js';

function makeQueueDb(ids) {
  const calls = { limit: null, updateFilter: null };
  const cursor = {
    sort() { return this; },
    limit(value) { calls.limit = value; return this; },
    project() { return this; },
    async toArray() { return ids.map((_id) => ({ _id })); },
  };

  return {
    calls,
    db: {
      collection(name) {
        assert.equal(name, 'refresh_jobs');
        return {
          find() { return cursor; },
          async updateMany(filter) { calls.updateFilter = filter; },
        };
      },
    },
  };
}

describe('boostStarvingJobs', () => {
  it('promotes no more than the claim page limit', async () => {
    const { db, calls } = makeQueueDb(['one', 'two', 'three']);
    await boostStarvingJobs(db, new Date('2026-07-22T12:00:00Z'), 32);

    assert.equal(calls.limit, 32);
    assert.deepEqual(calls.updateFilter._id.$in, ['one', 'two', 'three']);
    assert.equal(calls.updateFilter.status, 'pending');
    assert.equal(calls.updateFilter.priority, 50);
  });

  it('does not open an update transaction when no jobs need promotion', async () => {
    const { db, calls } = makeQueueDb([]);
    await boostStarvingJobs(db, new Date('2026-07-22T12:00:00Z'), 32);
    assert.equal(calls.updateFilter, null);
  });
});

describe('clampQueueBatchSize', () => {
  it('enforces the batch size maximum at the queue boundary', () => {
    assert.equal(clampQueueBatchSize(100), 32);
    assert.equal(clampQueueBatchSize(32), 32);
    assert.equal(clampQueueBatchSize(2), 2);
    assert.equal(clampQueueBatchSize(-1), 1);
  });
});

describe('buildQueueClaimFilter', () => {
  it('isolates user-triggered critical jobs from the background backlog', () => {
    const now = new Date('2026-07-22T12:00:00Z');
    assert.deepEqual(buildQueueClaimFilter(now, { criticalOnly: true }), {
      status: 'pending',
      scheduledFor: { $lte: now },
      priority: { $gte: 200 },
    });
  });

  it('keeps the full worker claim filter backwards compatible', () => {
    const now = new Date('2026-07-22T12:00:00Z');
    assert.deepEqual(buildQueueClaimFilter(now), {
      status: 'pending',
      scheduledFor: { $lte: now },
    });
  });
});

describe('enqueueMany', () => {
  it('writes a user verification fan-out in one unordered database call', async () => {
    let operations;
    let options;
    const db = {
      collection(name) {
        assert.equal(name, 'refresh_jobs');
        return {
          async bulkWrite(nextOperations, nextOptions) {
            operations = nextOperations;
            options = nextOptions;
            return { acknowledged: true };
          },
        };
      },
    };
    const now = new Date('2026-07-25T10:00:00.000Z');
    const result = await enqueueMany(
      ['DE', 'IT', 'FR', 'ES'].map((marketplace) => ({
        type: 'hydrate',
        asin: 'b0f1g1flgx',
        marketplace,
        priority: PRIORITY.INTERACTIVE,
        force: true,
        requestId: '00000000-0000-4000-8000-000000000001',
      })),
      { db, now },
    );

    assert.deepEqual(result, { acknowledged: true, count: 4 });
    assert.deepEqual(options, { ordered: false });
    assert.equal(operations.length, 4);
    assert.deepEqual(operations.map((operation) => operation.updateOne.filter.marketplace), [
      'DE', 'IT', 'FR', 'ES',
    ]);
    for (const operation of operations) {
      assert.equal(operation.updateOne.filter.asin, 'B0F1G1FLGX');
      assert.equal(
        operation.updateOne.filter.requestId,
        '00000000-0000-4000-8000-000000000001',
      );
      assert.equal(operation.updateOne.update.$set.priority, 300);
      assert.equal(
        operation.updateOne.update.$set.requestId,
        '00000000-0000-4000-8000-000000000001',
      );
    }
  });

  it('does not let a requestless forced job match and downgrade an interactive request', async () => {
    let operations;
    const db = {
      collection() {
        return {
          async bulkWrite(nextOperations) {
            operations = nextOperations;
            return { acknowledged: true };
          },
        };
      },
    };

    await enqueueMany([{
      type: 'hydrate',
      asin: 'B0F1G1FLGX',
      marketplace: 'DE',
      priority: PRIORITY.HIGH,
      force: true,
    }], { db, now: new Date('2026-07-25T10:00:00.000Z') });

    assert.deepEqual(
      operations[0].updateOne.filter.requestId,
      { $exists: false },
    );
    assert.equal(operations[0].updateOne.update.$set.priority, PRIORITY.CRITICAL);
  });

  it('uses the same request-safe filter for the single-job enqueue path', async () => {
    let operation;
    const db = {
      collection() {
        return {
          async bulkWrite(operations) {
            [operation] = operations;
            return { acknowledged: true };
          },
        };
      },
    };

    await enqueue({
      type: 'hydrate',
      asin: 'B0F1G1FLGX',
      marketplace: 'DE',
      priority: PRIORITY.HIGH,
      force: true,
    }, { db, now: new Date('2026-07-25T10:00:00.000Z') });

    assert.deepEqual(operation.updateOne.filter.requestId, { $exists: false });
    assert.equal(operation.updateOne.update.$set.priority, PRIORITY.CRITICAL);
  });
});
