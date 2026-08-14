/**
 * bulk-enqueue-bare-shells — fast batch enqueue for the 24,949 bare shells.
 *
 * Uses a single bulkWrite with ordered:false instead of serial await enqueue()
 * calls. Deduplicates against already-pending/in-progress jobs for the same
 * (asin, marketplace) pair. Safe to run multiple times.
 *
 * Usage:
 *   MONGODB_URI=<uri> node src/scripts/bulk-enqueue-bare-shells.js
 *   MONGODB_URI=<uri> DRY_RUN=true node src/scripts/bulk-enqueue-bare-shells.js
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const DRY_RUN = process.env.DRY_RUN === 'true';
const BATCH_SIZE = 500;
const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const PRIORITY_NORMAL = 50;

async function main() {
  await connectDatabase();
  const db = getDatabase();

  // Load all bare shells
  process.stdout.write('Loading bare shells from products...\n');
  const bare = await db.collection('products')
    .find({ prices: { $size: 0 } }, { projection: { asin: 1, discoveredIn: 1 } })
    .toArray();
  process.stdout.write(`  Found ${bare.length} bare shells\n`);

  if (bare.length === 0) {
    process.stdout.write('Nothing to enqueue.\n');
    await disconnectDatabase();
    return;
  }

  // Load already-pending or in-progress jobs to avoid duplicates
  process.stdout.write('Loading existing pending/in-progress jobs...\n');
  const existingJobs = await db.collection('refresh_jobs')
    .find(
      { status: { $in: ['pending', 'in_progress'] } },
      { projection: { asin: 1, marketplace: 1 } }
    )
    .toArray();
  const existingKeys = new Set(existingJobs.map((j) => `${j.asin}:${j.marketplace}`));
  process.stdout.write(`  ${existingKeys.size} jobs already queued (dedup)\n`);

  // Build the job list
  const now = new Date();
  const jobs = [];
  for (const product of bare) {
    const mps = Array.isArray(product.discoveredIn) && product.discoveredIn.length > 0
      ? product.discoveredIn.filter((m) => MARKETPLACES.includes(m))
      : MARKETPLACES;
    for (const mp of mps) {
      const key = `${product.asin}:${mp}`;
      if (existingKeys.has(key)) continue;
      jobs.push({
        type: 'hydrate',
        mode: 'auto',
        asin: product.asin,
        marketplace: mp,
        priority: PRIORITY_NORMAL,
        reason: 'initial_hydration',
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

  process.stdout.write(`  ${jobs.length} new jobs to insert (after dedup)\n`);

  if (DRY_RUN) {
    process.stdout.write('DRY_RUN=true — no writes made.\n');
    await disconnectDatabase();
    return;
  }

  if (jobs.length === 0) {
    process.stdout.write('All jobs already queued.\n');
    await disconnectDatabase();
    return;
  }

  // Bulk insert in batches of BATCH_SIZE
  let inserted = 0;
  for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
    const batch = jobs.slice(i, i + BATCH_SIZE);
    const result = await db.collection('refresh_jobs').insertMany(batch, { ordered: false });
    inserted += result.insertedCount;
    process.stdout.write(`  Inserted ${inserted}/${jobs.length}...\r`);
  }

  process.stdout.write(`\n  Done — ${inserted} jobs inserted into refresh_jobs\n`);
  logger.info({ inserted, total: jobs.length }, 'bulk-enqueue-bare-shells complete');

  await disconnectDatabase();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
