/**
 * Backfill category field for products that have a title but no category.
 *
 * Uses the shared localized classifier in ../utils/inferCategory.js (DE/IT/FR/ES
 * aware — an English-only classifier left most of the catalog uncategorized
 * because titles are localized). Streams in batches of 500 to avoid loading the
 * full catalog into memory. Safe to run multiple times — only updates products
 * with null/unknown/missing/Electronics category.
 *
 * Run:
 *   node backend/src/scripts/backfill-categories.js
 *   node backend/src/scripts/backfill-categories.js --dry-run
 */

import { getDatabase, connectDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';
import { inferCategory } from '../utils/inferCategory.js';

const BATCH_SIZE = 500;

export async function backfillCategories({ dryRun = false } = {}) {
  const db = getDatabase();

  const filter = {
    $or: [
      { category: null },
      { category: { $exists: false } },
      { category: 'unknown' },
      { category: 'Electronics' }, // re-classify generic Electronics that may be more specific
    ],
    $and: [
      { $or: [{ canonicalTitle: { $ne: null } }, { title: { $ne: null } }] },
    ],
  };

  const total = await db.collection('products').countDocuments(filter);
  logger.info({ total, dryRun }, 'backfill-categories: starting');

  let cursor = db.collection('products').find(filter, {
    projection: { _id: 1, asin: 1, category: 1, canonicalTitle: 1, title: 1 },
  });

  let processed = 0;
  let updated = 0;
  let skipped = 0;
  const ops = [];

  for await (const doc of cursor) {
    const titleText = doc.canonicalTitle || doc.title || '';
    const inferred = inferCategory(titleText);

    if (!inferred || inferred === doc.category) {
      skipped++;
      processed++;
      continue;
    }

    ops.push({
      updateOne: {
        filter: { _id: doc._id },
        update: { $set: { category: inferred, categorySource: 'title-infer' } },
      },
    });
    updated++;
    processed++;

    if (ops.length >= BATCH_SIZE) {
      if (!dryRun) await db.collection('products').bulkWrite(ops, { ordered: false });
      ops.length = 0;
      logger.info({ processed, updated, total }, 'backfill-categories: progress');
    }
  }

  if (ops.length > 0 && !dryRun) {
    await db.collection('products').bulkWrite(ops, { ordered: false });
  }

  logger.info({ processed, updated, skipped, dryRun }, 'backfill-categories: complete');
  return { processed, updated, skipped };
}

if (process.argv[1] && process.argv[1].endsWith('backfill-categories.js')) {
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    await connectDatabase();
    const result = await backfillCategories({ dryRun });
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  })();
}
