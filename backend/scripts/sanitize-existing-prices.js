#!/usr/bin/env node
/**
 * One-time migration: apply sanitizePriceRow to every price row currently
 * stored in MongoDB. Nulls scrape artifacts that predate the live INV-SANITY-001
 * gate in refreshWorker (delivery >45d, shipping >60% of base, basePrice <=0).
 *
 * Usage:
 *   node backend/scripts/sanitize-existing-prices.js              # dry-run (default)
 *   node backend/scripts/sanitize-existing-prices.js --execute    # actually write
 *
 * Idempotent: second run on same DB yields zero changes.
 */

import { connectDatabase, getDatabase, closeDatabase } from '../src/db/connection.js';
import { sanitizePriceRow } from '../src/services/priceSanity.js';
import { logger } from '../src/utils/logger.js';

const EXECUTE = process.argv.includes('--execute');

function rowChanged(before, after) {
  const fields = ['basePrice', 'shippingPrice', 'totalPrice', 'deliveryEstimate', 'shippingPriceSource', 'verificationTier'];
  for (const f of fields) {
    if (before?.[f] !== after?.[f]) return true;
  }
  return false;
}

function classifyChange(before, after) {
  const out = { nulledDelivery: 0, nulledShipping: 0, nulledBase: 0 };
  if (before.deliveryEstimate && !after.deliveryEstimate) out.nulledDelivery = 1;
  if (before.shippingPrice != null && after.shippingPrice == null) out.nulledShipping = 1;
  if (before.basePrice != null && after.basePrice == null) out.nulledBase = 1;
  return out;
}

async function main() {
  await connectDatabase();
  const db = getDatabase();

  const cursor = db.collection('products').find(
    {},
    { projection: { asin: 1, prices: 1 } },
  );

  const summary = {
    productsScanned: 0,
    rowsScanned: 0,
    rowsChanged: 0,
    nulledDelivery: 0,
    nulledShipping: 0,
    nulledBase: 0,
    marketplaceBreakdown: {},
  };

  const bulkOps = [];

  for await (const product of cursor) {
    summary.productsScanned += 1;
    const prices = Array.isArray(product.prices) ? product.prices : [];
    if (prices.length === 0) continue;

    const newPrices = prices.map((row) => {
      summary.rowsScanned += 1;
      const sanitized = sanitizePriceRow({
        ...row,
        asin: product.asin,
        marketplace: row.marketplace,
      });
      if (rowChanged(row, sanitized)) {
        summary.rowsChanged += 1;
        const delta = classifyChange(row, sanitized);
        summary.nulledDelivery += delta.nulledDelivery;
        summary.nulledShipping += delta.nulledShipping;
        summary.nulledBase += delta.nulledBase;
        const mp = row.marketplace || 'unknown';
        summary.marketplaceBreakdown[mp] = (summary.marketplaceBreakdown[mp] || 0) + 1;
      }
      return sanitized;
    });

    const anyChanged = newPrices.some((p, i) => rowChanged(prices[i], p));
    if (anyChanged) {
      bulkOps.push({
        updateOne: {
          filter: { _id: product._id },
          update: { $set: { prices: newPrices, updatedAt: new Date() } },
        },
      });
    }
  }

  if (EXECUTE && bulkOps.length > 0) {
    const res = await db.collection('products').bulkWrite(bulkOps, { ordered: false });
    summary.matched = res.matchedCount;
    summary.modified = res.modifiedCount;
  }

  logger.info({ dryRun: !EXECUTE, ...summary }, 'sanitize-existing-prices summary');
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ dryRun: !EXECUTE, ...summary }, null, 2));

  await closeDatabase();
}

main().catch((err) => {
  logger.error({ err: err.message, stack: err.stack }, 'sanitize-existing-prices failed');
  process.exit(1);
});
