/**
 * sitemap-ingest — bulk ASIN discovery via Amazon XML sitemaps.
 *
 * Amazon publishes product sitemaps at /sitemap-br-sitemap_index.xml for
 * each marketplace. Each sitemap file contains ~40K–50K product URLs. This
 * script ingests those ASINs as catalog stubs without any scraping,
 * then enqueues LOW-priority hydration at a controlled rate.
 *
 * Architecture:
 *   sitemap-br-sitemap_index.xml  →  [sitemap_0.xml.gz, sitemap_1.xml.gz, ...]
 *   each file           →  ~50K product URLs with /dp/<ASIN> paths
 *   extract ASIN        →  bulk upsert stub into `products` (idempotent)
 *   new stubs           →  enqueue LOW-priority hydrate (rate-capped)
 *
 * Env vars:
 *   SITEMAP_MAX_FILES          Max sitemap files per marketplace (default 15, max 100)
 *   SITEMAP_DRY_RUN            "true" = count only, no DB writes or enqueue
 *   SITEMAP_ONLY_MARKETPLACE   Restrict to one marketplace (DE|IT|FR|ES)
 *   SITEMAP_HYDRATION_CAP      Max hydration jobs enqueued per run (default 10000)
 *   SITEMAP_CONCURRENCY        Concurrent file fetches (default 3)
 *   SITEMAP_FETCH_TIMEOUT_MS   Per-request timeout (default 30000)
 *   SITEMAP_CATEGORY_FILTER    Comma-separated substrings; only URLs matching
 *                              at least one substring are kept (default: all URLs)
 *
 * Run manually:
 *   node backend/src/scripts/sitemap-ingest.js
 *
 * Dry run (count only, no writes):
 *   SITEMAP_DRY_RUN=true node backend/src/scripts/sitemap-ingest.js
 *
 * Single marketplace:
 *   SITEMAP_ONLY_MARKETPLACE=IT node backend/src/scripts/sitemap-ingest.js
 *
 * Tune file depth:
 *   SITEMAP_MAX_FILES=5 SITEMAP_DRY_RUN=true node backend/src/scripts/sitemap-ingest.js
 */

import 'dotenv/config';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { gotScraping } from 'got-scraping';
import { logger } from '../utils/logger.js';
import { CATALOG_MARKETPLACES, ASIN_REGEX } from '../config/catalogAsinSeeds.js';

const gunzip = promisify(zlib.gunzip);

// ── Configuration ────────────────────────────────────────────────────────────

const MAX_FILES = Math.min(
  100,
  Math.max(1, parseInt(process.env.SITEMAP_MAX_FILES || '15', 10)),
);
const DRY_RUN = process.env.SITEMAP_DRY_RUN === 'true';
const ONLY_MARKETPLACE = process.env.SITEMAP_ONLY_MARKETPLACE?.toUpperCase() || null;
const HYDRATION_CAP = parseInt(process.env.SITEMAP_HYDRATION_CAP || '10000', 10);
const CONCURRENCY = Math.min(6, Math.max(1, parseInt(process.env.SITEMAP_CONCURRENCY || '3', 10)));
const FETCH_TIMEOUT_MS = parseInt(process.env.SITEMAP_FETCH_TIMEOUT_MS || '30000', 10);
const BATCH_SIZE = 500; // MongoDB bulkWrite batch size

// Category filter: comma-separated substrings. Empty = no filter (all URLs pass).
const SITEMAP_CATEGORY_FILTER = (() => {
  const raw = process.env.SITEMAP_CATEGORY_FILTER || '';
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
})();

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// ASIN extraction from /dp/XXXXXXXXXX paths
const ASIN_FROM_URL = /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/;

// ── HTTP ──────────────────────────────────────────────────────────────────────

const BASE_HEADERS = {
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Encoding': 'gzip, deflate, br',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache',
  'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

async function fetchText(url) {
  const res = await gotScraping(url, {
    headers: BASE_HEADERS,
    timeout: { request: FETCH_TIMEOUT_MS },
    responseType: 'buffer',
    retry: { limit: 2, methods: ['GET'] },
    throwHttpErrors: false,
  });

  if (res.statusCode !== 200) {
    throw new Error(`HTTP ${res.statusCode} for ${url}`);
  }

  // Decompress if gzipped (Amazon sitemaps are served gzipped)
  const isGzip =
    res.headers['content-encoding'] === 'gzip' ||
    url.endsWith('.gz');

  if (isGzip) {
    try {
      const decompressed = await gunzip(res.rawBody);
      return decompressed.toString('utf8');
    } catch {
      // Not actually gzipped despite the URL — return body as-is
      return res.body;
    }
  }

  return res.body;
}

// ── XML parsing — regex over <loc> tags (no XML parser dependency needed) ────

function extractLocs(xml) {
  const locs = [];
  const locRe = /<loc>\s*(https?:\/\/[^\s<]+)\s*<\/loc>/g;
  let m;
  while ((m = locRe.exec(xml)) !== null) {
    locs.push(m[1].trim());
  }
  return locs;
}

function extractAsinsFromSitemapXml(xml, categoryFilter = []) {
  const asins = new Set();
  const locs = extractLocs(xml);
  for (const loc of locs) {
    if (
      categoryFilter.length > 0 &&
      !categoryFilter.some((f) => loc.toLowerCase().includes(f))
    ) {
      continue;
    }
    const m = ASIN_FROM_URL.exec(loc);
    if (m && ASIN_REGEX.test(m[1])) {
      asins.add(m[1]);
    }
  }
  return [...asins];
}

// ── MongoDB bulk upsert ───────────────────────────────────────────────────────

/**
 * Batch-upsert product stubs. Uses $setOnInsert so existing products are
 * never overwritten — this is purely additive discovery.
 *
 * Returns { inserted, existing } counts.
 */
async function bulkUpsertStubs(db, asins, marketplaces) {
  if (asins.length === 0) return { inserted: 0, existing: 0 };

  let inserted = 0;
  let existing = 0;
  const now = new Date();

  for (let i = 0; i < asins.length; i += BATCH_SIZE) {
    const batch = asins.slice(i, i + BATCH_SIZE);
    const ops = batch.map((asin) => ({
      updateOne: {
        filter: { asin },
        update: {
          $setOnInsert: {
            asin,
            title: null,
            prices: marketplaces.map((mp) => ({
              marketplace: mp,
              basePrice: null,
              shippingPrice: null,
              totalPrice: null,
              availabilityStatus: null,
              needsHydration: true,
              lastChecked: null,
            })),
            catalogStatus: 'QUEUED_FOR_HYDRATION',
            sourceMethod: 'SITEMAP',
            createdAt: now,
            updatedAt: now,
          },
        },
        upsert: true,
      },
    }));

    const result = await db.collection('products').bulkWrite(ops, { ordered: false });
    inserted += result.upsertedCount;
    existing += (result.matchedCount + result.modifiedCount);
  }

  return { inserted, existing };
}

// ── Hydration enqueue — rate-capped, LOW priority ─────────────────────────────

async function enqueueNewStubs(db, enqueue, PRIORITY, asins, marketplaces, remainingCap) {
  if (remainingCap <= 0 || asins.length === 0) return 0;

  // Only enqueue ASINs that are genuinely new (no price data yet)
  const asinList = asins.slice(0, Math.ceil(remainingCap / marketplaces.length));

  const docs = await db
    .collection('products')
    .find(
      {
        asin: { $in: asinList },
        'prices.basePrice': null,
        'prices.lastChecked': null,
      },
      { projection: { asin: 1 } },
    )
    .limit(asinList.length)
    .toArray();

  let enqueued = 0;
  for (const { asin } of docs) {
    if (enqueued >= remainingCap) break;
    for (const marketplace of marketplaces) {
      if (enqueued >= remainingCap) break;
      await enqueue({
        type: 'hydrate',
        asin,
        marketplace,
        priority: PRIORITY.LOW,
        reason: 'sitemap_ingest',
      });
      enqueued++;
    }
  }
  return enqueued;
}

// ── Concurrent fetch helper ───────────────────────────────────────────────────

async function mapConcurrent(items, concurrency, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const settled = await Promise.allSettled(batch.map(fn));
    results.push(...settled);
  }
  return results;
}

// ── Per-marketplace ingest ────────────────────────────────────────────────────

async function ingestMarketplace(marketplace, {
  db, enqueue, PRIORITY, hydrationRemaining,
  fetchText: ft = fetchText,
  maxFiles: mf = MAX_FILES,
  dryRun: dr = DRY_RUN,
  categoryFilter: cf = SITEMAP_CATEGORY_FILTER,
}) {
  const domain = MARKETPLACE_DOMAINS[marketplace];
  const indexUrl = `https://${domain}/sitemap-br-sitemap_index.xml`;

  logger.info({ marketplace, indexUrl, maxFiles: mf, dryRun: dr },
    'Sitemap ingest: fetching index');

  let indexXml;
  try {
    indexXml = await ft(indexUrl);
  } catch (err) {
    logger.error({ marketplace, err: err.message }, 'Sitemap index fetch failed');
    return { marketplace, sitemapFiles: 0, rawAsins: 0, inserted: 0, existing: 0, enqueued: 0, error: err.message };
  }

  const sitemapUrls = extractLocs(indexXml).filter(
    (u) => u.includes('sitemap') && (u.endsWith('.xml') || u.endsWith('.xml.gz')),
  );

  if (sitemapUrls.length === 0) {
    logger.warn({ marketplace, indexUrl }, 'Sitemap index: no sitemap file URLs found');
    return { marketplace, sitemapFiles: 0, rawAsins: 0, inserted: 0, existing: 0, enqueued: 0 };
  }

  const filesToFetch = sitemapUrls.slice(0, mf);
  logger.info({ marketplace, totalSitemapFiles: sitemapUrls.length, fetching: filesToFetch.length },
    'Sitemap ingest: index parsed');

  // Fetch all sitemap files concurrently (bounded)
  let rawAsins = 0;
  const allAsins = new Set();

  const results = await mapConcurrent(filesToFetch, CONCURRENCY, async (url) => {
    try {
      const xml = await ft(url);
      const asins = extractAsinsFromSitemapXml(xml, cf);
      return { url, asins, ok: true };
    } catch (err) {
      logger.warn({ marketplace, url, err: err.message }, 'Sitemap file fetch failed (skipping)');
      return { url, asins: [], ok: false };
    }
  });

  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.ok) {
      for (const asin of r.value.asins) allAsins.add(asin);
      rawAsins += r.value.asins.length;
    }
  }

  const uniqueAsins = [...allAsins];
  logger.info({ marketplace, rawAsins, uniqueAsins: uniqueAsins.length },
    'Sitemap ingest: ASINs extracted');

  if (dr) {
    return { marketplace, sitemapFiles: filesToFetch.length, rawAsins, uniqueAsins: uniqueAsins.length, inserted: 0, existing: 0, enqueued: 0, dryRun: true };
  }

  const { inserted, existing } = await bulkUpsertStubs(db, uniqueAsins, CATALOG_MARKETPLACES);

  let enqueued = 0;
  if (inserted > 0 && hydrationRemaining > 0 && typeof enqueue === 'function') {
    enqueued = await enqueueNewStubs(
      db, enqueue, PRIORITY,
      uniqueAsins, CATALOG_MARKETPLACES,
      Math.min(inserted * CATALOG_MARKETPLACES.length, hydrationRemaining),
    );
  }

  logger.info({ marketplace, sitemapFiles: filesToFetch.length, rawAsins, uniqueAsins: uniqueAsins.length, inserted, existing, enqueued },
    'Sitemap ingest: marketplace complete');

  return { marketplace, sitemapFiles: filesToFetch.length, rawAsins, uniqueAsins: uniqueAsins.length, inserted, existing, enqueued };
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Run sitemap ingest for all (or one) marketplace.
 *
 * @param {Object} [opts]
 * @param {Object}   [opts.db]              — Mongo db handle (injected for tests)
 * @param {Function} [opts.enqueue]         — Queue enqueue fn (injected for tests)
 * @param {Object}   [opts.PRIORITY]        — Priority constants (injected for tests)
 * @param {string[]} [opts.marketplaces]    — Override marketplace list (tests)
 * @param {boolean}  [opts.dryRun]          — Override DRY_RUN env (tests)
 * @param {number}   [opts.maxFiles]        — Override MAX_FILES per marketplace (tests)
 * @returns {Promise<SitemapIngestSummary>}
 */
export async function runSitemapIngest(opts = {}) {
  const {
    db: injectedDb,
    enqueue: injectedEnqueue,
    PRIORITY: injectedPriority,
    marketplaces: injectedMarketplaces,
    dryRun = DRY_RUN,
    maxFiles = MAX_FILES,
    categoryFilter = SITEMAP_CATEGORY_FILTER,
    _fetchText: injectedFetchText,
  } = opts;

  // Lazy-load production deps only when not injected (allows unit tests to skip DB)
  let db = injectedDb;
  let enqueue = injectedEnqueue;
  let PRIORITY = injectedPriority;

  if (!dryRun && !db) {
    const { getDatabase } = await import('../db/connection.js');
    db = getDatabase();
  }
  if (!dryRun && !enqueue) {
    const mod = await import('../services/refreshQueue.js');
    enqueue = mod.enqueue;
    PRIORITY = mod.PRIORITY;
  }

  const marketplaces = injectedMarketplaces
    ?? (ONLY_MARKETPLACE ? [ONLY_MARKETPLACE] : [...CATALOG_MARKETPLACES]);

  const invalidMps = marketplaces.filter((m) => !MARKETPLACE_DOMAINS[m]);
  if (invalidMps.length) {
    throw new Error(`Unknown marketplace(s): ${invalidMps.join(', ')}`);
  }

  const startedAt = new Date();
  const summary = {
    startedAt: startedAt.toISOString(),
    dryRun,
    maxFiles,
    marketplaces,
    results: [],
    totals: { sitemapFiles: 0, rawAsins: 0, uniqueAsins: 0, inserted: 0, existing: 0, enqueued: 0 },
  };

  let hydrationRemaining = HYDRATION_CAP;

  for (const marketplace of marketplaces) {
    const result = await ingestMarketplace(marketplace, {
      db,
      enqueue,
      PRIORITY,
      hydrationRemaining,
      fetchText: injectedFetchText ?? fetchText,
      maxFiles,
      dryRun,
      categoryFilter,
    });
    summary.results.push(result);
    summary.totals.sitemapFiles += result.sitemapFiles ?? 0;
    summary.totals.rawAsins += result.rawAsins ?? 0;
    summary.totals.uniqueAsins += result.uniqueAsins ?? result.rawAsins ?? 0;
    summary.totals.inserted += result.inserted ?? 0;
    summary.totals.existing += result.existing ?? 0;
    summary.totals.enqueued += result.enqueued ?? 0;
    hydrationRemaining -= result.enqueued ?? 0;
  }

  summary.durationMs = Date.now() - startedAt.getTime();
  return summary;
}

// ── CLI entry ─────────────────────────────────────────────────────────────────

if (process.argv[1] && process.argv[1].endsWith('sitemap-ingest.js')) {
  import('../db/connection.js').then(async ({ connectDatabase, disconnectDatabase }) => {
    try {
      if (!DRY_RUN) await connectDatabase();
      const summary = await runSitemapIngest();
      logger.info(summary, 'Sitemap ingest complete');
      console.log('\n=== SITEMAP INGEST SUMMARY ===');
      console.log(`Dry run:        ${summary.dryRun}`);
      console.log(`Duration:       ${(summary.durationMs / 1000).toFixed(1)}s`);
      console.log(`Sitemap files:  ${summary.totals.sitemapFiles}`);
      console.log(`Raw ASINs seen: ${summary.totals.rawAsins.toLocaleString()}`);
      console.log(`Unique ASINs:   ${summary.totals.uniqueAsins.toLocaleString()}`);
      console.log(`New stubs:      ${summary.totals.inserted.toLocaleString()}`);
      console.log(`Already in DB:  ${summary.totals.existing.toLocaleString()}`);
      console.log(`Jobs enqueued:  ${summary.totals.enqueued.toLocaleString()}`);
      console.log('\nPer marketplace:');
      for (const r of summary.results) {
        const inserted = r.inserted ?? 0;
        const unique = r.uniqueAsins ?? r.rawAsins ?? 0;
        console.log(`  ${r.marketplace}: ${unique.toLocaleString()} unique ASINs, ${inserted.toLocaleString()} new stubs${r.error ? ` [ERROR: ${r.error}]` : ''}`);
      }
    } catch (err) {
      logger.error({ err: err.message }, 'Sitemap ingest failed');
      console.error('Sitemap ingest failed:', err.message);
      process.exit(1);
    } finally {
      if (!DRY_RUN) {
        try { await disconnectDatabase(); } catch { /* ignore */ }
      }
    }
  });
}
