/**
 * catalog:bootstrap — REAL catalog bootstrap persistence (Phase 5).
 *
 * Reads approved local inputs only:
 *   - CATALOG_SEED_ASINS  (backend/src/config/catalogAsinSeeds.js)
 *   - search_misses       (existing MongoDB collection — read only, optional)
 *   - existing products   (existing MongoDB collection — read only)
 *   - manualAsins         (optional, passed via opts; used by tests)
 *
 * Hard constraints (Phase 5 contract):
 *   - NO live Amazon HTTP request (this file imports zero scraper modules)
 *   - NO delivery hydration / snapshot writes
 *   - NO worker enqueue
 *   - NO public route may invoke this entry (audited by tests)
 *
 * Persistence:
 *   - Inserts new catalog stub rows into `products` keyed by `asin`.
 *   - Per-marketplace stub price rows are appended only when missing.
 *   - Each touched row is tagged with `catalogStatus` and `sourceMethod`.
 *
 * Source method values:
 *   SEED          — from CATALOG_SEED_ASINS
 *   SEARCH_MISS   — from search_misses collection (queryHints)
 *   MANUAL        — from opts.manualAsins
 *   EXISTING      — already in `products`, only metadata refreshed
 *
 * Catalog status values:
 *   ACTIVE                  — known existing product, no work needed
 *   QUEUED_FOR_HYDRATION    — newly inserted, needs hydration later
 *   INVALID                 — failed ASIN regex
 *   DUPLICATE               — repeated ASIN within input batch
 *   FAILED                  — DB write threw
 */

import 'dotenv/config';
import {
  CATALOG_SEED_ASINS,
  CATALOG_MARKETPLACES,
  ASIN_REGEX,
} from '../config/catalogAsinSeeds.js';
import { MALTA_RESTRICTED_CATEGORIES, BATTERY_PRODUCT_RE } from '../config/maltaShippingRestrictions.js';

/**
 * Pure validation + dedup over input ASIN streams.
 * Returns { valid, invalid, duplicates } with no I/O.
 */
export function classifyAsins(inputs) {
  const seen = new Set();
  const valid = [];
  const invalid = [];
  const duplicates = [];
  for (const entry of inputs) {
    const { asin, source } = entry;
    if (!ASIN_REGEX.test(asin)) {
      invalid.push({ asin, source, reason: 'INVALID_ASIN_FORMAT' });
      continue;
    }
    if (seen.has(asin)) {
      duplicates.push({ asin, source });
      continue;
    }
    seen.add(asin);
    valid.push({ asin, source });
  }
  return { valid, invalid, duplicates };
}

/**
 * Filter a list of ASINs against known Malta-blocked categories.
 *
 * Checks the products collection for any category tags that match Malta
 * shipping restrictions (MALTA_RESTRICTED_CATEGORIES). ASINs with no
 * category record are passed through — the restriction only applies when
 * the category is positively identified as blocked.
 *
 * Also rejects products whose title matches the standalone-battery regex
 * (BATTERY_PRODUCT_RE) because standalone batteries are not shippable to Malta.
 *
 * @param {string[]} asins
 * @param {Object}   db
 * @returns {Promise<{ shippableAsins: string[], blockedCount: number }>}
 */
export async function filterMaltaShippable(asins, db) {
  if (!asins || asins.length === 0) return { shippableAsins: [], blockedCount: 0 };

  // Fetch category + title for all ASINs from the products collection.
  // ASINs not yet in the DB are treated as shippable (optimistic — bootstrap
  // will create stubs and hydration may later flag them).
  let docs = [];
  try {
    docs = await db
      .collection('products')
      .find(
        { asin: { $in: asins } },
        { projection: { asin: 1, category: 1, title: 1 } },
      )
      .toArray();
  } catch {
    // If DB query fails, pass all ASINs through to avoid silently blocking discovery.
    return { shippableAsins: asins, blockedCount: 0 };
  }

  const blockedSet = new Set();
  for (const doc of docs) {
    const cat = (doc.category || '').toLowerCase();
    if (MALTA_RESTRICTED_CATEGORIES.some((r) => cat.includes(r))) {
      blockedSet.add(doc.asin);
      continue;
    }
    // Battery title heuristic — only applied when we have a title
    if (doc.title && typeof doc.title === 'string' && BATTERY_PRODUCT_RE.test(doc.title)) {
      blockedSet.add(doc.asin);
    }
  }

  const shippableAsins = asins.filter((a) => !blockedSet.has(a));
  return { shippableAsins, blockedCount: blockedSet.size };
}

/**
 * Real bootstrap entry. Pure on its inputs except for the injected db.
 *
 * @param {Object} opts
 * @param {Object} opts.db                  — Mongo db handle
 * @param {string[]} [opts.seedAsins]       — defaults to CATALOG_SEED_ASINS
 * @param {string[]} [opts.manualAsins]     — manual additions (rare)
 * @param {string[]} [opts.marketplaces]    — defaults to CATALOG_MARKETPLACES
 * @param {boolean}  [opts.includeSearchMisses]  — default true
 * @param {Function} [opts.now]             — clock for tests
 *
 * @returns {Promise<Summary>}
 */
export async function runCatalogBootstrap(opts) {
  if (!opts || !opts.db) throw new Error('catalogBootstrap: db required');
  const {
    db,
    seedAsins = CATALOG_SEED_ASINS,
    manualAsins = [],
    marketplaces = CATALOG_MARKETPLACES,
    includeSearchMisses = true,
    now = () => new Date(),
  } = opts;

  const products = db.collection('products');
  const searchMisses = db.collection('search_misses');

  const inputs = [];
  for (const a of seedAsins) inputs.push({ asin: a, source: 'SEED' });
  for (const a of manualAsins) inputs.push({ asin: a, source: 'MANUAL' });

  let searchMissAsinsRead = 0;
  if (includeSearchMisses) {
    let docs = [];
    try {
      docs = await searchMisses.find({}, { projection: { asinHints: 1 } }).toArray();
    } catch (err) {
      // Non-fatal: search_misses is optional input.
      docs = [];
    }
    for (const d of docs) {
      const hints = Array.isArray(d?.asinHints) ? d.asinHints : [];
      for (const a of hints) {
        if (typeof a === 'string') {
          inputs.push({ asin: a, source: 'SEARCH_MISS' });
          searchMissAsinsRead++;
        }
      }
    }
  }

  const { valid, invalid, duplicates } = classifyAsins(inputs);

  // Filter out Malta-blocked categories before writing any stubs.
  const validAsinStrings = valid.map((e) => e.asin);
  const { shippableAsins, blockedCount: maltaBlockedSkipped } =
    await filterMaltaShippable(validAsinStrings, db);
  const shippableSet = new Set(shippableAsins);
  const filteredValid = valid.filter((e) => shippableSet.has(e.asin));

  const totalInputs = inputs.length;
  let existingCount = 0;
  let newlyInsertedCount = 0;
  let queuedForHydrationCount = 0;
  const failures = [];

  for (const { asin, source } of filteredValid) {
    try {
      const existing = await products.findOne(
        { asin },
        { projection: { asin: 1, prices: 1, catalogStatus: 1 } },
      );
      const stamp = now();

      if (!existing) {
        const priceRows = marketplaces.map((mp) => ({
          marketplace: mp,
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          availabilityStatus: null,
          needsHydration: true,
          lastChecked: null,
        }));
        await products.insertOne({
          asin,
          title: `[${asin}]`,
          prices: priceRows,
          catalogStatus: 'QUEUED_FOR_HYDRATION',
          sourceMethod: source,
          createdAt: stamp,
          updatedAt: stamp,
        });
        newlyInsertedCount++;
        queuedForHydrationCount++;
        continue;
      }

      // Existing — only fill in missing per-marketplace stubs and tag fields
      // we own. Never overwrite confirmed price snapshots (out of scope here).
      existingCount++;
      const haveMarketplaces = new Set(
        Array.isArray(existing.prices)
          ? existing.prices.map((p) => p && p.marketplace).filter(Boolean)
          : [],
      );
      const missing = marketplaces.filter((mp) => !haveMarketplaces.has(mp));
      if (missing.length > 0) {
        await products.updateOne(
          { asin },
          {
            $push: {
              prices: {
                $each: missing.map((mp) => ({
                  marketplace: mp,
                  basePrice: null,
                  shippingPrice: null,
                  totalPrice: null,
                  availabilityStatus: null,
                  needsHydration: true,
                  lastChecked: null,
                })),
              },
            },
            $set: {
              catalogStatus: 'QUEUED_FOR_HYDRATION',
              sourceMethod: 'EXISTING',
              updatedAt: stamp,
            },
          },
        );
        queuedForHydrationCount++;
      } else if (!existing.catalogStatus) {
        // Tag legacy rows that pre-date Phase 5 without touching prices.
        await products.updateOne(
          { asin },
          {
            $set: {
              catalogStatus: 'ACTIVE',
              sourceMethod: 'EXISTING',
              updatedAt: stamp,
            },
          },
        );
      }
    } catch (err) {
      failures.push({ asin, source, reason: err && err.message ? err.message : 'UNKNOWN' });
    }
  }

  const summary = {
    totalInputs,
    validAsins: valid.length,
    invalidAsins: invalid,
    duplicatesSkipped: duplicates.length,
    maltaBlockedSkipped,
    existingProducts: existingCount,
    newlyInserted: newlyInsertedCount,
    queuedForHydration: queuedForHydrationCount,
    failuresByReason: failures,
    searchMissAsinsRead,
    amazonCallsMade: 0,
  };
  return summary;
}

// ── CLI runner ────────────────────────────────────────────────────────────────

async function main() {
  const { connectDatabase, disconnectDatabase, getDatabase } = await import(
    '../db/connection.js'
  );

  const before = Date.now();
  let connected = false;
  try {
    await connectDatabase();
    connected = true;
  } catch (err) {
    console.error('catalog:bootstrap FAILED to connect to MongoDB:', err && err.message);
    process.exit(2);
  }

  const db = getDatabase();
  let beforeCount = 0;
  try {
    beforeCount = await db.collection('products').countDocuments();
  } catch {
    beforeCount = -1;
  }

  let summary;
  try {
    summary = await runCatalogBootstrap({ db });
  } catch (err) {
    console.error('catalog:bootstrap FAILED during run:', err && err.message);
    if (connected) {
      try { await disconnectDatabase(); } catch {}
    }
    process.exit(3);
  }

  let afterCount = 0;
  try {
    afterCount = await db.collection('products').countDocuments();
  } catch {
    afterCount = -1;
  }

  const elapsedMs = Date.now() - before;

  console.log('catalog:bootstrap (REAL RUN)');
  console.log('  Phase 5 — local inputs only. No Amazon scrape. No hydration.');
  console.log('');
  console.log('  Inputs:');
  console.log(`    Total inputs read:           ${summary.totalInputs}`);
  console.log(`    Valid ASINs:                 ${summary.validAsins}`);
  console.log(`    Invalid ASINs:               ${summary.invalidAsins.length}`);
  for (const r of summary.invalidAsins) {
    console.log(`      - ${r.asin}  (${r.source})  reason=${r.reason}`);
  }
  console.log(`    Duplicates skipped:          ${summary.duplicatesSkipped}`);
  console.log(`    Search-miss ASIN hints read: ${summary.searchMissAsinsRead}`);
  console.log('');
  console.log('  Persistence:');
  console.log(`    Catalog count before:        ${beforeCount}`);
  console.log(`    Existing products skipped:   ${summary.existingProducts}`);
  console.log(`    Newly inserted:              ${summary.newlyInserted}`);
  console.log(`    Queued for hydration:        ${summary.queuedForHydration}`);
  console.log(`    Catalog count after:         ${afterCount}`);
  console.log(`    Failures:                    ${summary.failuresByReason.length}`);
  for (const f of summary.failuresByReason) {
    console.log(`      - ${f.asin}  (${f.source})  reason=${f.reason}`);
  }
  console.log('');
  console.log(`  Amazon calls made:           ${summary.amazonCallsMade}`);
  console.log(`  Elapsed:                     ${elapsedMs}ms`);

  await disconnectDatabase();
}

// Only run when invoked directly. Imports must NOT trigger the CLI side effect
// — INV-WORKER-003 requires that the bootstrap is callable solely via `npm run`.
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

const isMain = (() => {
  try {
    const here = realpathSync(fileURLToPath(import.meta.url));
    const entry = process.argv[1] ? realpathSync(process.argv[1]) : '';
    return here === entry;
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error('catalog:bootstrap fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
