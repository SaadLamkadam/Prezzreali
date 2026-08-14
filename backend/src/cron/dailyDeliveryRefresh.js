/**
 * Daily delivery refresh.
 *
 * Once per day, enqueue a `hydrate` job for every (asin, marketplace) pair
 * that is currently purchasable — i.e. the price row reports
 * `availabilityStatus ∈ {available, restricted}` and has a numeric basePrice.
 *
 * Why purchasable-only:
 *   - We only show shipping/totals for purchasable rows (I9 invariant), so
 *     refreshing unavailable rows wastes WAF budget.
 *   - Newly-discovered ASINs without any purchasable price are picked up by
 *     the catalog-sweep cron (cron/index.js), so they aren't dropped.
 *
 * Pacing:
 *   - All jobs go in at PRIORITY.LOW so user-triggered hydrates preempt them.
 *   - Throughput is capped by the refresh worker's per-marketplace concurrency.
 */

import { getDatabase } from '../db/connection.js';
import { enqueue as enqueueDefault, PRIORITY } from '../services/refreshQueue.js';
import { logger as defaultLogger } from '../utils/logger.js';

const PURCHASABLE_STATUSES = ['available', 'restricted'];

function isPurchasable(price) {
  if (!price) return false;
  if (!PURCHASABLE_STATUSES.includes(price.availabilityStatus)) return false;
  if (price.basePrice === null || price.basePrice === undefined) return false;
  return true;
}

/**
 * Enqueue a daily hydrate sweep for every purchasable (asin, marketplace) pair.
 *
 * @param {object} [opts]
 * @param {import('mongodb').Db} [opts.db]
 * @param {(job: object) => Promise<unknown>} [opts.enqueue]
 * @param {{ info: Function, error: Function }} [opts.logger]
 * @returns {Promise<{ products: number, enqueued: number, skipped: number }>}
 */
export async function enqueueDailyDeliveryRefresh({
  db = getDatabase(),
  enqueue = enqueueDefault,
  logger = defaultLogger,
} = {}) {
  const filter = {
    prices: {
      $elemMatch: {
        availabilityStatus: { $in: PURCHASABLE_STATUSES },
        basePrice: { $ne: null },
      },
    },
  };

  const cursor = db
    .collection('products')
    .find(filter, { projection: { asin: 1, prices: 1 } });

  let products = 0;
  let enqueued = 0;
  let skipped = 0;

  for await (const product of cursor) {
    products += 1;
    for (const price of product.prices || []) {
      if (!isPurchasable(price)) {
        skipped += 1;
        continue;
      }
      try {
        await enqueue({
          type: 'hydrate',
          asin: product.asin,
          marketplace: price.marketplace,
          priority: PRIORITY.LOW,
        });
        enqueued += 1;
      } catch (err) {
        logger.error(
          { err, asin: product.asin, marketplace: price.marketplace },
          'Daily delivery refresh: enqueue failed'
        );
      }
    }
  }

  logger.info(
    { products, enqueued, skipped },
    'Cron: daily delivery refresh enqueued'
  );

  // Record the run so /api/data-quality/catalog-stats can show freshness
  // and a "did the cron actually run?" alert can fire when it stops.
  try {
    await db.collection('cron_runs').insertOne({
      name: 'daily-delivery-refresh',
      status: 'success',
      finishedAt: new Date(),
      products,
      enqueued,
      skipped,
    });
  } catch (err) {
    logger.error(
      { err },
      'Daily delivery refresh: cron_runs insert failed (non-fatal)'
    );
  }

  return { products, enqueued, skipped };
}
