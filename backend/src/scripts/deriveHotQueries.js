/**
 * Hot-queries derivation script.
 *
 * Re-derives the hot-queries list from real user analytics (last 30 days)
 * and merges it with the manual seed list. Run weekly via cron, or by hand
 * for a fresh start:
 *
 *   node backend/src/scripts/deriveHotQueries.js
 *   node backend/src/scripts/deriveHotQueries.js --window=7 --top=100
 *   node backend/src/scripts/deriveHotQueries.js --dry-run
 *
 * Trust contract: every candidate goes through validateQuery, so we never
 * push junk/script/empty queries into the worker's queue. Bad entries
 * burn scraper budget every refresh interval — a strict allow-list at
 * derivation time is the cheapest place to catch them.
 *
 * Priority policy:
 *   - Manual seeds: priority 100 (always at the front of the queue).
 *   - Derived queries: priority = floor(log10(count)) so a 1k-search query
 *     sits at priority 3, a 100-search query at 2, etc. Caps the runaway
 *     effect of a single viral query.
 */

import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import {
  upsertHotQuery,
  deriveCandidatesFromAnalytics,
  SEED_QUERIES,
  MARKETPLACE_TIERS,
  REFRESH_INTERVALS_MS,
} from '../services/hotQueries.js';
import { logger } from '../utils/logger.js';

function parseArgs(argv) {
  const opts = { window: 30, top: 200, dryRun: false };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg.startsWith('--window=')) opts.window = parseInt(arg.split('=')[1], 10) || 30;
    else if (arg.startsWith('--top=')) opts.top = parseInt(arg.split('=')[1], 10) || 200;
  }
  return opts;
}

function priorityFromCount(count) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.min(10, Math.max(0, Math.floor(Math.log10(count))));
}

export async function deriveAndUpsert({ windowDays = 30, topN = 200, dryRun = false } = {}) {
  const stats = {
    seedsUpserted: 0,
    seedsSkipped: 0,
    derivedUpserted: 0,
    derivedSkipped: 0,
    candidates: [],
  };

  // 1. Seeds first. They have the highest priority, scrape ALL marketplaces
  //    (broad tier), and refresh on the fast 30-min cadence.
  for (const seed of SEED_QUERIES) {
    if (dryRun) {
      stats.candidates.push({
        query: seed,
        source: 'seed',
        priority: 100,
        marketplaces: [...MARKETPLACE_TIERS.broad],
        refreshIntervalMs: REFRESH_INTERVALS_MS.broad,
      });
      continue;
    }
    const ok = await upsertHotQuery({
      query: seed,
      source: 'seed',
      priority: 100,
      marketplaces: MARKETPLACE_TIERS.broad,
      refreshIntervalMs: REFRESH_INTERVALS_MS.broad,
    });
    if (ok) stats.seedsUpserted += 1;
    else stats.seedsSkipped += 1;
  }

  // 2. Derived candidates from analytics. Narrow tier (DE+IT only) and a
  //    slower 60-min cadence — these are long-tail by definition, so we'd
  //    rather have 80% of them warm than 50% of all marketplaces fresh.
  const derived = await deriveCandidatesFromAnalytics({ windowDays, topN });
  const seedSet = new Set(SEED_QUERIES.map((s) => s.toLowerCase()));
  for (const cand of derived) {
    if (seedSet.has(cand.query)) continue;
    const priority = priorityFromCount(cand.count);
    if (dryRun) {
      stats.candidates.push({
        query: cand.query,
        source: 'derived',
        priority,
        count: cand.count,
        marketplaces: [...MARKETPLACE_TIERS.narrow],
        refreshIntervalMs: REFRESH_INTERVALS_MS.narrow,
      });
      continue;
    }
    const ok = await upsertHotQuery({
      query: cand.query,
      source: 'derived',
      priority,
      marketplaces: MARKETPLACE_TIERS.narrow,
      refreshIntervalMs: REFRESH_INTERVALS_MS.narrow,
    });
    if (ok) stats.derivedUpserted += 1;
    else stats.derivedSkipped += 1;
  }

  return stats;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  logger.info({ opts }, 'Hot-queries derivation starting');

  await connectDatabase();

  try {
    const stats = await deriveAndUpsert({
      windowDays: opts.window,
      topN: opts.top,
      dryRun: opts.dryRun,
    });

    if (opts.dryRun) {
      logger.info(
        { count: stats.candidates.length, sample: stats.candidates.slice(0, 10) },
        'DRY RUN — no writes'
      );
    } else {
      logger.info(
        {
          seedsUpserted: stats.seedsUpserted,
          seedsSkipped: stats.seedsSkipped,
          derivedUpserted: stats.derivedUpserted,
          derivedSkipped: stats.derivedSkipped,
        },
        'Hot-queries derivation complete'
      );
    }
  } finally {
    await disconnectDatabase();
  }
}

// Only run when invoked directly (not when imported by tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    logger.error(err, 'Hot-queries derivation failed');
    process.exit(1);
  });
}

export { priorityFromCount };
