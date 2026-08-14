/**
 * End-to-end validation for the daily delivery refresh cron.
 *
 * Runs against a real MongoDB (the local docker compose by default).
 * Seeds 5 purchasable products, invokes enqueueDailyDeliveryRefresh()
 * directly, then computeCatalogStats(), and asserts the chain works.
 *
 * Run:
 *   MONGODB_URI=mongodb://admin:changeme@localhost:27017/malta-price-compare?authSource=admin \
 *     node src/scripts/validate-daily-refresh.js
 *
 * Idempotent — uses a dedicated ASIN namespace ("VAL_") so it doesn't
 * collide with real data, and cleans up after itself.
 */

import 'dotenv/config';
import assert from 'node:assert/strict';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { enqueueDailyDeliveryRefresh } from '../cron/dailyDeliveryRefresh.js';
import { computeCatalogStats } from '../routes/dataQualityPublic.js';

const TEST_NAMESPACE = 'VAL_';
const NOW = Date.now();

function fakeProduct(asin, marketplaces) {
  return {
    asin,
    title: `Validation product ${asin}`,
    prices: marketplaces.map((mp, i) => ({
      marketplace: mp,
      availabilityStatus: 'available',
      basePrice: 10 + i,
      shippingPrice: null,
      fetchedAt: new Date(NOW - 2 * 60 * 60 * 1000), // 2h ago
    })),
    updatedAt: new Date(NOW - 2 * 60 * 60 * 1000),
  };
}

async function main() {
  await connectDatabase();
  const db = getDatabase();
  const products = db.collection('products');
  const cronRuns = db.collection('cron_runs');
  const queue = db.collection('refresh_jobs');

  console.log('▶ Cleaning prior validation state...');
  await products.deleteMany({ asin: { $regex: `^${TEST_NAMESPACE}` } });
  await cronRuns.deleteMany({ name: 'daily-delivery-refresh', enqueued: { $gte: 0 }, _validation: true });
  await queue.deleteMany({ asin: { $regex: `^${TEST_NAMESPACE}` } });

  console.log('▶ Seeding 5 purchasable products across DE/IT/FR/ES...');
  const seeded = [
    fakeProduct(`${TEST_NAMESPACE}001`, ['DE', 'IT']),
    fakeProduct(`${TEST_NAMESPACE}002`, ['DE']),
    fakeProduct(`${TEST_NAMESPACE}003`, ['FR', 'ES']),
    fakeProduct(`${TEST_NAMESPACE}004`, ['IT']),
    fakeProduct(`${TEST_NAMESPACE}005`, ['DE', 'IT', 'FR']),
  ];
  await products.insertMany(seeded);
  console.log(`  → seeded ${seeded.length} products, ${seeded.reduce((s, p) => s + p.prices.length, 0)} purchasable price rows`);

  console.log('▶ Running enqueueDailyDeliveryRefresh()...');
  const result = await enqueueDailyDeliveryRefresh();
  console.log(`  → result: ${JSON.stringify(result)}`);

  assert.ok(result.products >= 5, `expected ≥5 products, got ${result.products}`);
  assert.ok(result.enqueued >= 9, `expected ≥9 enqueued (sum of price rows), got ${result.enqueued}`);

  console.log('▶ Verifying cron_runs row was written...');
  const lastRun = await cronRuns.findOne(
    { name: 'daily-delivery-refresh', status: 'success' },
    { sort: { finishedAt: -1 } }
  );
  assert.ok(lastRun, 'cron_runs row missing');
  assert.ok(lastRun.finishedAt instanceof Date, 'finishedAt not a Date');
  assert.ok(lastRun.enqueued >= 9, 'cron_runs.enqueued mismatch');
  console.log(`  → cron_runs: name=${lastRun.name}, enqueued=${lastRun.enqueued}, at=${lastRun.finishedAt.toISOString()}`);

  console.log('▶ Verifying refresh_jobs queue received hydrate jobs...');
  const queued = await queue.find({ asin: { $regex: `^${TEST_NAMESPACE}` } }).toArray();
  assert.ok(queued.length >= 9, `expected ≥9 queued jobs, got ${queued.length}`);
  for (const job of queued) {
    assert.equal(job.type, 'hydrate');
    assert.ok(['DE', 'IT', 'FR', 'ES'].includes(job.marketplace));
  }
  console.log(`  → ${queued.length} hydrate jobs queued`);

  console.log('▶ Calling computeCatalogStats() against real DB...');
  const stats = await computeCatalogStats({ db });
  console.log(JSON.stringify(stats, null, 2));

  assert.ok(stats.products.total >= 5, 'catalog total wrong');
  assert.ok(stats.products.purchasable >= 5, 'purchasable count wrong');
  assert.ok(stats.freshness.newestPriceAt, 'newestPriceAt missing');
  assert.ok(stats.freshness.oldestPriceAt, 'oldestPriceAt missing');
  assert.equal(
    stats.cron.dailyDeliveryRefreshStale,
    false,
    'cron should not be stale immediately after running'
  );
  assert.ok(
    stats.cron.dailyDeliveryRefreshLastSuccessAt,
    'lastSuccessAt should be set'
  );

  console.log('▶ Cleaning up validation state...');
  await products.deleteMany({ asin: { $regex: `^${TEST_NAMESPACE}` } });
  await queue.deleteMany({ asin: { $regex: `^${TEST_NAMESPACE}` } });

  console.log('\n✅ Daily delivery refresh end-to-end validation: PASS');
  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error('\n❌ Validation FAILED:', err.message);
  console.error(err.stack);
  try { await disconnectDatabase(); } catch {}
  process.exit(1);
});
