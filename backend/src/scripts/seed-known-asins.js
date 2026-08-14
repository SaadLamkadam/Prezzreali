import { getDatabase, connectDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { logger } from '../utils/logger.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const STALE_MS = 2 * 60 * 60 * 1000; // 2 hours

export async function seedKnownAsins({ dryRun = false } = {}) {
  const db = getDatabase();
  const now = Date.now();
  const staleCutoff = new Date(now - STALE_MS);

  const products = await db.collection('products').find(
    {
      maltaSuppressed: { $ne: true },
      catalogStatus: { $ne: 'SUSPENDED' },
      $or: [
        { 'prices.needsHydration': true },
        { 'prices.lastChecked': null },
        { 'prices.lastChecked': { $lt: staleCutoff } },
      ],
    },
    { projection: { asin: 1, prices: 1 } }
  ).toArray();

  let enqueued = 0;
  let skipped = 0;

  for (const product of products) {
    for (const marketplace of MARKETPLACES) {
      const row = (product.prices || []).find(p => p.marketplace === marketplace);
      const needsWork =
        !row ||
        row.needsHydration === true ||
        !row.lastChecked ||
        new Date(row.lastChecked).getTime() < now - STALE_MS;

      if (!needsWork) { skipped++; continue; }

      if (!dryRun) {
        await enqueue({
          type: 'hydrate',
          asin: product.asin,
          marketplace,
          priority: PRIORITY.HIGH,
          reason: 'seed_known_asins',
        });
      }
      enqueued++;
    }
  }

  logger.info({ enqueued, skipped, dryRun, products: products.length }, 'seed-known-asins complete');
  return { enqueued, skipped };
}

if (process.argv[1] && process.argv[1].endsWith('seed-known-asins.js')) {
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    await connectDatabase();
    const result = await seedKnownAsins({ dryRun });
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  })();
}
