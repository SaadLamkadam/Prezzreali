/**
 * Shipping coverage diagnostic.
 *
 * Answers the four Q5 questions from the shipping audit:
 *   1. Per marketplace: shippingPrice null vs non-null counts
 *   2. Per marketplace: shippingPrice === 0 (free shipping)
 *   3. shippingPriceSource distribution per marketplace
 *   4. Products where ALL price rows have shippingPrice null (fully dark)
 *
 * Run with:  node --import=./src/utils/register.js src/scripts/check-shipping-coverage.js
 * Or via:   npm run check:shipping
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';

const isTty = process.stdout.isTTY === true;
const CYAN  = isTty ? '\x1b[36m' : '';
const GREEN = isTty ? '\x1b[32m' : '';
const YELLOW = isTty ? '\x1b[33m' : '';
const RED   = isTty ? '\x1b[31m' : '';
const DIM   = isTty ? '\x1b[2m' : '';
const BOLD  = isTty ? '\x1b[1m' : '';
const RESET = isTty ? '\x1b[0m' : '';

function pad(s, n) {
  s = String(s ?? '');
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

async function run() {
  await connectDatabase();
  const db = getDatabase();
  const col = db.collection('products');

  console.log(`\n${BOLD}== Shipping Coverage Diagnostic ==${RESET}\n`);

  // ── 1. Per marketplace: null vs set ──────────────────────────────────────
  console.log(`${CYAN}1. shippingPrice null vs non-null per marketplace${RESET}`);

  const nullVsSet = await col.aggregate([
    { $unwind: '$prices' },
    {
      $group: {
        _id: {
          marketplace: '$prices.marketplace',
          hasShipping: {
            $cond: [{ $eq: ['$prices.shippingPrice', null] }, 'null', 'set'],
          },
        },
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.marketplace': 1, '_id.hasShipping': 1 } },
  ]).toArray();

  const byMarket = {};
  for (const row of nullVsSet) {
    const mp = row._id.marketplace || 'UNKNOWN';
    if (!byMarket[mp]) byMarket[mp] = { null: 0, set: 0 };
    byMarket[mp][row._id.hasShipping] = row.count;
  }

  console.log(`  ${DIM}${pad('Marketplace', 14)} ${pad('set', 8)} ${pad('null', 8)} ${pad('total', 8)} fill%${RESET}`);
  for (const [mp, counts] of Object.entries(byMarket).sort()) {
    const total = (counts.set || 0) + (counts.null || 0);
    const pct = total > 0 ? Math.round((counts.set / total) * 100) : 0;
    const color = pct === 0 ? RED : pct < 50 ? YELLOW : GREEN;
    console.log(`  ${pad(mp, 14)} ${pad(counts.set || 0, 8)} ${pad(counts.null || 0, 8)} ${pad(total, 8)} ${color}${pct}%${RESET}`);
  }

  // ── 2. Free shipping (shippingPrice === 0) ───────────────────────────────
  console.log(`\n${CYAN}2. Free shipping rows (shippingPrice === 0) per marketplace${RESET}`);

  const freeRows = await col.aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.shippingPrice': 0 } },
    {
      $group: {
        _id: { marketplace: '$prices.marketplace', source: { $ifNull: ['$prices.shippingPriceSource', 'null'] } },
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.marketplace': 1, count: -1 } },
  ]).toArray();

  if (freeRows.length === 0) {
    console.log(`  ${RED}No rows with shippingPrice === 0 found.${RESET}`);
    console.log(`  ${DIM}This is the root cause of the missing free-shipping badge.${RESET}`);
  } else {
    console.log(`  ${DIM}${pad('Marketplace', 14)} ${pad('source', 22)} count${RESET}`);
    for (const row of freeRows) {
      const sourceColor = row._id.source === 'confirmed' ? GREEN : YELLOW;
      console.log(`  ${pad(row._id.marketplace || 'UNKNOWN', 14)} ${sourceColor}${pad(row._id.source, 22)}${RESET} ${row.count}`);
    }
  }

  // ── 3. shippingPriceSource distribution ─────────────────────────────────
  console.log(`\n${CYAN}3. shippingPriceSource distribution per marketplace${RESET}`);

  const sourceDist = await col.aggregate([
    { $unwind: '$prices' },
    {
      $group: {
        _id: {
          marketplace: '$prices.marketplace',
          source: { $ifNull: ['$prices.shippingPriceSource', 'null'] },
        },
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.marketplace': 1, count: -1 } },
  ]).toArray();

  let lastMp = null;
  for (const row of sourceDist) {
    const mp = row._id.marketplace || 'UNKNOWN';
    if (mp !== lastMp) {
      console.log(`  ${DIM}${mp}${RESET}`);
      lastMp = mp;
    }
    const src = row._id.source;
    const color = src === 'confirmed' ? GREEN : src === 'null' ? RED : YELLOW;
    console.log(`    ${color}${pad(src, 26)}${RESET} ${row.count}`);
  }

  // ── 4. Products fully dark (no marketplace has any shipping) ─────────────
  console.log(`\n${CYAN}4. Products fully dark (all price rows have shippingPrice null)${RESET}`);

  const [fullyDark] = await col.aggregate([
    {
      $match: {
        prices: { $not: { $elemMatch: { shippingPrice: { $ne: null } } } },
      },
    },
    { $count: 'fullyDark' },
  ]).toArray();

  const [total] = await col.aggregate([{ $count: 'total' }]).toArray();
  const darkCount = fullyDark?.fullyDark ?? 0;
  const totalCount = total?.total ?? 0;
  const darkPct = totalCount > 0 ? Math.round((darkCount / totalCount) * 100) : 0;
  const darkColor = darkPct > 80 ? RED : darkPct > 40 ? YELLOW : GREEN;

  console.log(`  Fully dark products: ${darkColor}${darkCount} / ${totalCount} (${darkPct}%)${RESET}`);

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log(`\n${BOLD}== Diagnosis ==${RESET}`);

  const confirmedFree = freeRows.filter((r) => r._id.source === 'confirmed').reduce((s, r) => s + r.count, 0);
  const anyFree = freeRows.reduce((s, r) => s + r.count, 0);
  const confirmedSources = sourceDist.filter((r) => r._id.source === 'confirmed').reduce((s, r) => s + r.count, 0);

  if (darkPct > 80) {
    console.log(`  ${RED}CRITICAL: ${darkPct}% of products have no shipping data at all.${RESET}`);
    console.log(`  ${DIM}Likely cause: hydration worker is not running, circuit breaker is open, or${RESET}`);
    console.log(`  ${DIM}the Malta address-change POST is routinely failing (check backend logs for${RESET}`);
    console.log(`  ${DIM}"Malta session context not confirmed" warnings).${RESET}`);
  } else if (confirmedFree === 0 && anyFree === 0) {
    console.log(`  ${RED}No free-shipping rows exist.${RESET} Free-shipping badge cannot appear.`);
    console.log(`  ${DIM}Either no products in the catalog actually offer free Malta shipping,${RESET}`);
    console.log(`  ${DIM}or confirmed €0 values are being downgraded. Check worker logs.${RESET}`);
  } else if (anyFree > 0 && confirmedFree === 0) {
    console.log(`  ${YELLOW}${anyFree} free-shipping rows exist but NONE have source='confirmed'.${RESET}`);
    console.log(`  ${DIM}The UI filter requires confirmed. Fix: check Malta session context success rate.${RESET}`);
  } else {
    console.log(`  ${GREEN}${confirmedFree} confirmed free-shipping rows found.${RESET}`);
    console.log(`  ${DIM}If the badge is still not showing, check needsHydration flags and filter logic.${RESET}`);
  }

  if (confirmedSources === 0) {
    console.log(`  ${RED}No confirmed shipping sources in DB. The Malta address-change POST is likely failing.${RESET}`);
    console.log(`  ${DIM}Set DUMP_HYDRATION_FAILURES=1 and re-run one hydration to capture HTML.${RESET}`);
  }

  console.log('');
  await disconnectDatabase();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
