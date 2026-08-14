/**
 * seed-category-queries — discover ASINs for Malta's highest price-gap
 * categories by running search queries against Amazon DE and IT, then
 * bootstrapping catalog stubs for any new ASINs found.
 *
 * CLI flags:
 *   --dry-run          Count ASINs without writing to DB
 *   --category=<name>  Filter to one category (e.g. AirConditioning)
 *   --priority=<n>     Only seeds with this priority level (1|2|3)
 *   --stagger=<ms>     Delay between search requests (default 1200ms)
 *   --limit=<n>        Max results per query per marketplace (default 24)
 *
 * Usage:
 *   node src/scripts/seed-category-queries.js --dry-run
 *   node src/scripts/seed-category-queries.js --category=AirConditioning
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

import { CATALOG_QUERY_SEEDS, SEEDED_CATEGORIES } from '../config/catalogQuerySeeds.js';
import { logger } from '../utils/logger.js';
import { ASIN_REGEX } from '../config/catalogAsinSeeds.js';
import { CATALOG_MARKETPLACES } from '../config/catalogAsinSeeds.js';

// ── CLI arg parsing ──────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { dryRun: false, category: null, priority: null, stagger: 1200, limit: 24 };
  for (const arg of argv.slice(2)) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg.startsWith('--category=')) args.category = arg.split('=')[1];
    else if (arg.startsWith('--priority=')) args.priority = parseInt(arg.split('=')[1], 10);
    else if (arg.startsWith('--stagger=')) args.stagger = parseInt(arg.split('=')[1], 10);
    else if (arg.startsWith('--limit=')) args.limit = parseInt(arg.split('=')[1], 10);
  }
  return args;
}

// ── Sleep helper ─────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ── ASIN extraction from search results ──────────────────────────────────────

function extractAsinsFromResults(results) {
  const asins = new Set();
  for (const r of results) {
    if (r && typeof r.asin === 'string' && ASIN_REGEX.test(r.asin)) {
      asins.add(r.asin);
    }
  }
  return [...asins];
}

// ── DB dedup — filter out ASINs already in products collection ───────────────

async function deduplicateAgainstDb(db, asins) {
  if (asins.length === 0) return { newAsins: [], existingCount: 0 };
  const existing = await db
    .collection('products')
    .find({ asin: { $in: asins } }, { projection: { asin: 1 } })
    .toArray();
  const existingSet = new Set(existing.map((d) => d.asin));
  const newAsins = asins.filter((a) => !existingSet.has(a));
  return { newAsins, existingCount: existingSet.size };
}

// ── Bootstrap stubs for new ASINs ────────────────────────────────────────────

async function bootstrapStubs(db, asins, category) {
  if (asins.length === 0) return 0;
  const now = new Date();
  const ops = asins.map((asin) => ({
    updateOne: {
      filter: { asin },
      update: {
        $setOnInsert: {
          asin,
          title: null,
          category,
          prices: CATALOG_MARKETPLACES.map((mp) => ({
            marketplace: mp,
            basePrice: null,
            shippingPrice: null,
            totalPrice: null,
            availabilityStatus: null,
            needsHydration: true,
            lastChecked: null,
          })),
          catalogStatus: 'QUEUED_FOR_HYDRATION',
          sourceMethod: 'CATEGORY_SEED',
          createdAt: now,
          updatedAt: now,
        },
      },
      upsert: true,
    },
  }));

  const result = await db.collection('products').bulkWrite(ops, { ordered: false });
  return result.upsertedCount;
}

// ── Core seeding logic ────────────────────────────────────────────────────────

/**
 * Run the category seed flow.
 *
 * @param {Object} opts
 * @param {Object}   opts.db            — Mongo db handle
 * @param {Object}   [opts.args]        — parsed CLI args (or defaults)
 * @param {Function} [opts.searchFn]    — injected for tests; defaults to searchAllMarketplaces
 * @returns {Promise<SeedSummary>}
 */
export async function runSeedCategoryQueries(opts) {
  if (!opts || !opts.db) throw new Error('runSeedCategoryQueries: db required');
  const {
    db,
    args = {},
    searchFn: injectedSearch,
  } = opts;

  const {
    dryRun = false,
    category: categoryFilter = null,
    priority: priorityFilter = null,
    stagger = 1200,
    limit = 24,
  } = args;

  // Lazy-load searchAllMarketplaces only in production (avoids import in tests)
  let searchAllMarketplaces = injectedSearch;
  if (!searchAllMarketplaces) {
    const mod = await import('../services/amazonSearch.js');
    searchAllMarketplaces = mod.searchAllMarketplaces;
  }

  // Filter and sort seeds
  let seeds = [...CATALOG_QUERY_SEEDS];
  if (categoryFilter) {
    seeds = seeds.filter(
      (s) => s.category.toLowerCase() === categoryFilter.toLowerCase(),
    );
  }
  if (priorityFilter !== null && !isNaN(priorityFilter)) {
    seeds = seeds.filter((s) => s.priority === priorityFilter);
  }
  seeds.sort((a, b) => a.priority - b.priority);

  logger.info(
    { total: seeds.length, dryRun, categoryFilter, priorityFilter },
    'seed:categories starting',
  );

  const summary = {
    seedsAttempted: 0,
    seedsSearched: 0,
    seedsFailed: 0,
    rawAsinsFound: 0,
    existingAsinsSkipped: 0,
    newAsinsInserted: 0,
    byCategory: {},
  };

  for (const seed of seeds) {
    const { query, category, priority } = seed;
    summary.seedsAttempted++;

    if (!summary.byCategory[category]) {
      summary.byCategory[category] = {
        searched: 0, failed: 0, rawAsins: 0, inserted: 0,
      };
    }
    const catStats = summary.byCategory[category];

    logger.info({ query, category, priority, dryRun }, 'seed:categories query');

    if (dryRun) {
      logger.info({ query }, 'DRY RUN — skip');
      continue;
    }

    let results = [];
    try {
      results = await searchAllMarketplaces(query, {
        marketplaces: ['DE', 'IT'],
        limit,
        page: 1,
      });
      summary.seedsSearched++;
      catStats.searched++;
    } catch (err) {
      logger.warn({ query, category, err: err?.message }, 'seed:categories search failed');
      summary.seedsFailed++;
      catStats.failed++;
      await sleep(stagger);
      continue;
    }

    // searchAllMarketplaces returns { cards, ... } or an array depending on version
    const cards = Array.isArray(results) ? results : (results.cards ?? []);
    const foundAsins = extractAsinsFromResults(cards);
    summary.rawAsinsFound += foundAsins.length;
    catStats.rawAsins += foundAsins.length;

    logger.info({ query, category, found: foundAsins.length }, 'seed:categories ASINs found');

    if (!dryRun && foundAsins.length > 0) {
      const { newAsins, existingCount } = await deduplicateAgainstDb(db, foundAsins);
      summary.existingAsinsSkipped += existingCount;
      const inserted = await bootstrapStubs(db, newAsins, category);
      summary.newAsinsInserted += inserted;
      catStats.inserted += inserted;
      logger.info({ query, category, newAsins: newAsins.length, inserted }, 'seed:categories stubs written');
    } else if (dryRun) {
      logger.info({ query, category, foundAsins: foundAsins.length }, 'seed:categories dry-run (no writes)');
    }

    await sleep(stagger);
  }

  return summary;
}

// ── CLI runner ────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv);

  if (args.dryRun) {
    logger.info('seed:categories running in DRY RUN mode — no DB writes');
  }

  const { connectDatabase, disconnectDatabase, getDatabase } = await import('../db/connection.js');

  let connected = false;
  if (!args.dryRun) {
    try {
      await connectDatabase();
      connected = true;
    } catch (err) {
      console.error('seed:categories FAILED to connect to MongoDB:', err?.message);
      process.exit(2);
    }
  }

  const db = args.dryRun ? null : getDatabase();

  // In dry-run mode, wrap with a minimal fake db so runSeedCategoryQueries
  // doesn't fail on the db required check but never actually writes.
  const fakeDb = {
    collection: () => ({
      find: () => ({ toArray: async () => [] }),
      bulkWrite: async () => ({ upsertedCount: 0 }),
    }),
  };

  let summary;
  try {
    summary = await runSeedCategoryQueries({
      db: args.dryRun ? fakeDb : db,
      args,
    });
  } catch (err) {
    console.error('seed:categories FAILED:', err?.message);
    if (connected) {
      try { await disconnectDatabase(); } catch {}
    }
    process.exit(3);
  }

  console.log('\n=== SEED CATEGORY QUERIES SUMMARY ===');
  console.log(`Dry run:              ${args.dryRun}`);
  console.log(`Seeds attempted:      ${summary.seedsAttempted}`);
  console.log(`Seeds searched:       ${summary.seedsSearched}`);
  console.log(`Seeds failed:         ${summary.seedsFailed}`);
  console.log(`Raw ASINs found:      ${summary.rawAsinsFound}`);
  console.log(`Existing skipped:     ${summary.existingAsinsSkipped}`);
  console.log(`New stubs inserted:   ${summary.newAsinsInserted}`);
  console.log('\nBy category:');
  for (const [cat, stats] of Object.entries(summary.byCategory)) {
    console.log(`  ${cat}: searched=${stats.searched} failed=${stats.failed} asins=${stats.rawAsins} inserted=${stats.inserted}`);
  }

  if (connected) {
    await disconnectDatabase();
  }
}

// Only run when invoked directly.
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
    console.error('seed:categories fatal:', err?.stack ?? err);
    process.exit(1);
  });
}
