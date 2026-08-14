/**
 * Swarm crawl entry point — designed for CI matrix jobs.
 *
 * Each matrix job runs this script for one marketplace, from a distinct
 * GitHub Actions runner IP. Running DE/IT/FR/ES in parallel means Amazon
 * sees 4 different IPs instead of one, distributing the rate-limit budget
 * 4× across the session.
 *
 * Env vars:
 *   MONGODB_URI        - Atlas connection string (required)
 *   MARKETPLACE        - One of: DE, IT, FR, ES (required)
 *   SEED_LIMIT         - Max seeds to crawl this run (default: 60)
 *   CATALOG_MAX_PAGES  - Pages per seed (default: 3, max: 10)
 */

import { MongoClient } from 'mongodb';
import { buildCatalog } from '../workers/catalogCrawler.js';
import { logger } from '../utils/logger.js';

const MARKETPLACE = process.env.MARKETPLACE?.toUpperCase();
const SEED_LIMIT = parseInt(process.env.SEED_LIMIT || '60', 10);
const MONGODB_URI = process.env.MONGODB_URI;

if (!MARKETPLACE || !['DE', 'IT', 'FR', 'ES'].includes(MARKETPLACE)) {
  console.error('MARKETPLACE must be one of DE, IT, FR, ES');
  process.exit(1);
}
if (!MONGODB_URI) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}

// Seed limit is enforced by slicing CATALOG_SEEDS before passing to buildCatalog.
// This caps the wall-clock runtime per job (60 seeds × 3 pages × ~1.5s = ~3 min).
import { CATALOG_SEEDS } from '../config/catalogSeeds.js';

const cappedSeeds = {
  [MARKETPLACE]: (CATALOG_SEEDS[MARKETPLACE] || []).slice(0, SEED_LIMIT),
};

logger.info(
  { marketplace: MARKETPLACE, seedCount: cappedSeeds[MARKETPLACE].length },
  'Swarm crawl starting'
);

// We need a live DB connection. buildCatalog calls getDatabase() internally,
// which reads from the module-level connection. We init it here directly.
const mongoClient = new MongoClient(MONGODB_URI, {
  maxPoolSize: 5,
  serverSelectionTimeoutMS: 15_000,
});

let exitCode = 0;

try {
  await mongoClient.connect();
  const db = mongoClient.db();

  const { totalDiscovered, totalNew } = await buildCatalog({
    onlyMarketplace: MARKETPLACE,
    CATALOG_SEEDS: cappedSeeds,
    // Inject the connected db so buildCatalog doesn't call getDatabase()
    // (which would require the full server bootstrap).
    getDatabase: () => db,
    // No-op enqueue — in GH Actions context there's no refresh worker running.
    // The product stubs are upserted; the Railway refresh worker picks them up.
    enqueue: async () => {},
    // Bypass categoryTreeCrawler.js import — that module pulls in amazonSession.js
    // which initialises a Tailscale/Malta session pool that blocks in non-Malta envs.
    // catalog_category_seeds is empty anyway, so this returns the same result.
    loadCategorySeeds: async () => [],
  });

  logger.info({ marketplace: MARKETPLACE, totalDiscovered, totalNew }, 'Swarm crawl complete');
  console.log(`SWARM_RESULT marketplace=${MARKETPLACE} discovered=${totalDiscovered} new=${totalNew}`);
} catch (err) {
  logger.error({ marketplace: MARKETPLACE, err: err.message }, 'Swarm crawl failed');
  exitCode = 1;
} finally {
  await mongoClient.close();
}

process.exit(exitCode);
