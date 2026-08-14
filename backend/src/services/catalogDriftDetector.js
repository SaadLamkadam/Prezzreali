/**
 * Catalog drift detector — identifies ASINs that are consistently unavailable
 * across all tracked marketplaces and suspends them from the refresh queue.
 *
 * Suspension is soft: catalogStatus: 'SUSPENDED' is set on the product doc.
 * Products are never deleted. Re-activation happens automatically in
 * refreshWorker.js when a hydration returns `available` for any marketplace.
 *
 * Run daily via cron (see cron/index.js). Returns { scanned, suspended, alreadySuspended }.
 */

import { logger } from '../utils/logger.js';

const BAD_STATUSES = ['hard_unavailable', 'not_sold_here'];
const MIN_BAD_ROWS = 3;
const FRESHNESS_WINDOW_MS = 7 * 24 * 60 * 60_000; // 7 days

/**
 * Sweep the products collection for ASINs where ALL marketplace price rows are
 * consistently unavailable and recently confirmed as such.
 *
 * Logic:
 * 1. Find products where every price row has availabilityStatus in BAD_STATUSES
 *    AND lastChecked within the last 7 days (freshly-confirmed bad data only).
 * 2. Require at least MIN_BAD_ROWS (3) marketplace rows that qualify.
 * 3. Mark qualifying products catalogStatus: 'SUSPENDED'.
 *
 * @param {import('mongodb').Db} db
 * @returns {Promise<{ scanned: number, suspended: number, alreadySuspended: number }>}
 */
export async function runCatalogDriftSweep(db) {
  if (!db) throw new Error('runCatalogDriftSweep: db is required');

  const now = new Date();
  const freshnessCutoff = new Date(now.getTime() - FRESHNESS_WINDOW_MS);

  // Fetch all products that have at least one price row — we'll evaluate each
  // in JS to keep the aggregation simple and the logic testable.
  const candidates = await db
    .collection('products')
    .find(
      {
        catalogStatus: { $ne: 'SUSPENDED' },
        'prices.0': { $exists: true },
      },
      {
        projection: { asin: 1, prices: 1, catalogStatus: 1 },
      }
    )
    .toArray();

  let suspended = 0;
  let alreadySuspended = 0;

  for (const product of candidates) {
    const prices = product.prices || [];

    // Count rows with a recent confirmation of a bad status.
    const freshBadRows = prices.filter((row) => {
      if (!BAD_STATUSES.includes(row.availabilityStatus)) return false;
      if (!row.lastChecked) return false;
      return new Date(row.lastChecked) >= freshnessCutoff;
    });

    // All rows must be bad AND we need at least MIN_BAD_ROWS freshly-confirmed.
    const allRowsBad = prices.every((row) => BAD_STATUSES.includes(row.availabilityStatus));
    if (!allRowsBad) continue;
    if (freshBadRows.length < MIN_BAD_ROWS) continue;

    await db.collection('products').updateOne(
      { _id: product._id },
      {
        $set: {
          catalogStatus: 'SUSPENDED',
          suspendedAt: now,
          suspendedReason: 'consecutive_unavailable',
        },
      }
    );

    logger.info(
      { asin: product.asin, freshBadRows: freshBadRows.length },
      'CatalogDrift: product suspended — all marketplaces consistently unavailable'
    );
    suspended += 1;
  }

  // Count products that were already suspended before this sweep.
  alreadySuspended = await db
    .collection('products')
    .countDocuments({ catalogStatus: 'SUSPENDED' }) - suspended;

  if (alreadySuspended < 0) alreadySuspended = 0;

  logger.info(
    { scanned: candidates.length, suspended, alreadySuspended },
    'CatalogDrift: sweep complete'
  );

  return { scanned: candidates.length, suspended, alreadySuspended };
}
