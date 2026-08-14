/**
 * Catalog crawler — discovers ASINs from Amazon category/bestseller pages and
 * feeds them to the refresh queue.
 *
 * Daily run discovers new products. Hourly sweep re-enqueues stale products.
 * Both are decoupled from the refresh worker, which continuously drains the queue.
 * Search-miss crawler uses user search queries that returned zero results to
 * find products we're missing from our catalog.
 */

import * as cheerio from 'cheerio';
import { gotScraping } from 'got-scraping';
import { getMaltaClient as _getMaltaClient } from '../services/amazonSession.js';
import { getDatabase as _getDatabase } from '../db/connection.js';
import { enqueue as _enqueue } from '../services/refreshQueue.js';
import { searchAllMarketplaces as _searchAllMarketplaces, parseSearchCards } from '../services/amazonSearch.js';
import { isPricePlausible } from '../services/productHydrator.js';
import { inferCategory } from '../utils/inferCategory.js';
import { CATALOG_SEEDS as _CATALOG_SEEDS } from '../config/catalogSeeds.js';
import { logger } from '../utils/logger.js';
import { humanSleep } from '../utils/timing.js';
import { TIER_FRESH_MS } from '../services/freshnessPolicy.js';

// Locale-appropriate Accept-Language headers per marketplace domain.
// Amazon's bot detection scores Accept-Language match against domain.
const MARKETPLACE_ACCEPT_LANGUAGE = {
  DE: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
  IT: 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
  FR: 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  ES: 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
};

// Warmup state — one Promise per marketplace so concurrent callers share the
// single warmup request rather than each firing their own.
const _warmupDone = new Map();


// Direct HTTP client for catalog DISCOVERY using Node 18+ native fetch.
// gotScraping's TLS fingerprint triggers Amazon's bm-verify bot challenge;
// native fetch uses the platform TLS stack and bypasses it.
//
// Warmup: one homepage request per marketplace session primes Amazon's IP
// tracking. Subsequent search requests return real results even if the warmup
// itself returns 202. The warmup is cached so it fires once, not per page.
async function getDirectClient(marketplace) {
  const lang = MARKETPLACE_ACCEPT_LANGUAGE[marketplace] || 'en-US,en;q=0.9';
  const domain = MARKETPLACE_DOMAINS[marketplace];
  const baseHeaders = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': lang,
    'Accept-Encoding': 'gzip, deflate, br',
    'sec-ch-ua': '"Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'upgrade-insecure-requests': '1',
  };

  if (!_warmupDone.has(marketplace)) {
    const warmup = (async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      try {
        await fetch(`https://${domain}`, { signal: ctrl.signal, headers: baseHeaders });
        logger.debug({ marketplace }, 'Session warmup complete');
      } catch (_) {
        // non-fatal — proceed without warmup
      } finally {
        clearTimeout(t);
      }
    })();
    _warmupDone.set(marketplace, warmup);
  }

  await _warmupDone.get(marketplace);

  const client = {
    get: async (url, _opts) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22_000);
      try {
        const res = await fetch(url, { signal: controller.signal, headers: baseHeaders });
        const data = await res.text();
        return { status: res.status, data };
      } finally {
        clearTimeout(timer);
      }
    },
  };
  return { client, maltaContextConfirmed: false };
}

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// Extract every ASIN from a search results or bestseller page.
// Handles two patterns: data-asin attributes and /dp/ hrefs.
function extractAsinsFromPage($) {
  const asins = new Set();

  // Search result cards and grid items
  $('[data-asin]').each((_, el) => {
    const asin = $(el).attr('data-asin');
    if (asin && /^[A-Z0-9]{10}$/.test(asin)) {
      asins.add(asin);
    }
  });

  // Fallback: extract from product links
  $('a[href*="/dp/"]').each((_, el) => {
    const match = $(el).attr('href')?.match(/\/dp\/([A-Z0-9]{10})/);
    if (match) {
      asins.add(match[1]);
    }
  });

  return [...asins];
}

// Crawl one seed URL (one page) and return discovered ASINs.
// getMaltaClient is injected for testability.
async function crawlSeedPage(marketplace, path, getMaltaClient) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  const url = `https://${host}${path}`;

  try {
    const { client } = await getMaltaClient(marketplace);
    const res = await client.get(url, { validateStatus: () => true });

    if (res.status !== 200) {
      logger.warn({ marketplace, url, status: res.status }, 'Seed page fetch failed');
      return [];
    }

    const $ = cheerio.load(res.data);
    // Price-on-discovery: harvest each card's base price/title/image from the
    // listing we already fetched (≈48 priced products per page) instead of
    // discovering bare ASINs and hydrating each PDP separately. Fall back to
    // ASIN-only for pages whose markup parseSearchCards doesn't recognise
    // (some bestseller/new-release layouts).
    const cards = parseSearchCards($);
    if (cards.length > 0) {
      logger.debug({ marketplace, path, cards: cards.length, priced: cards.filter((c) => c.basePrice != null).length }, 'Seed page crawled (cards)');
      return cards;
    }
    const asins = extractAsinsFromPage($);
    logger.debug({ marketplace, path, count: asins.length }, 'Seed page crawled (asins only)');
    return asins.map((asin) => ({ asin }));
  } catch (err) {
    logger.warn({ marketplace, url, err: err.message }, 'Seed page crawl error');
    return [];
  }
}

// Whether a seed path is a pageable search query (vs. a bestseller/new-release
// page that uses Amazon's own pagination controls and is not worth deep-crawling).
function isSearchSeed(path) {
  return path.includes('/s?k=');
}

// Crawl a seed URL across pages 1 to CATALOG_MAX_PAGES (default: 10).
// Each page yields ~48 unique ASINs. Pages beyond 5 surface long-tail SKUs.
// Set CATALOG_MAX_PAGES env var to tune (default 10, max 10, set 2 for conservative).
// Non-search seeds (bestsellers, new-releases) are crawled once only.
const CATALOG_MAX_PAGES = Math.min(10, Math.max(1, parseInt(process.env.CATALOG_MAX_PAGES || '10', 10)));

async function crawlSeedAllPages(marketplace, path, getMaltaClient) {
  const page1 = await crawlSeedPage(marketplace, path, getMaltaClient);

  if (!isSearchSeed(path) || page1.length === 0) return page1;

  const sep = path.includes('?') ? '&' : '?';
  // Dedupe by ASIN across pages, preferring the card that carries a price.
  const byAsin = new Map();
  const add = (card) => {
    const prev = byAsin.get(card.asin);
    if (!prev || (prev.basePrice == null && card.basePrice != null)) byAsin.set(card.asin, card);
  };
  page1.forEach(add);

  for (let page = 2; page <= CATALOG_MAX_PAGES; page++) {
    // Randomised polite pause between pages to avoid fingerprinting.
    await humanSleep(800 + Math.random() * 600);

    const pageCards = await crawlSeedPage(marketplace, `${path}${sep}page=${page}`, getMaltaClient);
    if (pageCards.length === 0) break;

    const sizeBefore = byAsin.size;
    pageCards.forEach(add);

    // If <10% new ASINs on page, stop — further pages will be even more duplicate.
    const newOnPage = byAsin.size - sizeBefore;
    if (newOnPage < pageCards.length * 0.1) break;
  }

  return [...byAsin.values()];
}

// Upsert a product stub — only creates if not exists, never overwrites data.
async function upsertProductStub(db, asin, marketplace) {
  await db.collection('products').updateOne(
    { asin },
    {
      $setOnInsert: {
        asin,
        title: null,
        createdAt: new Date(),
        prices: [],
      },
      $addToSet: {
        discoveredIn: marketplace,
      },
      $set: { updatedAt: new Date() },
    },
    { upsert: true }
  );

  // Ensure price row stubs exist for ALL 4 marketplaces.
  // Amazon EU ASINs are global — if it exists on DE it may exist on IT/FR/ES.
  // The hydrator will resolve availability per-marketplace; we just need the stub.
  const existingProduct = await db.collection('products').findOne(
    { asin },
    { projection: { 'prices.marketplace': 1 } }
  );
  const existingMarketplaces = new Set(
    (existingProduct?.prices || []).map(p => p.marketplace)
  );
  const missingMarketplaces = ['DE', 'IT', 'FR', 'ES'].filter(
    mp => !existingMarketplaces.has(mp)
  );
  if (missingMarketplaces.length > 0) {
    await db.collection('products').updateOne(
      { asin },
      {
        $push: {
          prices: {
            $each: missingMarketplaces.map(mp => ({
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
      }
    );
  }
}

/**
 * Price-on-discovery: write a listing card's base price (and backfill title/
 * image when missing) straight into the product's marketplace row. The listing
 * price IS the V1 base price, so this skips the slow per-PDP hydration for the
 * common case. Guarded by isPricePlausible; no Malta/shipping work (not shown in
 * V1). Returns true when a price was written.
 */
async function writeListingPrice(db, card, marketplace) {
  const bp = card.basePrice;
  if (typeof bp !== 'number' || !isPricePlausible(bp)) return false;
  const asin = card.asin.toUpperCase();

  const row = {
    marketplace,
    basePrice: bp,
    shippingPrice: null,
    totalPrice: null,
    currency: card.currency || '€',
    availabilityStatus: 'available',
    deliveryEstimate: null,
    needsHydration: false,
    source: 'catalog-listing',
    basePriceSource: 'listing',
    verificationTier: 'listing',
    lastChecked: new Date(),
  };

  const res = await db.collection('products').updateOne(
    { asin, 'prices.marketplace': marketplace },
    { $set: { 'prices.$': row, updatedAt: new Date() } }
  );
  if (res.matchedCount === 0) {
    await db.collection('products').updateOne(
      { asin },
      { $push: { prices: row }, $set: { updatedAt: new Date() } }
    );
  }

  // Backfill a real title/image only when the product is still a bare shell —
  // never clobber an existing canonical title (this also un-breaks the 75k
  // untitled products that were poisoning the sitemap).
  const set = {};
  if (card.title) { set.title = card.title; set.canonicalTitle = card.title; }
  if (card.image) set.canonicalImage = card.image;
  if (Object.keys(set).length > 0) {
    await db.collection('products').updateOne(
      { asin, $or: [{ canonicalTitle: { $in: [null, ''] } }, { canonicalTitle: { $exists: false } }] },
      { $set: set }
    );
  }

  // Categorize on discovery: set a category whenever we can infer one and the
  // product is still uncategorized (or stuck on the generic 'Electronics'), so
  // price-on-discovery products don't pile up needing a separate backfill pass.
  const inferred = card.title && inferCategory(card.title);
  if (inferred) {
    await db.collection('products').updateOne(
      { asin, $or: [{ category: { $in: [null, '', 'unknown', 'Electronics'] } }, { category: { $exists: false } }] },
      { $set: { category: inferred, categorySource: 'title-infer' } }
    );
  }
  return true;
}

/**
 * Build/refresh the catalog by crawling seed pages and enqueuing hydration jobs.
 *
 * Dependencies are taken as opts so tests can substitute them. In production
 * we default to the real service imports.
 *
 * @param {Object} options
 * @param {string} [options.onlyMarketplace] - Crawl only one marketplace (default: all)
 * @param {Function} [options.getMaltaClient] - Injectable for tests
 * @param {Function} [options.getDatabase] - Injectable for tests
 * @param {Function} [options.enqueue] - Injectable for tests
 * @param {Object} [options.CATALOG_SEEDS] - Injectable for tests
 * @returns {Object} { totalDiscovered, totalNew }
 */
export async function buildCatalog({
  onlyMarketplace = null,
  getMaltaClient = getDirectClient,
  getDatabase = _getDatabase,
  enqueue = _enqueue,
  CATALOG_SEEDS = _CATALOG_SEEDS,
  loadCategorySeeds: loadCategorySeedsFn = null,
} = {}) {
  const db = getDatabase();
  const marketplaces = onlyMarketplace
    ? [onlyMarketplace]
    : Object.keys(CATALOG_SEEDS);

  logger.info({ marketplaces, seedCounts: Object.fromEntries(marketplaces.map(m => [m, (CATALOG_SEEDS[m]||[]).length])) }, 'Catalog build started');

  // Lazy-import to avoid circular deps; injectable for tests.
  const { loadCategorySeeds } = loadCategorySeedsFn
    ? { loadCategorySeeds: loadCategorySeedsFn }
    : await import('../services/categoryTreeCrawler.js');

  let totalDiscovered = 0;
  let totalNew = 0;

  for (const marketplace of marketplaces) {
    const staticSeeds = CATALOG_SEEDS[marketplace] || [];
    let dynamicSeeds = [];
    try {
      dynamicSeeds = await loadCategorySeeds(marketplace, getDatabase);
    } catch (err) {
      logger.warn({ marketplace, err: err.message }, 'loadCategorySeeds failed — using static only');
    }
    const seeds = [...new Set([...staticSeeds, ...dynamicSeeds])];

    // Crawl seeds concurrently. 3 concurrent fetches keeps throughput up while
    // staying below Amazon's per-session WAF threshold. Each search seed also
    // fetches page 2 (inside crawlSeedAllPages) for ~2× more unique ASINs.
    const SEED_CONCURRENCY = 3;
    for (let i = 0; i < seeds.length; i += SEED_CONCURRENCY) {
      const batch = seeds.slice(i, i + SEED_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map((path) => crawlSeedAllPages(marketplace, path, getMaltaClient))
      );

      const cards = results
        .filter((r) => r.status === 'fulfilled')
        .flatMap((r) => r.value);

      totalDiscovered += cards.length;

      // Upsert stubs, price-on-discovery from the listing card, and only
      // enqueue a (slow) PDP hydration when the card carried NO price.
      for (const card of cards) {
        const asin = card.asin;
        const before = await db.collection('products').findOne({ asin });
        await upsertProductStub(db, asin, marketplace);

        // Listing price = V1 base price. Write it now (≈48 per page fetch).
        const priced = await writeListingPrice(db, card, marketplace).catch((err) => {
          logger.warn({ asin, marketplace, err: err?.message }, 'writeListingPrice failed');
          return false;
        });
        if (!before) totalNew++;
        if (priced) continue; // have the price — skip the expensive PDP hydration

        // No listing price (or implausible): fall back to PDP hydration if stale.
        const existingRow = before?.prices?.find((p) => p.marketplace === marketplace);
        const ageMs = existingRow?.lastChecked
          ? Date.now() - new Date(existingRow.lastChecked).getTime()
          : Infinity;
        if (ageMs > 60 * 60_000) {
          await enqueue({
            type: 'hydrate',
            asin: asin.toUpperCase(),
            marketplace,
            priority: 10, // LOW — background discovery, no user urgency
            reason: 'catalog_seed_refresh',
          });
        }
      }

      if (totalDiscovered % 500 < 3 * 48) {
        logger.info({ marketplace, totalDiscovered, totalNew }, 'Catalog build progress');
      }

      // Increment crawlCount so loadCategorySeeds rotates least-recently-crawled first.
      for (const path of batch) {
        for (const mp of [marketplace]) {
          await db.collection('catalog_category_seeds').updateOne(
            { _id: `${mp}:${path}` },
            { $inc: { crawlCount: 1 }, $set: { lastCrawledAt: new Date() } }
          );
        }
      }

      // Polite delay between seed batches — avoid hammering Amazon.
      await humanSleep(1500);
    }
  }

  logger.info({ totalDiscovered, totalNew }, 'Catalog build complete');
  return { totalDiscovered, totalNew };
}

/**
 * Discover products from trending user search misses. Reads queries that
 * returned zero results from the search_misses collection, scrapes those
 * queries across all marketplaces, and enqueues discovered ASINs.
 *
 * This closes the catalog feedback loop: users searching for products we
 * don't have tells us exactly what to crawl. Over time, trending misses
 * become permanent seeds.
 *
 * Dependencies are taken as opts so tests can substitute them. In production
 * we default to the real service imports.
 *
 * @param {Object} options
 * @param {number} [options.topN] - Number of trending misses to scrape (default: 20)
 * @param {Function} [options.getDatabase] - Injectable for tests
 * @param {Function} [options.enqueue] - Injectable for tests
 * @param {Function} [options.searchAllMarketplaces] - Injectable for tests
 * @returns {Object} { totalDiscovered, totalNew }
 */
export async function buildCatalogFromSearchMisses({
  topN = 20,
  getDatabase = _getDatabase,
  enqueue = _enqueue,
  searchAllMarketplaces = _searchAllMarketplaces,
} = {}) {
  const db = getDatabase();

  // Fetch the top trending search misses from the last 30 days.
  // missCount tracks how many times a query returned zero results;
  // this tells us how valuable it is to crawl.
  const misses = await db
    .collection('search_misses')
    .find({})
    .sort({ missCount: -1, lastMissedAt: -1 })
    .limit(topN)
    .toArray();

  if (misses.length === 0) {
    logger.debug('No search misses to crawl');
    return { totalDiscovered: 0, totalNew: 0 };
  }

  let totalDiscovered = 0;
  let totalNew = 0;

  for (const miss of misses) {
    const query = miss.query;
    logger.debug({ query, missCount: miss.missCount }, 'Crawling search miss');

    try {
      // Scrape the query across all marketplaces (same pipeline as user search).
      // Returns cards grouped by ASIN so we see actual discovered products.
      const { cards } = await searchAllMarketplaces(query, {
        marketplaces: ['DE', 'IT', 'FR', 'ES'],
      });

      if (!cards || cards.length === 0) {
        logger.debug({ query }, 'Search miss crawl returned no results');
        continue;
      }

      // Extract unique ASINs from the cards.
      const asins = [...new Set(cards.map((c) => c.asin).filter(Boolean))];
      totalDiscovered += asins.length;

      // Upsert product stubs and enqueue hydration for each discovered ASIN.
      for (const asin of asins) {
        const before = await db.collection('products').findOne({ asin });

        // Upsert stub — only creates if not exists.
        for (const marketplace of ['DE', 'IT', 'FR', 'ES']) {
          await upsertProductStub(db, asin, marketplace);
        }

        // Check if this is a new ASIN or stale.
        if (!before) {
          totalNew += 1;
        }

        // Always enqueue hydration — these are products users searched for
        // and we're only discovering them now, so freshness is critical.
        for (const marketplace of ['DE', 'IT', 'FR', 'ES']) {
          await enqueue({
            type: 'hydrate',
            asin: asin.toUpperCase(),
            marketplace,
            priority: 8, // NORMAL — user-derived but background process
            reason: 'search_miss_discovery',
          });
        }
      }

      // Feed successful query terms back as permanent search seeds so future
      // crawl runs pick them up without user re-triggering the miss.
      if (asins.length > 0) {
        const broadTerm = query.trim().split(/\s+/).slice(0, 2).join('+').toLowerCase();
        const path = `/s?k=${broadTerm}`;
        // Use the marketplace that returned the most cards.
        const mpCounts = {};
        for (const c of cards) {
          if (c.marketplace) mpCounts[c.marketplace] = (mpCounts[c.marketplace] || 0) + 1;
        }
        const bestMarketplace = Object.keys(mpCounts).sort((a, b) => mpCounts[b] - mpCounts[a])[0] || 'DE';
        const seedId = `${bestMarketplace}:${path}`;
        try {
          await db.collection('catalog_category_seeds').updateOne(
            { _id: seedId },
            {
              $set: { marketplace: bestMarketplace, path, source: 'search_miss', updatedAt: new Date() },
              $setOnInsert: { firstSeenAt: new Date(), crawlCount: 0 },
            },
            { upsert: true }
          );
        } catch (seedErr) {
          logger.warn({ seedId, err: seedErr.message }, 'Failed to upsert search_miss seed (non-fatal)');
        }
      }

      logger.info(
        { query, missCount: miss.missCount, discovered: asins.length },
        'Search miss crawl complete'
      );
    } catch (err) {
      logger.warn({ query, err: err.message }, 'Search miss crawl failed');
    }
  }

  logger.info(
    { topN, crawled: misses.length, totalDiscovered, totalNew },
    'Catalog build from search misses complete'
  );
  return { totalDiscovered, totalNew };
}

/**
 * Hourly re-hydration sweep — enqueue stale products for one or all marketplaces.
 * Finds price rows that haven't been checked in the last 60 minutes and enqueues them.
 *
 * Dependencies are taken as opts so tests can substitute them. In production
 * we default to the real service imports.
 *
 * @param {Object} [options]
 * @param {string} [options.onlyMarketplace] - Restrict sweep to one marketplace (default: all)
 * @param {Function} [options.getDatabase] - Injectable for tests
 * @param {Function} [options.enqueue] - Injectable for tests
 * @returns {number} Count of jobs enqueued
 */
export async function enqueueStaleProducts({
  onlyMarketplace = null,
  limit = Number(process.env.STALE_SWEEP_LIMIT) || 800,
  getDatabase = _getDatabase,
  enqueue = _enqueue,
} = {}) {
  const db = getDatabase();
  const hotCutoff = new Date(Date.now() - TIER_FRESH_MS.HOT);
  const warmCutoff = new Date(Date.now() - TIER_FRESH_MS.WARM);
  const coldCutoff = new Date(Date.now() - TIER_FRESH_MS.COLD);

  // Only sweep DISPLAYABLE products: titled AND already carrying a real price.
  // The catalog has ~90k bare shells (no title/price) that PDP hydration can't
  // reliably resolve — enqueueing them flooded the queue to 281k pending and
  // buried the prices users actually see (2026-06-11). Refresh what's shown.
  const staleMatch = {
    catalogStatus: { $ne: 'SUSPENDED' },
    canonicalTitle: { $type: 'string', $ne: '' },
    'prices.basePrice': { $gt: 0 },
    $or: [
      // hotCutoff is the most permissive bound (most recent time), so matching
      // against it ensures we capture all potentially stale rows for the unwind phase
      { 'prices.lastChecked': { $lt: hotCutoff } },
      { 'prices.lastChecked': null },
      { 'prices.needsHydration': true },
    ],
  };
  if (onlyMarketplace) {
    staleMatch['prices.marketplace'] = onlyMarketplace;
  }

  // Bounded, oldest-first: refresh the most-stale displayable rows each run so
  // the queue can never run away again. Nulls sort first (never-checked).
  const staleProducts = await db.collection('products').aggregate([
    { $match: staleMatch },
    { $unwind: '$prices' },
    {
      $match: {
        'prices.basePrice': { $gt: 0 },
        ...(onlyMarketplace ? { 'prices.marketplace': onlyMarketplace } : {}),
        $or: [
          { $and: [{ tier: 'HOT' }, { 'prices.lastChecked': { $lt: hotCutoff } }] },
          { $and: [{ tier: 'WARM' }, { 'prices.lastChecked': { $lt: warmCutoff } }] },
          { $and: [{ $or: [{ tier: 'COLD' }, { tier: { $exists: false } }] }, { 'prices.lastChecked': { $lt: coldCutoff } }] },
          { 'prices.lastChecked': null },
          { 'prices.needsHydration': true },
        ],
      },
    },
    { $sort: { 'prices.lastChecked': 1 } },
    { $limit: limit },
    {
      $project: {
        asin: 1,
        marketplace: '$prices.marketplace',
        lastChecked: '$prices.lastChecked',
      },
    },
  ], { allowDiskUse: true }).toArray();

  let enqueued = 0;
  for (const { asin, marketplace } of staleProducts) {
    // Skip if shipping_cache has a warm confirmed Malta result for this row.
    // Avoids re-scraping ASINs we confirmed hours ago, saving scrape budget.
    const cacheHit = await db.collection('shipping_cache').findOne({
      asin: asin.toUpperCase(),
      marketplace,
      shippingOutcome: 'ok',
      maltaContextConfirmed: true,
      expiresAt: { $gt: new Date() },
    });
    if (cacheHit) continue;

    await enqueue({
      type: 'hydrate',
      asin,
      marketplace,
      priority: 10, // LOW — background refresh, not user-urgent
      reason: 'hourly_stale_sweep',
    });
    enqueued++;
  }

  if (enqueued > 0) {
    logger.info({ enqueued }, 'Stale products enqueued for refresh');
  }
  return enqueued;
}

/**
 * ASIN expansion via "customers also viewed" and "frequently bought together".
 * Takes a seed ASIN set, fetches their product pages, extracts
 * cross-sell ASINs from recommendation carousels, upserts stubs,
 * and enqueues hydration.
 *
 * @param {Object} opts
 * @param {string[]} opts.seedAsins  ASINs to expand from (max 50 per call)
 * @param {string} [opts.marketplace='DE']
 * @param {Function} [opts.getMaltaClient]
 * @param {Function} [opts.getDatabase]
 * @param {Function} [opts.enqueue]
 * @returns {Promise<{discovered: number, new: number}>}
 */
export async function expandFromRelated({
  seedAsins = [],
  marketplace = 'DE',
  getMaltaClient = getDirectClient,
  getDatabase: getDb = _getDatabase,
  enqueue: enqueueFn = _enqueue,
} = {}) {
  if (seedAsins.length === 0) return { discovered: 0, new: 0 };

  const db = getDb();
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return { discovered: 0, new: 0 };

  let discovered = 0;
  let newCount = 0;

  // Cap to avoid runaway — 50 seed ASINs × ~15 related = ~750 new ASINs per call
  const seeds = seedAsins.slice(0, 50);

  for (const asin of seeds) {
    try {
      const url = `https://${host}/dp/${asin}`;
      const { client } = await getMaltaClient(marketplace);
      const res = await client.get(url, { validateStatus: () => true });
      if (res.status !== 200) continue;

      const $ = cheerio.load(res.data);
      const relatedAsins = new Set();

      const carouselSelectors = [
        '[data-a-carousel-options*="asin"]',
        '[data-asin]',
        'li[data-asin]',
        '.p13n-asin',
        '[data-component-type="s-product-image"] a[href*="/dp/"]',
        'a[href*="/dp/"][class*="s-no-outline"]',
        '#similarities_feature_div a[href*="/dp/"]',
        '#purchase-sims-feature a[href*="/dp/"]',
        '#session-sims-feature a[href*="/dp/"]',
        '#viewed-symphony-collection a[href*="/dp/"]',
      ];

      for (const sel of carouselSelectors) {
        $(sel).each((_, el) => {
          const dataAsin = $(el).attr('data-asin');
          if (dataAsin && /^[A-Z0-9]{10}$/.test(dataAsin) && dataAsin !== asin) {
            relatedAsins.add(dataAsin);
          }
          const href = $(el).attr('href') || '';
          const m = href.match(/\/dp\/([A-Z0-9]{10})/);
          if (m && m[1] !== asin) relatedAsins.add(m[1]);
        });
      }

      discovered += relatedAsins.size;

      for (const relAsin of relatedAsins) {
        const before = await db.collection('products').findOne({ asin: relAsin });
        await upsertProductStub(db, relAsin, marketplace);
        if (!before) {
          newCount++;
          for (const mp of ['DE', 'IT', 'FR', 'ES']) {
            await enqueueFn({
              type: 'hydrate',
              asin: relAsin,
              marketplace: mp,
              priority: 10, // LOW — background discovery
              reason: 'related_expansion',
            });
          }
        }
      }

      await humanSleep(600 + Math.random() * 400);
    } catch (err) {
      logger.warn({ asin, marketplace, err: err?.message }, 'Related expansion failed for ASIN');
    }
  }

  logger.info({ seeds: seeds.length, discovered, new: newCount, marketplace }, 'expandFromRelated complete');
  return { discovered, new: newCount };
}
