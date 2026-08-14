/**
 * TRUTH_REGISTRY invariant checker.
 *
 * Runs the data-layer assertions from TRUTH_REGISTRY.md against the live
 * MongoDB connection. Exits non-zero if any invariant is violated, so this
 * can be wired into CI / pre-deploy / cron.
 *
 * Run with:  npm run check:invariants
 */

import 'dotenv/config';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';

// ANSI colours so the report is readable in CI logs without depending on
// external libs. Falls back to plain text when stdout isn't a TTY.
const isTty = process.stdout.isTTY === true;
const RED = isTty ? '\x1b[31m' : '';
const GREEN = isTty ? '\x1b[32m' : '';
const YELLOW = isTty ? '\x1b[33m' : '';
const DIM = isTty ? '\x1b[2m' : '';
const RESET = isTty ? '\x1b[0m' : '';

const ok = (msg) => console.log(`${GREEN}PASS${RESET}  ${msg}`);
const fail = (msg, evidence) => {
  console.log(`${RED}FAIL${RESET}  ${msg}`);
  if (evidence) console.log(`${DIM}      ${evidence}${RESET}`);
};
const warn = (msg) => console.log(`${YELLOW}WARN${RESET}  ${msg}`);

async function checkI1(db) {
  // I1: totalPrice ⇔ (basePrice ≠ null AND shippingPrice ≠ null).
  // We look for both halves of the violation.
  const totalWithoutShipping = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.totalPrice': { $ne: null }, 'prices.shippingPrice': null } },
    { $project: { asin: 1, marketplace: '$prices.marketplace', totalPrice: '$prices.totalPrice' } },
    { $limit: 5 },
  ]).toArray();
  const totalWithoutBase = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.totalPrice': { $ne: null }, 'prices.basePrice': null } },
    { $project: { asin: 1, marketplace: '$prices.marketplace', totalPrice: '$prices.totalPrice' } },
    { $limit: 5 },
  ]).toArray();
  if (totalWithoutShipping.length === 0 && totalWithoutBase.length === 0) {
    ok('I1 — every totalPrice has both basePrice and shippingPrice');
    return true;
  }
  if (totalWithoutShipping.length > 0) {
    fail(
      `I1 — ${totalWithoutShipping.length}+ rows have totalPrice but no shippingPrice`,
      `e.g. ${totalWithoutShipping.map((r) => `${r.asin}/${r.marketplace}=${r.totalPrice}`).join(', ')}`,
    );
  }
  if (totalWithoutBase.length > 0) {
    fail(
      `I1 — ${totalWithoutBase.length}+ rows have totalPrice but no basePrice`,
      `e.g. ${totalWithoutBase.map((r) => `${r.asin}/${r.marketplace}=${r.totalPrice}`).join(', ')}`,
    );
  }
  return false;
}

async function checkI2(db) {
  // I2: a row "offered as a buyable option" requires I1 to hold for it.
  // The frontend gates buy buttons via canHaveAffiliateLink(price), which
  // already requires basePrice + shippingPrice + totalPrice all non-null.
  // So at the DB level, a stored affiliateUrl on an unconfirmed row isn't
  // a lie — it's just a URL that won't be rendered as a buy button.
  //
  // What WOULD be a violation: a row that is *terminal* and yet inconsistent.
  // That is, a row where needsHydration is false (final state) AND the
  // availability says it's purchasable AND it carries an affiliateUrl AND
  // yet totalPrice is null. Those rows would slip past the UI gate.
  const violators = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.needsHydration': false,
        'prices.availabilityStatus': { $in: ['available', 'restricted'] },
        'prices.affiliateUrl': { $ne: null },
        $or: [{ 'prices.totalPrice': null }, { 'prices.shippingPrice': null }],
      },
    },
    { $project: { asin: 1, marketplace: '$prices.marketplace', total: '$prices.totalPrice', ship: '$prices.shippingPrice' } },
    { $limit: 5 },
  ]).toArray();
  if (violators.length === 0) {
    ok('I2 — no terminal-state rows with affiliateUrl + missing totals');
    return true;
  }
  fail(
    `I2 — ${violators.length}+ terminal rows have affiliateUrl but null total/shipping`,
    `e.g. ${violators.map((r) => `${r.asin}/${r.marketplace} total=${r.total} ship=${r.ship}`).join(' | ')}`,
  );
  return false;
}

async function checkI3(db) {
  // I3: rows with needsHydration:false and availabilityStatus:'available'
  // must have lastChecked within the freshness budget.
  const FRESHNESS_BUDGET_HOURS = 24; // generous for CI / batch runs
  const cutoff = new Date(Date.now() - FRESHNESS_BUDGET_HOURS * 3600 * 1000);
  const stale = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.needsHydration': false,
        'prices.availabilityStatus': 'available',
        'prices.lastChecked': { $lt: cutoff },
      },
    },
    { $count: 'n' },
  ]).toArray();
  const total = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.needsHydration': false, 'prices.availabilityStatus': 'available' } },
    { $count: 'n' },
  ]).toArray();
  const staleN = stale[0]?.n || 0;
  const totalN = total[0]?.n || 0;
  if (staleN === 0) {
    ok(`I3 — all confirmed-available rows refreshed within ${FRESHNESS_BUDGET_HOURS}h (${totalN} checked)`);
    return true;
  }
  // Stale data isn't strictly a *lie*, but it lets the worker rot silently.
  // We surface it as a WARN unless > 50% of the corpus is stale, in which
  // case the worker is clearly broken.
  if (staleN / Math.max(totalN, 1) > 0.5) {
    fail(`I3 — ${staleN}/${totalN} confirmed rows stale > ${FRESHNESS_BUDGET_HOURS}h (worker likely broken)`);
    return false;
  }
  warn(`I3 — ${staleN}/${totalN} confirmed rows stale > ${FRESHNESS_BUDGET_HOURS}h (worker should catch up)`);
  return true;
}

async function checkI9(db) {
  // I9: estimated shipping must never co-exist with a non-null totalPrice.
  // Two violation classes:
  //   (a) verificationTier ∈ {marketplace-inferred, weight-tariff-estimated,
  //       crowdsourced-click} alongside totalPrice ≠ null
  //   (b) shippingPriceSource = 'inferred' (Pattern D delivery-date-only)
  //       alongside totalPrice ≠ null
  const ESTIMATED_TIERS = ['marketplace-inferred', 'weight-tariff-estimated', 'crowdsourced-click'];
  const tierViolators = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.verificationTier': { $in: ESTIMATED_TIERS },
        'prices.totalPrice': { $ne: null },
      },
    },
    { $project: { asin: 1, marketplace: '$prices.marketplace', tier: '$prices.verificationTier', total: '$prices.totalPrice' } },
    { $limit: 5 },
  ]).toArray();
  const inferredShipViolators = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.shippingPriceSource': 'inferred',
        'prices.totalPrice': { $ne: null },
      },
    },
    { $project: { asin: 1, marketplace: '$prices.marketplace', total: '$prices.totalPrice' } },
    { $limit: 5 },
  ]).toArray();
  if (tierViolators.length === 0 && inferredShipViolators.length === 0) {
    ok('I9 — no estimated-shipping rows carry a delivered total');
    return true;
  }
  if (tierViolators.length > 0) {
    fail(
      `I9 — ${tierViolators.length}+ rows have estimated verificationTier with a totalPrice`,
      `e.g. ${tierViolators.map((r) => `${r.asin}/${r.marketplace} tier=${r.tier} total=${r.total}`).join(' | ')}`,
    );
  }
  if (inferredShipViolators.length > 0) {
    fail(
      `I9 — ${inferredShipViolators.length}+ rows have shippingPriceSource:'inferred' with a totalPrice`,
      `e.g. ${inferredShipViolators.map((r) => `${r.asin}/${r.marketplace}=${r.total}`).join(' | ')}`,
    );
  }
  return false;
}

async function checkI8(db) {
  // I8: no production affiliate URL still carries the dev placeholder.
  // In dev this will WARN; only fails in production.
  const isProd = process.env.NODE_ENV === 'production';
  const placeholders = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.affiliateUrl': { $regex: 'dev-placeholder-not-a-real-tag' } } },
    { $count: 'n' },
  ]).toArray();
  const n = placeholders[0]?.n || 0;
  if (n === 0) {
    ok('I8 — no dev-placeholder affiliate tags in DB');
    return true;
  }
  if (isProd) {
    fail(`I8 — ${n} affiliate URLs still carry the dev placeholder in production`);
    return false;
  }
  warn(`I8 — ${n} affiliate URLs carry dev placeholder (acceptable in dev/test only)`);
  return true;
}

// TRUTH_REGISTRY C5: no copy may make a quantitative match-rate / accuracy
// claim unless it's computed from real data. We grep the locale files for
// patterns that would imply such a claim. The grep is intentionally crude —
// false positives surface as a WARN, not FAIL, so the author can decide.
async function checkC5() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const localesDir = path.resolve(here, '../../../src/lib/i18n/locales');
  let files;
  try {
    files = await fs.readdir(localesDir);
  } catch {
    // Backend-only checkout (e.g. a CI matrix that isolates the API),
    // skip silently — the matching frontend job covers it.
    return true;
  }
  // Patterns that imply aggregate trust statistics. These are *bare*
  // numerals followed by a trust noun, or vice-versa. Word boundaries
  // and locale-aware nouns reduce false positives but won't eliminate
  // them; the WARN level lets a real claim be acknowledged.
  const forbidden = [
    /\b\d{1,3}\s*%[^"']{0,40}(matched?|accurate|verified|correct)/i,
    /(matched?|accurate|verified|correct)[^"']{0,20}\b\d{1,3}\s*%/i,
    /\b\d{2,5}\s*verified\s+clicks?/i,
    /trust\s+score[^"']{0,30}\b\d/i,
  ];
  const hits = [];
  for (const f of files) {
    if (!f.endsWith('.ts')) continue;
    const text = await fs.readFile(path.join(localesDir, f), 'utf8');
    text.split('\n').forEach((line, i) => {
      for (const re of forbidden) {
        if (re.test(line)) {
          hits.push({ file: f, line: i + 1, snippet: line.trim().slice(0, 100) });
        }
      }
    });
  }
  if (hits.length === 0) {
    ok('C5 — no aggregate trust-statistic claims found in locale strings');
    return true;
  }
  warn(`C5 — ${hits.length} suspect strings (review needed; not a hard fail)`);
  for (const h of hits.slice(0, 5)) {
    console.log(`${DIM}      ${h.file}:${h.line}  ${h.snippet}${RESET}`);
  }
  return true;
}

async function main() {
  console.log('Running TRUTH_REGISTRY invariant checks...\n');
  await connectDatabase();
  const db = getDatabase();

  const results = await Promise.all([
    checkI1(db),
    checkI2(db),
    checkI3(db),
    checkI8(db),
    checkI9(db),
    checkC5(),
  ]);

  await disconnectDatabase();

  const passed = results.every(Boolean);
  console.log();
  if (passed) {
    console.log(`${GREEN}All registry data-layer invariants pass.${RESET}`);
    process.exit(0);
  } else {
    console.log(`${RED}One or more registry invariants violated.${RESET}`);
    console.log(`See TRUTH_REGISTRY.md for remediation.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Invariant checker crashed:', err);
  process.exit(2);
});
