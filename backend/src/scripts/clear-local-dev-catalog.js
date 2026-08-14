/**
 * Local-dev catalog clear.
 *
 * Removes only documents marked by seed-local-dev-catalog.js. Refuses
 * non-local Mongo targets and never falls back to a wide deleteMany.
 *
 * Run with:  npm run seed:local-dev:clear
 */

import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { logger } from '../utils/logger.js';
import { SEED_MARKER, isSafeLocalMongoUri, isSafeDbName } from './seed-local-dev-data.js';

const PRODUCTS_COLLECTION = 'products';

function resolveMongoTarget() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI not set — refusing to run');
  if (!isSafeLocalMongoUri(uri)) {
    throw new Error(
      `Refusing to clear against non-local Mongo target. Got: ${uri.replace(/\/\/[^@]*@/, '//<redacted>@')}`,
    );
  }
  const url = new URL(uri.replace(/^mongodb:\/\//, 'http://'));
  const dbName = url.pathname.replace(/^\//, '') || 'malta_price_compare';
  if (!isSafeDbName(dbName)) {
    throw new Error(`Refusing to clear suspicious DB name: ${dbName}`);
  }
  return { uri, dbName };
}

async function clear() {
  const { uri, dbName } = resolveMongoTarget();
  logger.info({ dbName }, 'Local-dev clear: connecting');
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(dbName);
    const filter = {
      seeded: SEED_MARKER.seeded,
      source: SEED_MARKER.source,
      seedVersion: SEED_MARKER.seedVersion,
    };
    const res = await db.collection(PRODUCTS_COLLECTION).deleteMany(filter);
    logger.info(
      { deleted: res.deletedCount, dbName, filter },
      `✓ Local-dev clear complete: ${res.deletedCount} seed documents removed`,
    );
  } finally {
    await client.close();
  }
}

clear().catch((err) => {
  logger.error({ err: err.message }, '✗ Local-dev clear failed');
  process.exit(1);
});
