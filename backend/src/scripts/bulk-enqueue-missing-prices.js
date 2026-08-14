/**
 * bulk-enqueue-missing-prices — fast MongoDB bulk enqueue for all unhydrated price slots.
 *
 * Scans the `products` collection for items with missing prices, empty prices arrays,
 * or `needsHydration: true` / `basePrice: null` rows across DE, IT, FR, and ES.
 * Uses batch inserts into `refresh_jobs` deduplicated against already pending/in-progress jobs.
 *
 * Usage:
 *   node src/scripts/bulk-enqueue-missing-prices.js
 *   DRY_RUN=true node src/scripts/bulk-enqueue-missing-prices.js
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const DRY_RUN = process.env.DRY_RUN === 'true';
const BATCH_SIZE = 1000;
const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const PRIORITY_BACKFILL = 80;

async function main() {
  await connectDatabase();
  const db = getDatabase();

  console.log('====================================================');
  console.log('   MONGODB BULK ENQUEUE UNHYDRATED PRICES PIPELINE');
  console.log('====================================================\n');

  console.log('1. Loading existing pending and in-progress job keys...');
  const existingJobs = await db.collection('refresh_jobs')
    .find(
      { status: { $in: ['pending', 'in_progress'] } },
      { projection: { asin: 1, marketplace: 1 } }
    )
    .toArray();
  const existingKeys = new Set(existingJobs.map((j) => `${j.asin}:${j.marketplace}`));
  console.log(`✓ Loaded ${existingKeys.size.toLocaleString()} active queued jobs for deduplication.\n`);

  console.log('2. Querying products requiring price hydration...');
  // Find products with missing or unhydrated prices
  const unhydratedProducts = await db.collection('products')
    .find(
      {
        $or: [
          { prices: { $exists: false } },
          { prices: { $size: 0 } },
          { 'prices.basePrice': null },
          { 'prices.needsHydration': true },
        ],
      },
      { projection: { asin: 1, discoveredIn: 1, prices: 1 } }
    )
    .toArray();

  console.log(`✓ Found ${unhydratedProducts.length.toLocaleString()} candidate products.\n`);

  if (unhydratedProducts.length === 0) {
    console.log('✅ All products are fully hydrated!');
    await disconnectDatabase();
    return;
  }

  const now = new Date();
  const newJobs = [];

  for (const product of unhydratedProducts) {
    const asin = String(product.asin || '').toUpperCase();
    if (!asin || asin.length !== 10) continue;

    const existingPrices = new Map(
      (product.prices || []).map((p) => [p.marketplace, p])
    );

    let mps = Array.isArray(product.discoveredIn) && product.discoveredIn.length > 0
      ? product.discoveredIn.filter((m) => MARKETPLACES.includes(m))
      : MARKETPLACES;
    if (mps.length === 0) mps = MARKETPLACES;

    for (const mp of mps) {
      const key = `${asin}:${mp}`;
      if (existingKeys.has(key)) continue;

      const priceRow = existingPrices.get(mp);
      const needsHydration = !priceRow || priceRow.basePrice === null || priceRow.needsHydration === true;
      if (!needsHydration) continue;

      existingKeys.add(key);
      newJobs.push({
        type: 'hydrate',
        mode: 'auto',
        asin,
        marketplace: mp,
        priority: PRIORITY_BACKFILL,
        reason: 'missing_price_backfill',
        status: 'pending',
        attempts: 0,
        retries: 0,
        createdAt: now,
        scheduledFor: now,
        error: null,
        lastErrorClass: null,
        lastFailReason: null,
        startedAt: null,
        finishedAt: null,
      });
    }
  }

  console.log(`3. Total new hydration jobs to enqueue: ${newJobs.length.toLocaleString()}\n`);

  if (DRY_RUN) {
    console.log('DRY_RUN=true — no writes performed.');
    await disconnectDatabase();
    return;
  }

  if (newJobs.length === 0) {
    console.log('✅ All candidate price slots are already enqueued in refresh_jobs!');
    await disconnectDatabase();
    return;
  }

  let inserted = 0;
  for (let i = 0; i < newJobs.length; i += BATCH_SIZE) {
    const batch = newJobs.slice(i, i + BATCH_SIZE);
    const result = await db.collection('refresh_jobs').insertMany(batch, { ordered: false });
    inserted += result.insertedCount;
    process.stdout.write(`  Enqueued ${inserted.toLocaleString()} / ${newJobs.length.toLocaleString()} jobs...\r`);
  }

  console.log(`\n\n✅ Successfully enqueued ${inserted.toLocaleString()} hydration jobs into MongoDB refresh_jobs!`);
  logger.info({ inserted, total: newJobs.length }, 'bulk-enqueue-missing-prices complete');

  await disconnectDatabase();
}

main().catch((err) => {
  console.error('bulk-enqueue-missing-prices failed:', err?.message || err);
  process.exit(1);
});
