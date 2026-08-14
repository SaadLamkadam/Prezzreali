#!/usr/bin/env node
/**
 * Queue hydration for a marketplace that needs prices
 * Usage: node scripts/queueHydration.js [marketplace]
 */

import { getDatabase, connectDatabase } from '../src/db/connection.js';
import { enqueue, PRIORITY } from '../src/services/refreshQueue.js';
import { logger } from '../src/utils/logger.js';

const marketplace = process.argv[2] || 'ES';
const limit = parseInt(process.argv[3] || '50');

async function main() {
  try {
    await connectDatabase();

    const db = getDatabase();
    const products = await db
      .collection('products')
      .find({
        'prices.needsHydration': true,
        'prices.marketplace': marketplace,
      })
      .project({ asin: 1, prices: 1 })
      .limit(limit)
      .toArray();

    logger.info({ marketplace, count: products.length }, 'Found products needing hydration');

    let enqueued = 0;
    for (const product of products) {
      const prices = product.prices || [];
      for (const price of prices) {
        if (price.marketplace === marketplace && price.needsHydration) {
          await enqueue({
            type: 'hydrate',
            asin: product.asin,
            marketplace,
            priority: PRIORITY.NORMAL,
          });
          enqueued += 1;
        }
      }
    }

    logger.info({ enqueued }, 'Hydration jobs enqueued');
    process.exit(0);
  } catch (err) {
    logger.error(err, 'Failed');
    process.exit(1);
  }
}

main();
