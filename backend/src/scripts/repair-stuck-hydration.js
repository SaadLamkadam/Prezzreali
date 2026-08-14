/**
 * One-shot repair for rows stuck in the `available + shippingPriceSource:null`
 * inconsistency.
 *
 * Root cause: the hydrator returned availabilityStatus:'available' with
 * shippingPrice:null and verificationTier:null (block_missing outcome), so
 * the DB row looked "available" but had no Malta shipping data at all.
 * The search API normaliser then emitted shippingPriceSource:'missing' and
 * totalPrice:null. The smoke test sees these as non-confirmed rows.
 *
 * What this script does:
 *  1. Fix stuck rows:  available + shippingPrice:null + shippingPriceSource:null
 *     → availabilityStatus:'checkout-only' + needsHydration:true
 *     This is truthful: the item IS purchasable but Malta shipping is unknown.
 *
 *  2. Force-re-queue rows most likely to yield a confirmed total on retry.
 *     Specifically B0CJ2LG7DR IT/ES (shippingPrice=0, src=inferred) —
 *     Amazon.it and Amazon.es often confirm free delivery on re-hydration
 *     when the Malta session is healthy.
 *
 * Run once on production immediately after deploying the hydrator fix:
 *   MONGODB_URI=<prod-uri> node src/scripts/repair-stuck-hydration.js
 *
 * Idempotent: safe to run multiple times (upsert semantics).
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { logger } from '../utils/logger.js';

// ASINs whose inferred-free rows are the fastest path to a confirmed total.
// These have shippingPrice=0 with src=inferred; force re-hydration may
// confirm them as truly free Malta delivery.
const FORCE_REHYDRATE = [
  { asin: 'B0CJ2LG7DR', marketplace: 'IT' },
  { asin: 'B0CJ2LG7DR', marketplace: 'ES' },
];

async function main() {
  await connectDatabase();
  const db = getDatabase();
  const products = db.collection('products');

  // --- Step 1: Fix rows stuck in available + null shipping ---
  // Find products that have at least one price row matching the bad state.
  const cursor = products.find({
    prices: {
      $elemMatch: {
        availabilityStatus: 'available',
        shippingPrice: null,
        shippingPriceSource: { $in: [null, 'missing'] },
        needsHydration: false,
      },
    },
  });

  let fixed = 0;
  let requeued = 0;

  for await (const product of cursor) {
    for (const price of product.prices || []) {
      if (
        price.availabilityStatus === 'available' &&
        price.shippingPrice === null &&
        (price.shippingPriceSource == null || price.shippingPriceSource === 'missing') &&
        price.needsHydration === false
      ) {
        await products.updateOne(
          { asin: product.asin, 'prices.marketplace': price.marketplace },
          {
            $set: {
              'prices.$.availabilityStatus': 'checkout-only',
              'prices.$.needsHydration': true,
              'prices.$.shippingPriceSource': 'checkout-only',
            },
            $currentDate: { updatedAt: true },
          }
        );
        fixed++;

        // Enqueue a hydration retry (normal priority — not forced so it
        // doesn't jump over other pending work, but it will be picked up).
        await enqueue({
          type: 'hydrate',
          asin: product.asin,
          marketplace: price.marketplace,
          priority: PRIORITY.NORMAL,
          reason: 'repair-stuck-hydration',
        });
        requeued++;

        logger.info(
          { asin: product.asin, marketplace: price.marketplace },
          'Fixed stuck available+null-shipping row → checkout-only, re-queued'
        );
      }
    }
  }

  // --- Step 2: Force-re-queue inferred-free candidates ---
  for (const { asin, marketplace } of FORCE_REHYDRATE) {
    await enqueue({
      type: 'hydrate',
      asin,
      marketplace,
      priority: PRIORITY.NORMAL,
      force: true,
      reason: 'repair-stuck-hydration-force',
    });
    logger.info({ asin, marketplace }, 'Force-enqueued for inferred-free confirmation');
    requeued++;
  }

  logger.info({ fixed, requeued }, 'repair-stuck-hydration complete');
  console.log(`\nRepair complete: ${fixed} rows fixed, ${requeued} jobs enqueued`);

  await disconnectDatabase();
}

main().catch(async (err) => {
  logger.error(err, 'repair-stuck-hydration failed');
  try { await disconnectDatabase(); } catch {}
  process.exit(1);
});
