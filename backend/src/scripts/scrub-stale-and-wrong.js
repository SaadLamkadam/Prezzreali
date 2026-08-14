/**
 * One-shot scrub for stale-and-wrong price rows.
 *
 * Two targets:
 *   A. Pre-4-signal-fix "confirmed" rows: shippingPriceSource was set to
 *      `confirmed` under the old hasMaltaCookie always-true bug. Could be
 *      domestic prices mis-labeled. Null the shipping fields and re-queue.
 *   B. TR4 violations: affiliateUrl populated but totalPrice null. Visible
 *      to users as a working "Open on Amazon" CTA without a confirmed total,
 *      which surprises them with unverified prices at checkout. Null only
 *      the affiliate URL; keep basePrice (often correct).
 *
 * Safety contract:
 *   - Requires --force on every run.
 *   - Atlas (mongodb+srv) URIs require --i-mean-it on top of --force.
 *   - --dry-run prints planned changes without writing.
 *   - Uses bulkWrite batches of 500 to keep round-trips bounded.
 *   - Re-queue is via the refresh queue's `enqueue()` so the existing
 *     priority + per-marketplace cap rules apply.
 *
 * Usage:
 *   Dry run:
 *     MONGODB_URI=... MONGODB_DB=... node src/scripts/scrub-stale-and-wrong.js --force --dry-run --i-mean-it
 *   Live:
 *     MONGODB_URI=... MONGODB_DB=... node src/scripts/scrub-stale-and-wrong.js --force --i-mean-it
 */

import { connectDatabase, getDatabase, disconnectDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';

const FORCE = process.argv.includes('--force');
const DRY_RUN = process.argv.includes('--dry-run');
const I_MEAN_IT = process.argv.includes('--i-mean-it');
const CUTOFF_ISO = (process.argv.find((a) => a.startsWith('--cutoff='))?.split('=')[1])
  || '2026-05-14T11:00:00Z';

function fail(msg) {
  console.error(`[scrub] ${msg}`);
  process.exit(1);
}

function isAtlasUri(uri) {
  if (typeof uri !== 'string') return false;
  return uri.startsWith('mongodb+srv://') || /\batlas\b/i.test(uri);
}

async function main() {
  if (!FORCE) fail('Refusing without --force.');
  const uri = process.env.MONGODB_URI;
  if (!uri) fail('MONGODB_URI not set.');
  if (isAtlasUri(uri) && !I_MEAN_IT) fail('Atlas URI requires --i-mean-it.');

  await connectDatabase();
  const db = getDatabase();
  const products = db.collection('products');
  const cutoff = new Date(CUTOFF_ISO);

  console.log(`[scrub] target db: ${process.env.MONGODB_DB || '(default in URI)'}`);
  console.log(`[scrub] cutoff for pre-fix rows: ${cutoff.toISOString()}`);
  console.log(`[scrub] dry-run: ${DRY_RUN}`);

  // ------------------------------------------------------------------------
  // PASS A — pre-fix confirmed rows.
  // ------------------------------------------------------------------------
  const preFixCursor = products.aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.totalPrice': { $ne: null },
        'prices.shippingPriceSource': 'confirmed',
        'prices.lastChecked': { $lt: cutoff },
      },
    },
    {
      $project: {
        _id: 1,
        asin: 1,
        marketplace: '$prices.marketplace',
      },
    },
  ]);

  const preFixTargets = [];
  for await (const row of preFixCursor) {
    preFixTargets.push({ _id: row._id, asin: row.asin, marketplace: row.marketplace });
  }
  console.log(`[scrub] PASS A: ${preFixTargets.length} pre-fix confirmed rows queued for scrub`);

  let aWrites = 0;
  let bWrites = 0;

  if (!DRY_RUN) {
    let ops = [];
    for (const t of preFixTargets) {
      ops.push({
        updateOne: {
          filter: { _id: t._id, 'prices.marketplace': t.marketplace },
          update: {
            $set: {
              'prices.$.shippingPrice': null,
              'prices.$.totalPrice': null,
              'prices.$.shippingPriceSource': null,
              'prices.$.affiliateUrl': null,
              'prices.$.needsHydration': true,
              'prices.$.lastChecked': new Date(0),
              updatedAt: new Date(),
            },
          },
        },
      });
      if (ops.length >= 500) {
        const res = await products.bulkWrite(ops, { ordered: false });
        aWrites += res.modifiedCount || 0;
        ops = [];
      }
    }
    if (ops.length > 0) {
      const res = await products.bulkWrite(ops, { ordered: false });
      aWrites += res.modifiedCount || 0;
    }
    console.log(`[scrub] PASS A: wrote ${aWrites} rows`);

    // Enqueue HIGH-priority re-hydrate for each scrubbed (asin, marketplace).
    let enqueued = 0;
    for (const t of preFixTargets) {
      await enqueue({
        type: 'hydrate',
        asin: t.asin,
        marketplace: t.marketplace,
        priority: PRIORITY.HIGH,
        reason: 'scrub_pre_4signal_fix',
      });
      enqueued += 1;
    }
    console.log(`[scrub] PASS A: enqueued ${enqueued} HIGH-priority re-hydrate jobs`);
  }

  // ------------------------------------------------------------------------
  // PASS B — TR4 violations: affiliateUrl without totalPrice.
  // ------------------------------------------------------------------------
  let tr4Result = { modifiedCount: 0 };
  if (!DRY_RUN) {
    tr4Result = await products.updateMany(
      {
        prices: {
          $elemMatch: {
            affiliateUrl: { $ne: null, $exists: true },
            totalPrice: null,
          },
        },
      },
      {
        $set: {
          'prices.$[bad].affiliateUrl': null,
          updatedAt: new Date(),
        },
      },
      {
        arrayFilters: [{ 'bad.affiliateUrl': { $ne: null }, 'bad.totalPrice': null }],
      },
    );
  }

  if (DRY_RUN) {
    // DRY_RUN above didn't actually write; redo as a count to report.
    const tr4Count = await products
      .aggregate([
        { $unwind: '$prices' },
        {
          $match: {
            'prices.affiliateUrl': { $ne: null, $exists: true },
            'prices.totalPrice': null,
          },
        },
        { $count: 'n' },
      ])
      .toArray();
    console.log(`[scrub] PASS B (dry-run): ${tr4Count[0]?.n || 0} TR4 rows would be nulled`);
  } else {
    bWrites = tr4Result.modifiedCount || 0;
    console.log(`[scrub] PASS B: ${bWrites} TR4 violations cleaned (products updated)`);
  }

  // ------------------------------------------------------------------------
  // Post-scrub re-scan.
  // ------------------------------------------------------------------------
  console.log('\n[scrub] === POST-SCRUB AUDIT ===');
  const preFixLeft = await products
    .aggregate([
      { $unwind: '$prices' },
      {
        $match: {
          'prices.totalPrice': { $ne: null },
          'prices.shippingPriceSource': 'confirmed',
          'prices.lastChecked': { $lt: cutoff },
        },
      },
      { $count: 'n' },
    ])
    .toArray();
  console.log(`  pre-fix confirmed rows remaining: ${preFixLeft[0]?.n || 0}`);

  const tr4Left = await products
    .aggregate([
      { $unwind: '$prices' },
      {
        $match: {
          'prices.affiliateUrl': { $ne: null, $exists: true },
          'prices.totalPrice': null,
        },
      },
      { $count: 'n' },
    ])
    .toArray();
  console.log(`  TR4 violations remaining: ${tr4Left[0]?.n || 0}`);

  await disconnectDatabase();
  console.log('\n[scrub] done.');
}

main().catch(async (err) => {
  console.error('[scrub] failed:', err?.message || err);
  try { await disconnectDatabase(); } catch { /* ignore */ }
  process.exit(1);
});
