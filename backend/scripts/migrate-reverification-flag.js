#!/usr/bin/env node
/**
 * One-shot migration: backfill needsReverification=true on any product price
 * row whose stored deliveryEstimate parses to > 45 days OR whose basePrice
 * is outside the [0.50, 50000] EUR bracket. Phase 1 guards only fire on new
 * hydrations; this catches rows persisted before Phase 1 shipped.
 *
 * Usage:
 *   node backend/scripts/migrate-reverification-flag.js --dry-run
 *   node backend/scripts/migrate-reverification-flag.js --apply
 *
 * Reports counts before / after / changed.
 */

import { connectDatabase, disconnectDatabase, getDatabase } from '../src/db/connection.js';
import {
  parseDeliveryDays,
  isPricePlausible,
} from '../src/services/productHydrator.js';
import { logger } from '../src/utils/logger.js';

const BATCH_SIZE = 500;

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const apply = args.has('--apply');

if (!dryRun && !apply) {
  console.error('Usage: migrate-reverification-flag.js (--dry-run | --apply)');
  process.exit(2);
}
if (dryRun && apply) {
  console.error('Choose one: --dry-run or --apply, not both');
  process.exit(2);
}

/**
 * Evaluate a single price row. Returns the verification reason if it should
 * be flagged, or null if it is already sane.
 */
export function evaluatePriceRow(price) {
  if (!price) return null;
  if (price.needsReverification === true) return null; // already flagged

  if (
    typeof price.basePrice === 'number' &&
    price.basePrice !== null &&
    !isPricePlausible(price.basePrice)
  ) {
    return 'implausible_base_price';
  }

  const days = parseDeliveryDays(price.deliveryEstimate);
  if (days != null && days > 45) {
    return 'implausible_delivery_time';
  }

  return null;
}

async function run() {
  console.log(`[migrate] mode=${dryRun ? 'dry-run' : 'apply'}`);
  await connectDatabase();
  const db = getDatabase();

  const cursor = db
    .collection('products')
    .find({})
    .project({ asin: 1, prices: 1 })
    .batchSize(BATCH_SIZE);

  let scannedProducts = 0;
  let scannedRows = 0;
  let wouldFlag = 0;
  let applied = 0;
  const byReason = { implausible_base_price: 0, implausible_delivery_time: 0 };
  const byMarketplace = {};

  for await (const product of cursor) {
    scannedProducts += 1;
    for (const price of product.prices || []) {
      scannedRows += 1;
      const reason = evaluatePriceRow(price);
      if (!reason) continue;
      wouldFlag += 1;
      byReason[reason] += 1;
      const m = price.marketplace || 'UNKNOWN';
      byMarketplace[m] = (byMarketplace[m] || 0) + 1;

      if (apply) {
        try {
          const setFields = {
            'prices.$[elem].needsReverification': true,
          };
          if (reason === 'implausible_base_price') {
            setFields['prices.$[elem].basePriceVerificationStatus'] = 'implausible';
            setFields['prices.$[elem].basePrice'] = null;
            setFields['prices.$[elem].totalPrice'] = null;
          } else {
            setFields['prices.$[elem].deliveryVerificationStatus'] = 'implausible_delivery_time';
            setFields['prices.$[elem].shippingPrice'] = null;
            setFields['prices.$[elem].totalPrice'] = null;
            setFields['prices.$[elem].shippingPriceSource'] = 'failed_sanity';
          }

          await db.collection('products').updateOne(
            { asin: product.asin },
            { $set: setFields },
            { arrayFilters: [{ 'elem.marketplace': price.marketplace }] }
          );
          applied += 1;
        } catch (err) {
          logger.error(
            { err: err.message, asin: product.asin, marketplace: price.marketplace, action: 'migrate_reverification' },
            'Migration update failed for row'
          );
        }
      }
    }
  }

  console.log('[migrate] scan complete');
  console.log(`  scannedProducts:    ${scannedProducts}`);
  console.log(`  scannedRows:        ${scannedRows}`);
  console.log(`  wouldFlag:          ${wouldFlag}`);
  console.log(`  applied:            ${applied}`);
  console.log(`  byReason:           ${JSON.stringify(byReason)}`);
  console.log(`  byMarketplace:      ${JSON.stringify(byMarketplace)}`);

  await disconnectDatabase();
}

run().catch((err) => {
  console.error('[migrate] FATAL', err);
  disconnectDatabase().finally(() => process.exit(1));
});
