/**
 * Emergency cache flush — removes shipping_cache entries written without confirmed
 * Malta context that claim shippingOutcome='ok', then resets recent products.prices[]
 * rows hydrated with inferred context back to needsHydration=true so they are
 * re-scraped with the fixed session logic.
 *
 * Run once after deploying the Malta context fixes:
 *   node backend/src/scripts/flush-delivery-cache.js
 */

import { connectDatabase, getDatabase, disconnectDatabase } from '../db/connection.js';

async function main() {
  await connectDatabase();
  const db = getDatabase();

  // 1. Delete poisoned shipping_cache entries: written without Malta context
  // but claiming outcome='ok', which means they hold domestic shipping prices.
  const cacheResult = await db.collection('shipping_cache').deleteMany({
    $or: [
      { maltaContextConfirmed: false, shippingOutcome: 'ok' },
      { maltaContextConfirmed: null, shippingOutcome: 'ok' },
    ],
  });
  console.log(`[flush] Deleted ${cacheResult.deletedCount} poisoned shipping_cache entries`);

  // 2. Reset products.prices[] rows that are inferred + hydrated in the past 24h
  // back to needsHydration=true so the worker re-fetches them with correct context.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const productsResult = await db.collection('products').updateMany(
    {
      prices: {
        $elemMatch: {
          verificationTier: { $in: ['inferred', 'unverified_context'] },
          lastChecked: { $gte: since },
        },
      },
    },
    {
      $set: {
        'prices.$[elem].needsHydration': true,
        'prices.$[elem].shippingPrice': null,
        'prices.$[elem].totalPrice': null,
        'prices.$[elem].shippingPriceSource': null,
        'prices.$[elem].verificationTier': null,
      },
    },
    {
      arrayFilters: [
        {
          'elem.verificationTier': { $in: ['inferred', 'unverified_context'] },
          'elem.lastChecked': { $gte: since },
        },
      ],
    }
  );
  console.log(`[flush] Reset ${productsResult.modifiedCount} product documents to needsHydration=true`);

  await disconnectDatabase();
  console.log('[flush] Done.');
}

main().catch((err) => {
  console.error('[flush] Fatal error:', err.message);
  process.exit(1);
});
