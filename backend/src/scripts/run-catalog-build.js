/**
 * Trigger buildCatalog() immediately — same as the nightly cron but on demand.
 * Run this to grow the catalog without waiting for 03:30 UTC.
 *
 *   MONGODB_URI=mongodb://admin:changeme@localhost:27017/malta-price-compare?authSource=admin \
 *     node src/scripts/run-catalog-build.js
 *
 * Pass ?marketplace=DE to crawl a single market.
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { buildCatalog } from '../workers/catalogCrawler.js';

async function main() {
  await connectDatabase();
  const db = getDatabase();

  const before = await db.collection('products').countDocuments();
  console.log(`Catalog before: ${before} products`);
  console.log('Starting catalog discovery — this takes 2-5 minutes...\n');

  const result = await buildCatalog();

  const after = await db.collection('products').countDocuments();
  const queued = await db.collection('refresh_jobs').countDocuments({ status: 'pending' });

  console.log(`\nDiscovery complete:`);
  console.log(`  ASINs found  : ${result.totalDiscovered}`);
  console.log(`  New to catalog: ${result.totalNew}`);
  console.log(`  Catalog now  : ${after} products (+${after - before})`);
  console.log(`  Jobs queued  : ${queued} pending hydration`);

  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error('Catalog build failed:', err.message);
  try { await disconnectDatabase(); } catch {}
  process.exit(1);
});
