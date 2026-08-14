/**
 * seed-pa-api-nodes — discover ASINs via Amazon PA API browse nodes.
 *
 * Uses the SearchItems operation (PA API 5.0) to enumerate products
 * within each browse node. Requires valid PA API credentials:
 *   AMAZON_PAAPI_ACCESS_KEY
 *   AMAZON_PAAPI_SECRET_KEY
 *
 * If credentials are not configured, exits gracefully with a warning.
 *
 * CLI flags:
 *   --dry-run          Count ASINs without writing to DB
 *   --category=<name>  Filter to one category (e.g. AirConditioning)
 *   --stagger=<ms>     Delay between API calls (default 1000ms)
 *
 * Usage:
 *   node src/scripts/seed-pa-api-nodes.js --dry-run
 *   node src/scripts/seed-pa-api-nodes.js --category=AirConditioning
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

import { BROWSE_NODES, searchItemsByNode } from '../services/paApiClient.js';
import { logger } from '../utils/logger.js';
import { ASIN_REGEX } from '../config/catalogAsinSeeds.js';
import { CATALOG_MARKETPLACES } from '../config/catalogAsinSeeds.js';

// ── CLI arg parsing ──────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { dryRun: false, category: null, stagger: 1000 };
  for (const arg of argv.slice(2)) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg.startsWith('--category=')) args.category = arg.split('=')[1];
    else if (arg.startsWith('--stagger=')) args.stagger = parseInt(arg.split('=')[1], 10);
  }
  return args;
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ── DB dedup ─────────────────────────────────────────────────────────────────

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

// ── Bootstrap stubs ───────────────────────────────────────────────────────────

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
          sourceMethod: 'PA_API_NODE',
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

// ── Core logic ────────────────────────────────────────────────────────────────

/**
 * @param {Object} opts
 * @param {Object}   opts.db
 * @param {Object}   [opts.args]
 * @param {Function} [opts.searchFn]  — injected for tests; defaults to searchItemsByNode
 */
export async function runSeedPaApiNodes(opts) {
  if (!opts || !opts.db) throw new Error('runSeedPaApiNodes: db required');
  const {
    db,
    args = {},
    searchFn: injectedSearch,
  } = opts;

  const {
    dryRun = false,
    category: categoryFilter = null,
    stagger = 1000,
  } = args;

  const searchFn = injectedSearch ?? searchItemsByNode;

  const summary = {
    nodesAttempted: 0,
    nodesFailed: 0,
    rawAsinsFound: 0,
    existingAsinsSkipped: 0,
    newAsinsInserted: 0,
    byCategory: {},
  };

  // Iterate over each marketplace → category that has a browse node
  for (const [marketplace, nodes] of Object.entries(BROWSE_NODES)) {
    for (const [category, nodeId] of Object.entries(nodes)) {
      if (categoryFilter && category.toLowerCase() !== categoryFilter.toLowerCase()) {
        continue;
      }

      summary.nodesAttempted++;
      const key = `${marketplace}:${category}`;
      if (!summary.byCategory[key]) {
        summary.byCategory[key] = { rawAsins: 0, inserted: 0 };
      }
      const stats = summary.byCategory[key];

      logger.info({ marketplace, category, nodeId, dryRun }, 'seed:pa-api node search');

      let items = [];
      try {
        items = await searchFn(marketplace, nodeId, 10);
      } catch (err) {
        logger.warn({ marketplace, category, nodeId, err: err?.message }, 'seed:pa-api node search failed');
        summary.nodesFailed++;
        await sleep(stagger);
        continue;
      }

      const asins = items
        .map((i) => i?.asin)
        .filter((a) => typeof a === 'string' && ASIN_REGEX.test(a));

      summary.rawAsinsFound += asins.length;
      stats.rawAsins += asins.length;

      if (!dryRun && asins.length > 0) {
        const { newAsins, existingCount } = await deduplicateAgainstDb(db, asins);
        summary.existingAsinsSkipped += existingCount;
        const inserted = await bootstrapStubs(db, newAsins, category);
        summary.newAsinsInserted += inserted;
        stats.inserted += inserted;
        logger.info({ marketplace, category, newAsins: newAsins.length, inserted }, 'seed:pa-api stubs written');
      } else if (dryRun) {
        logger.info({ marketplace, category, asins: asins.length }, 'seed:pa-api dry-run (no writes)');
      }

      await sleep(stagger);
    }
  }

  return summary;
}

// ── CLI runner ────────────────────────────────────────────────────────────────

async function main() {
  const accessKey = process.env.AMAZON_PAAPI_ACCESS_KEY;
  const secretKey = process.env.AMAZON_PAAPI_SECRET_KEY;

  if (!accessKey || !secretKey) {
    console.warn(
      'seed:pa-api WARNING: AMAZON_PAAPI_ACCESS_KEY or AMAZON_PAAPI_SECRET_KEY not configured. ' +
      'PA API seeding requires valid credentials. Exiting without error.',
    );
    process.exit(0);
  }

  const args = parseArgs(process.argv);

  if (args.dryRun) {
    logger.info('seed:pa-api running in DRY RUN mode — no DB writes');
  }

  const { connectDatabase, disconnectDatabase, getDatabase } = await import('../db/connection.js');

  const fakeDb = {
    collection: () => ({
      find: () => ({ toArray: async () => [] }),
      bulkWrite: async () => ({ upsertedCount: 0 }),
    }),
  };

  let connected = false;
  if (!args.dryRun) {
    try {
      await connectDatabase();
      connected = true;
    } catch (err) {
      console.error('seed:pa-api FAILED to connect to MongoDB:', err?.message);
      process.exit(2);
    }
  }

  const db = args.dryRun ? fakeDb : getDatabase();

  let summary;
  try {
    summary = await runSeedPaApiNodes({ db, args });
  } catch (err) {
    console.error('seed:pa-api FAILED:', err?.message);
    if (connected) {
      try { await disconnectDatabase(); } catch {}
    }
    process.exit(3);
  }

  console.log('\n=== SEED PA API NODES SUMMARY ===');
  console.log(`Dry run:            ${args.dryRun}`);
  console.log(`Nodes attempted:    ${summary.nodesAttempted}`);
  console.log(`Nodes failed:       ${summary.nodesFailed}`);
  console.log(`Raw ASINs found:    ${summary.rawAsinsFound}`);
  console.log(`Existing skipped:   ${summary.existingAsinsSkipped}`);
  console.log(`New stubs inserted: ${summary.newAsinsInserted}`);
  console.log('\nBy marketplace:category:');
  for (const [key, stats] of Object.entries(summary.byCategory)) {
    console.log(`  ${key}: asins=${stats.rawAsins} inserted=${stats.inserted}`);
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
    console.error('seed:pa-api fatal:', err?.stack ?? err);
    process.exit(1);
  });
}
