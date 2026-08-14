import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueDailyDeliveryRefresh } from './dailyDeliveryRefresh.js';

const silentLogger = { info() {}, error() {}, warn() {}, debug() {} };

function makeFakeDb(products, cronRuns = []) {
  return {
    collection(name) {
      if (name === 'cron_runs') {
        return {
          async insertOne(doc) {
            cronRuns.push(doc);
            return { acknowledged: true };
          },
        };
      }
      return {
        find(filter) {
          // Mirror the real filter so we exercise the same matching logic.
          const matched = products.filter((p) => {
            const elem = filter?.prices?.$elemMatch;
            if (!elem) return true;
            return (p.prices || []).some((price) => {
              const statusOk = elem.availabilityStatus.$in.includes(price.availabilityStatus);
              const priceOk = price.basePrice !== null && price.basePrice !== undefined;
              return statusOk && priceOk;
            });
          });
          return {
            // node-style async iterator
            async *[Symbol.asyncIterator]() {
              for (const p of matched) yield p;
            },
          };
        },
      };
    },
  };
}

describe('enqueueDailyDeliveryRefresh', () => {
  it('enqueues a hydrate job for every purchasable (asin, marketplace) pair', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };

    const db = makeFakeDb([
      {
        asin: 'B001',
        prices: [
          { marketplace: 'DE', availabilityStatus: 'available', basePrice: 12.5 },
          { marketplace: 'IT', availabilityStatus: 'restricted', basePrice: 13.0 },
        ],
      },
      {
        asin: 'B002',
        prices: [
          { marketplace: 'FR', availabilityStatus: 'available', basePrice: 9.99 },
        ],
      },
    ]);

    const result = await enqueueDailyDeliveryRefresh({
      db,
      enqueue: fakeEnqueue,
      logger: silentLogger,
    });

    assert.equal(result.products, 2);
    assert.equal(result.enqueued, 3);
    assert.equal(result.skipped, 0);
    assert.equal(calls.length, 3);

    for (const job of calls) {
      assert.equal(job.type, 'hydrate');
      assert.equal(typeof job.asin, 'string');
      assert.equal(typeof job.marketplace, 'string');
      assert.ok(Number.isFinite(job.priority), 'priority must be numeric');
    }

    const pairs = calls.map((j) => `${j.asin}:${j.marketplace}`).sort();
    assert.deepEqual(pairs, ['B001:DE', 'B001:IT', 'B002:FR']);
  });

  it('skips price rows that are not purchasable but counts them', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };

    const db = makeFakeDb([
      {
        asin: 'B003',
        prices: [
          { marketplace: 'DE', availabilityStatus: 'available', basePrice: 10 },
          { marketplace: 'IT', availabilityStatus: 'unavailable', basePrice: 10 },
          { marketplace: 'FR', availabilityStatus: 'available', basePrice: null },
          { marketplace: 'ES', availabilityStatus: 'available' }, // basePrice undefined
        ],
      },
    ]);

    const result = await enqueueDailyDeliveryRefresh({
      db,
      enqueue: fakeEnqueue,
      logger: silentLogger,
    });

    assert.equal(result.products, 1);
    assert.equal(result.enqueued, 1);
    assert.equal(result.skipped, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].marketplace, 'DE');
  });

  it('does not throw when products have no prices', async () => {
    const calls = [];
    const fakeEnqueue = async (job) => { calls.push(job); };

    // Mongo filter excludes these, but defensively prove the loop is safe.
    const db = {
      collection(name) {
        if (name === 'cron_runs') {
          return { async insertOne() { return { acknowledged: true }; } };
        }
        return {
          find() {
            return {
              async *[Symbol.asyncIterator]() {
                yield { asin: 'B004' };
                yield { asin: 'B005', prices: [] };
              },
            };
          },
        };
      },
    };

    const result = await enqueueDailyDeliveryRefresh({
      db,
      enqueue: fakeEnqueue,
      logger: silentLogger,
    });

    assert.equal(result.products, 2);
    assert.equal(result.enqueued, 0);
    assert.equal(result.skipped, 0);
    assert.equal(calls.length, 0);
  });

  it('records a cron_runs row so the dashboard knows the cron ran', async () => {
    const cronRuns = [];
    const fakeEnqueue = async () => {};

    const db = makeFakeDb(
      [
        {
          asin: 'B100',
          prices: [
            { marketplace: 'DE', availabilityStatus: 'available', basePrice: 7 },
          ],
        },
      ],
      cronRuns
    );

    await enqueueDailyDeliveryRefresh({
      db,
      enqueue: fakeEnqueue,
      logger: silentLogger,
    });

    assert.equal(cronRuns.length, 1);
    assert.equal(cronRuns[0].name, 'daily-delivery-refresh');
    assert.equal(cronRuns[0].status, 'success');
    assert.equal(cronRuns[0].products, 1);
    assert.equal(cronRuns[0].enqueued, 1);
    assert.ok(cronRuns[0].finishedAt instanceof Date);
  });

  it('continues after an enqueue failure on a single row', async () => {
    const calls = [];
    let firstCall = true;
    const flakyEnqueue = async (job) => {
      if (firstCall) {
        firstCall = false;
        throw new Error('queue down');
      }
      calls.push(job);
    };

    const db = makeFakeDb([
      {
        asin: 'B006',
        prices: [
          { marketplace: 'DE', availabilityStatus: 'available', basePrice: 5 },
          { marketplace: 'IT', availabilityStatus: 'available', basePrice: 6 },
        ],
      },
    ]);

    const result = await enqueueDailyDeliveryRefresh({
      db,
      enqueue: flakyEnqueue,
      logger: silentLogger,
    });

    assert.equal(result.products, 1);
    assert.equal(result.enqueued, 1, 'second job should still go through');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].marketplace, 'IT');
  });
});
