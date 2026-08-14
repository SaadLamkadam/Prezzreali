/**
 * One-shot data hygiene after the 2026-06-10 outage.
 *
 *   1. OUTLIERS (genuine corruption): a price row whose basePrice is < 0.2x or
 *      > 5x the median of the SAME ASIN's other marketplace prices is almost
 *      certainly a wrong-element parse (e.g. a 43" TV at €14.70 next to €127
 *      siblings). Null its basePrice/totalPrice (one bulkWrite) and enqueue a
 *      re-hydrate job so the live guards re-derive it.
 *
 *   2. STALE: priced rows older than STALE_DAYS predate the worker outage.
 *      KEEP the price visible (UI shows the "may be outdated" badge) and just
 *      flag prices.$[].needsHydration:true via a single updateMany. We do NOT
 *      mass-enqueue these — the existing refresh queue backlog + stale sweep
 *      already cover them; piling on thousands of serial upserts only stalls
 *      against the loaded cluster.
 *
 * Dry-run by default. Pass --apply to write.
 *
 * IMPORTANT — target the right database. Production reads from the db named
 * `malta_price_compare_staging` (Railway sets MONGODB_DB to it). The app's
 * default when MONGODB_DB is unset is `malta_price_compare`, an OLD/unused db.
 * Always pass MONGODB_DB explicitly so this never hits the wrong db:
 *   Dry:   MONGODB_DB=malta_price_compare_staging MONGODB_URI=<prod> node src/scripts/reset-stale-and-outliers.js
 *   Apply: MONGODB_DB=malta_price_compare_staging MONGODB_URI=<prod> node src/scripts/reset-stale-and-outliers.js --apply
 *
 * Idempotent: safe to re-run.
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';

const APPLY = process.argv.includes('--apply');
// Matches isCrossMarketplaceConsistent's tightened band (0.4x–2.5x of median).
const OUTLIER_LOW = 0.4;
const OUTLIER_HIGH = 2.5;
const STALE_DAYS = 21;

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function main() {
  await connectDatabase();
  const db = getDatabase();
  const products = db.collection('products');
  const staleCutoff = new Date(Date.now() - STALE_DAYS * 24 * 3600 * 1000);

  // ---- Pass 1: collect intra-ASIN outliers (scan only, no writes) ----
  const targets = []; // { asin, marketplace }
  const cursor = products.find(
    { 'prices.1': { $exists: true } },
    { projection: { asin: 1, 'prices.marketplace': 1, 'prices.basePrice': 1 } }
  );
  for await (const p of cursor) {
    const vals = (p.prices || [])
      .map((r) => r.basePrice)
      .filter((v) => typeof v === 'number' && v > 0);
    if (vals.length < 2) continue;
    const med = median(vals);
    if (!(med > 0)) continue;
    for (const r of p.prices || []) {
      if (typeof r.basePrice !== 'number' || !(r.basePrice > 0)) continue;
      const ratio = r.basePrice / med;
      if (ratio < OUTLIER_LOW || ratio > OUTLIER_HIGH) {
        targets.push({ asin: p.asin, marketplace: r.marketplace });
      }
    }
  }

  let outlierWritten = 0;
  let enqueued = 0;
  if (APPLY && targets.length) {
    const ops = targets.map((t) => ({
      updateOne: {
        filter: { asin: t.asin, 'prices.marketplace': t.marketplace },
        update: {
          $set: {
            'prices.$.basePrice': null,
            'prices.$.totalPrice': null,
            'prices.$.basePriceVerificationStatus': 'outlier_reset',
            'prices.$.needsHydration': true,
            updatedAt: new Date(),
          },
        },
      },
    }));
    const res = await products.bulkWrite(ops, { ordered: false });
    outlierWritten = res.modifiedCount;
    for (const t of targets) {
      try {
        await enqueue({ type: 'hydrate', asin: t.asin, marketplace: t.marketplace, priority: PRIORITY.NORMAL, mode: 'auto', reason: 'outlier_reset' });
        enqueued += 1;
      } catch { /* queue contention — non-fatal, sweep will pick it up */ }
    }
  }

  // ---- Pass 2: flag stale priced rows for re-hydration (single updateMany) ----
  let staleMatched = 0;
  if (APPLY) {
    const res = await products.updateMany(
      { prices: { $elemMatch: { basePrice: { $gt: 0 }, lastChecked: { $lt: staleCutoff } } } },
      { $set: { 'prices.$[e].needsHydration': true } },
      { arrayFilters: [{ 'e.basePrice': { $gt: 0 }, 'e.lastChecked': { $lt: staleCutoff } }] }
    );
    staleMatched = res.modifiedCount;
  }

  console.log(JSON.stringify({
    mode: APPLY ? 'APPLY' : 'DRY-RUN',
    staleDays: STALE_DAYS,
    outlierTargets: targets.length,
    outlierRowsNulled: outlierWritten,
    outlierJobsEnqueued: enqueued,
    staleProductsFlagged: staleMatched,
  }, null, 2));

  await disconnectDatabase();
}

main().catch((err) => {
  console.error('reset failed:', err);
  process.exit(1);
});
