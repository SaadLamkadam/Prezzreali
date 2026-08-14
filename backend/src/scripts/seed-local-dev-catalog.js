/**
 * Local-dev catalog seed.
 *
 * Writes a small, deterministic, clearly-labelled set of products into the
 * local Mongo so the Docker stack can render product cards and product
 * pages without hitting production Atlas, without scraping Amazon, and
 * without enabling workers.
 *
 * Governed by INV-SEED-001..010 (see docs/INVARIANTS.md). The hard rules:
 *   - refuses non-local Mongo targets (no Atlas, no SRV, no prod DB names)
 *   - every document carries a queryable seed marker
 *   - upserts by ASIN — re-running is idempotent
 *   - never calls Amazon, the hydrator, or any scraper module
 *   - never marks a row as confirmed / cart-simulated / live truth
 *
 * Run with:  npm run seed:local-dev
 */

import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { logger } from '../utils/logger.js';
import { SEED_PRODUCTS, SEED_MARKER, isSafeLocalMongoUri, isSafeDbName } from './seed-local-dev-data.js';

const PRODUCTS_COLLECTION = 'products';

function resolveMongoTarget() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI not set — refusing to run');
  }
  if (!isSafeLocalMongoUri(uri)) {
    throw new Error(
      `Refusing to seed against non-local Mongo target. URI prefix indicates production-like (mongodb+srv or remote host). Got: ${uri.replace(/\/\/[^@]*@/, '//<redacted>@')}`,
    );
  }
  // The URI may carry the DB name in the path (mongodb://host/dbname) or
  // not. Default matches backend/src/db/connection.js fallback.
  const url = new URL(uri.replace(/^mongodb:\/\//, 'http://')); // URL parser quirk
  const pathDb = url.pathname.replace(/^\//, '');
  const dbName = pathDb || 'malta_price_compare';
  if (!isSafeDbName(dbName)) {
    throw new Error(`Refusing to seed against suspicious DB name: ${dbName}`);
  }
  return { uri, dbName };
}

async function seed() {
  const { uri, dbName } = resolveMongoTarget();
  logger.info({ dbName }, 'Local-dev seed: connecting');
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(dbName);
    const col = db.collection(PRODUCTS_COLLECTION);

    let inserted = 0;
    let updated = 0;
    const now = new Date();

    for (const product of SEED_PRODUCTS) {
      const doc = {
        ...product,
        ...SEED_MARKER,
        seededAt: now,
        updatedAt: now,
      };
      const res = await col.updateOne(
        { asin: product.asin },
        {
          $setOnInsert: { createdAt: now },
          $set: doc,
        },
        { upsert: true },
      );
      if (res.upsertedCount > 0) inserted += 1;
      else if (res.modifiedCount > 0) updated += 1;
    }

    logger.info(
      { inserted, updated, total: SEED_PRODUCTS.length, dbName },
      `✓ Local-dev seed complete: ${inserted} inserted, ${updated} updated`,
    );
  } finally {
    await client.close();
  }
}

seed().catch((err) => {
  logger.error({ err: err.message }, '✗ Local-dev seed failed');
  process.exit(1);
});
