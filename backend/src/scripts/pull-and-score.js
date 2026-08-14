/**
 * pull-and-score — manual hydration drain + catalog quality score
 *
 * Steps:
 *   1. PULL   — enqueue all stale price rows (>4h old) at HIGH priority
 *   2. DRAIN  — process the queue until empty (or timeout)
 *   3. SCORE  — report catalog data quality as a percentage
 *
 * Usage:
 *   node src/scripts/pull-and-score.js
 *   DRAIN_TIMEOUT_MS=120000 node src/scripts/pull-and-score.js
 *
 * Env overrides:
 *   PULL_ONLY=true     — skip drain and score (just enqueue stale rows)
 *   SCORE_ONLY=true    — skip pull and drain (just print the score)
 *   STALE_HOURS=4      — staleness threshold for pull step (default 4)
 *   DRAIN_TIMEOUT_MS   — max ms to drain before stopping (default 90000)
 *   DRAIN_BATCH=8      — jobs per drain batch (default 8)
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY, getQueueStats } from '../services/refreshQueue.js';
import { drain } from '../workers/refreshWorker.js';
import { logger } from '../utils/logger.js';

const STALE_HOURS = Number(process.env.STALE_HOURS || 4);
const DRAIN_TIMEOUT_MS = Number(process.env.DRAIN_TIMEOUT_MS || 90_000);
const DRAIN_BATCH = Number(process.env.DRAIN_BATCH || 8);
const PULL_ONLY = process.env.PULL_ONLY === 'true';
const SCORE_ONLY = process.env.SCORE_ONLY === 'true';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

// ─── 1. PULL ─────────────────────────────────────────────────────────────────

async function pull(db) {
  const cutoff = new Date(Date.now() - STALE_HOURS * 3_600_000);

  // A: stale rows — have prices but not checked recently
  const stale = await db.collection('products').aggregate([
    {
      $match: {
        prices: {
          $elemMatch: {
            marketplace: { $in: MARKETPLACES },
            basePrice: { $ne: null, $gt: 0 },
            needsHydration: false,
            lastChecked: { $lt: cutoff },
          },
        },
      },
    },
    { $project: { asin: 1, prices: 1 } },
  ]).toArray();

  // B: bare shells — products with empty prices[] that were never hydrated
  const bare = await db.collection('products').find(
    { prices: { $size: 0 } },
    { projection: { asin: 1, discoveredIn: 1 } }
  ).toArray();

  let enqueued = 0;
  const seen = new Set();

  // Enqueue stale rows at HIGH priority
  for (const product of stale) {
    for (const row of (product.prices || [])) {
      if (!MARKETPLACES.includes(row.marketplace)) continue;
      if (row.needsHydration) continue;
      if (!row.lastChecked || new Date(row.lastChecked) >= cutoff) continue;
      const key = `${product.asin}:${row.marketplace}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await enqueue({
        type: 'hydrate',
        asin: product.asin,
        marketplace: row.marketplace,
        priority: PRIORITY.HIGH,
        reason: 'manual_pull',
      }).catch((e) => logger.warn({ asin: product.asin, marketplace: row.marketplace, err: e?.message }, 'pull-and-score enqueue failed'));
      enqueued++;
    }
  }

  // Enqueue bare shells at NORMAL priority — they need initial hydration
  // Use discoveredIn marketplaces if known, otherwise try all four
  for (const product of bare) {
    const mps = Array.isArray(product.discoveredIn) && product.discoveredIn.length > 0
      ? product.discoveredIn.filter((m) => MARKETPLACES.includes(m))
      : MARKETPLACES;
    for (const mp of mps) {
      const key = `${product.asin}:${mp}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await enqueue({
        type: 'hydrate',
        asin: product.asin,
        marketplace: mp,
        priority: PRIORITY.NORMAL,
        reason: 'initial_hydration',
      }).catch((e) => logger.warn({ asin: product.asin, marketplace: mp, err: e?.message }, 'pull-and-score bare shell enqueue failed'));
      enqueued++;
    }
  }

  return { staleCandidates: stale.length, bareShells: bare.length, enqueued };
}

// ─── 2. DRAIN ────────────────────────────────────────────────────────────────

async function drainQueue() {
  const deadline = Date.now() + DRAIN_TIMEOUT_MS;
  let totalProcessed = 0;
  let iterations = 0;

  while (Date.now() < deadline) {
    const processed = await drain(DRAIN_BATCH);
    totalProcessed += processed;
    iterations++;

    if (processed === 0) {
      const { pending } = await getQueueStats();
      if (pending === 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  const { pending, stuck } = await getQueueStats();
  return { totalProcessed, iterations, remainingPending: pending, stuck };
}

// ─── 3. SCORE ────────────────────────────────────────────────────────────────

async function score(db) {
  const now = new Date();
  const freshCutoff = new Date(now - 4 * 3_600_000);
  const staleCutoff = new Date(now - 24 * 3_600_000);

  const [totalProducts, totalRows, freshRows, staleRows, noPrice, needsHydration, historical] = await Promise.all([
    db.collection('products').countDocuments({}),
    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: { 'prices.marketplace': { $in: MARKETPLACES } } },
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),

    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: {
        'prices.marketplace': { $in: MARKETPLACES },
        'prices.basePrice': { $ne: null, $gt: 0 },
        'prices.lastChecked': { $gte: freshCutoff },
        'prices.needsHydration': false,
      }},
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),

    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: {
        'prices.marketplace': { $in: MARKETPLACES },
        'prices.basePrice': { $ne: null, $gt: 0 },
        'prices.lastChecked': { $lt: staleCutoff },
        'prices.needsHydration': false,
      }},
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),

    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: {
        'prices.marketplace': { $in: MARKETPLACES },
        $or: [
          { 'prices.basePrice': null },
          { 'prices.basePrice': { $exists: false } },
        ],
        'prices.needsHydration': false,
      }},
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),

    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: {
        'prices.marketplace': { $in: MARKETPLACES },
        'prices.needsHydration': true,
      }},
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),

    db.collection('products').aggregate([
      { $unwind: '$prices' },
      { $match: {
        'prices.marketplace': { $in: MARKETPLACES },
        'prices.basePriceSource': 'pa-api',
      }},
      { $count: 'n' },
    ]).toArray().then((r) => r[0]?.n ?? 0),
  ]);

  const tracked = totalRows > 0 ? totalRows : 1;
  const freshPct = (freshRows / tracked * 100).toFixed(1);
  const stalePct = (staleRows / tracked * 100).toFixed(1);
  const noPricePct = (noPrice / tracked * 100).toFixed(1);
  const pendingPct = (needsHydration / tracked * 100).toFixed(1);
  const paApiPct = (historical / tracked * 100).toFixed(1);

  // Overall quality score: fresh rows with real prices as % of all tracked rows
  const qualityScore = (freshRows / tracked * 100).toFixed(1);

  return {
    totalProducts,
    totalRows: tracked,
    freshRows, freshPct,
    staleRows, stalePct,
    noPrice, noPricePct,
    needsHydration, pendingPct,
    paApiFallback: historical, paApiPct,
    qualityScore,
  };
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

async function main() {
  await connectDatabase();
  const db = getDatabase();

  const sep = '─'.repeat(54);

  if (!SCORE_ONLY) {
    // STEP 1: PULL
    process.stdout.write(`\n${sep}\n PULL  — enqueuing stale rows (>${STALE_HOURS}h old)\n${sep}\n`);
    const pullResult = await pull(db);
    process.stdout.write(`  Stale rows found:      ${pullResult.staleCandidates}\n`);
    process.stdout.write(`  Bare shells found:     ${pullResult.bareShells}\n`);
    process.stdout.write(`  Jobs enqueued:         ${pullResult.enqueued}\n`);

    if (!PULL_ONLY && pullResult.enqueued > 0) {
      // STEP 2: DRAIN
      process.stdout.write(`\n${sep}\n DRAIN — processing queue (timeout ${DRAIN_TIMEOUT_MS / 1000}s)\n${sep}\n`);
      const drainResult = await drainQueue();
      process.stdout.write(`  Jobs processed:        ${drainResult.totalProcessed}\n`);
      process.stdout.write(`  Remaining in queue:    ${drainResult.remainingPending}\n`);
      if (drainResult.stuck > 0) {
        process.stdout.write(`  Stuck jobs:            ${drainResult.stuck}  ← run repair-stuck-hydration.js\n`);
      }
    } else if (!PULL_ONLY && pullResult.enqueued === 0) {
      process.stdout.write(`  Nothing to enqueue — queue drain skipped.\n`);
    }
  }

  // STEP 3: SCORE
  process.stdout.write(`\n${sep}\n SCORE — catalog data quality\n${sep}\n`);
  const s = await score(db);

  process.stdout.write(`  Products in catalog:   ${s.totalProducts}\n`);
  process.stdout.write(`  Marketplace rows:      ${s.totalRows}\n`);
  process.stdout.write(`\n`);
  process.stdout.write(`  Fresh (<4h):           ${s.freshRows.toString().padStart(6)}   ${s.freshPct.padStart(6)}%\n`);
  process.stdout.write(`  Stale (>24h):          ${s.staleRows.toString().padStart(6)}   ${s.stalePct.padStart(6)}%\n`);
  process.stdout.write(`  No price:              ${s.noPrice.toString().padStart(6)}   ${s.noPricePct.padStart(6)}%\n`);
  process.stdout.write(`  Pending hydration:     ${s.needsHydration.toString().padStart(6)}   ${s.pendingPct.padStart(6)}%\n`);
  process.stdout.write(`  PA API fallback rows:  ${s.paApiFallback.toString().padStart(6)}   ${s.paApiPct.padStart(6)}%\n`);
  process.stdout.write(`\n`);
  process.stdout.write(`  ┌──────────────────────────────────┐\n`);
  process.stdout.write(`  │  QUALITY SCORE:  ${s.qualityScore.padStart(6)}%          │\n`);
  process.stdout.write(`  │  (fresh rows with price / total) │\n`);
  process.stdout.write(`  └──────────────────────────────────┘\n\n`);

  if (Number(s.qualityScore) < 50) {
    process.stderr.write(`WARN: quality score ${s.qualityScore}% is below 50% — catalog is stale\n`);
  }

  await disconnectDatabase();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
