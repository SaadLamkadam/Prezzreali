/**
 * Vercel Cron — catalog discovery crawler.
 *
 * Runs on Vercel's infrastructure (fresh IPs per invocation), avoiding the
 * per-IP rate limiting that blocks Railway/local runs against Amazon.
 *
 * Query params:
 *   marketplace  DE | IT | FR | ES  (default: DE)
 *   offset       integer seed offset (default: 0)
 *
 * Each invocation processes SEEDS_PER_RUN seeds concurrently and returns
 * { marketplace, offset, seeds, discovered, upserted, nextOffset, hasMore }.
 *
 * For the initial full-catalog sweep, call the endpoint in a loop advancing
 * offset by SEEDS_PER_RUN until hasMore is false. All four marketplaces can
 * run simultaneously — each Vercel invocation gets a separate IP.
 */

import * as cheerio from 'cheerio';
import { MongoClient } from 'mongodb';
import { CATALOG_SEEDS } from '../../backend/src/config/catalogSeeds.js';

const DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

const ACCEPT_LANG = {
  DE: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
  IT: 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
  FR: 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  ES: 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
};

const SEEDS_PER_RUN = 15;
const CONCURRENCY = 3;
const FETCH_TIMEOUT_MS = 20_000;

function buildHeaders(marketplace) {
  return {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': ACCEPT_LANG[marketplace],
    'Accept-Encoding': 'gzip, deflate, br',
    'sec-ch-ua': '"Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'upgrade-insecure-requests': '1',
  };
}

function extractAsins(html) {
  const $ = cheerio.load(html);
  const asins = new Set();
  $('[data-asin]').each((_, el) => {
    const asin = $(el).attr('data-asin');
    if (asin && /^[A-Z0-9]{10}$/.test(asin)) asins.add(asin);
  });
  $('a[href*="/dp/"]').each((_, el) => {
    const m = $(el).attr('href')?.match(/\/dp\/([A-Z0-9]{10})/);
    if (m) asins.add(m[1]);
  });
  return [...asins];
}

async function crawlSeed(marketplace, path) {
  const url = `https://${DOMAINS[marketplace]}${path}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: buildHeaders(marketplace),
    });
    clearTimeout(timer);
    if (res.status !== 200) return [];
    const text = await res.text();
    return extractAsins(text);
  } catch {
    clearTimeout(timer);
    return [];
  }
}

let _mongo = null;
async function getDb() {
  if (!_mongo) {
    _mongo = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: 3,
      serverSelectionTimeoutMS: 10_000,
    });
    await _mongo.connect();
  }
  return _mongo.db(process.env.MONGODB_DB || undefined);
}

async function fetchText(url, timeoutMs = 25_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'Accept-Encoding': 'gzip, deflate', 'User-Agent': 'Mozilla/5.0' },
    });
    return await r.text();
  } finally { clearTimeout(t); }
}

async function handleSitemapIngest(req, res, db, marketplace) {
  const stateKey = `sitemap:${marketplace}`;
  const domain = DOMAINS[marketplace].replace('www.', '');
  let state = await db.collection('crawl_state').findOne({ _id: stateKey });

  // Bootstrap: fetch the sitemap index and store child URLs
  if (!state?.childSitemaps?.length) {
    const indexUrl = `https://www.amazon.${domain}/sitemap-br-sitemap_index.xml`;
    let xml = '';
    try { xml = await fetchText(indexUrl); } catch { /* continue with empty */ }

    // Parse sitemap index — extract <loc> from each <sitemap> entry
    const locs = [];
    const re = /<sitemap>[\s\S]*?<loc>(https?:\/\/[^<]+)<\/loc>[\s\S]*?<\/sitemap>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
      const loc = m[1].trim();
      // Keep only product/category sitemaps, skip author/brand/review pages
      if (/sitemap-br-(electronics|computer|kitchen|beauty|sport|toy|baby|fashion|watch|pet|health|camera|automotive|garden|book|home|music|games|video)/i.test(loc)) {
        locs.push(loc);
      }
    }

    await db.collection('crawl_state').updateOne(
      { _id: stateKey },
      { $set: { childSitemaps: locs, childOffset: 0, updatedAt: new Date() } },
      { upsert: true }
    );
    state = await db.collection('crawl_state').findOne({ _id: stateKey });
  }

  const childSitemaps = state?.childSitemaps || [];
  const childOffset = state?.childOffset ?? 0;

  if (childOffset >= childSitemaps.length) {
    // Full cycle complete — reset for next run
    await db.collection('crawl_state').updateOne(
      { _id: stateKey },
      { $set: { childOffset: 0, updatedAt: new Date() } }
    );
    return res.json({ marketplace, mode: 'sitemap', status: 'cycle_complete', total: childSitemaps.length });
  }

  const childUrl = childSitemaps[childOffset];
  let xml = '';
  try { xml = await fetchText(childUrl); } catch { /* fall through */ }

  // Extract ASINs from <loc> URLs — match /dp/XXXXXXXXXX pattern
  const asinRe = /\/dp\/([A-Z0-9]{10})/g;
  const asins = new Set();
  let am;
  while ((am = asinRe.exec(xml)) !== null) asins.add(am[1]);

  let upserted = 0;
  for (const asin of asins) {
    const r = await db.collection('products').updateOne(
      { asin },
      {
        $setOnInsert: { asin, title: null, createdAt: new Date(), prices: [] },
        $addToSet: { discoveredIn: marketplace },
        $set: { updatedAt: new Date() },
      },
      { upsert: true }
    );
    if (r.upsertedCount) {
      upserted++;
      // Add price stub so Railway refresh worker can hydrate it
      await db.collection('products').updateOne(
        { asin, 'prices.marketplace': { $ne: marketplace } },
        {
          $push: {
            prices: {
              marketplace,
              basePrice: null, shippingPrice: null, totalPrice: null,
              availabilityStatus: null, needsHydration: true, lastChecked: null,
            },
          },
        }
      );
    }
  }

  await db.collection('crawl_state').updateOne(
    { _id: stateKey },
    { $set: { childOffset: childOffset + 1, updatedAt: new Date() } }
  );

  return res.json({
    marketplace, mode: 'sitemap',
    childUrl, childOffset,
    asinsFound: asins.size, upserted,
    remaining: childSitemaps.length - childOffset - 1,
  });
}

async function getCrawlOffset(db, marketplace) {
  const doc = await db.collection('crawl_state').findOne({ _id: `crawl:${marketplace}` });
  return typeof doc?.offset === 'number' ? doc.offset : 0;
}

async function setCrawlOffset(db, marketplace, offset, hasMore) {
  await db.collection('crawl_state').updateOne(
    { _id: `crawl:${marketplace}` },
    { $set: { offset, hasMore, updatedAt: new Date() } },
    { upsert: true }
  );
}

export default async function handler(req, res) {
  try {
    return await _handler(req, res);
  } catch (err) {
    console.error('crawl handler fatal:', err);
    return res.status(500).json({ error: err.message, stack: err.stack?.split('\n')[0] });
  }
}

async function _handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { marketplace = 'DE' } = req.query;
  if (!DOMAINS[marketplace]) {
    return res.status(400).json({ error: 'Invalid marketplace' });
  }
  if (req.query.mode === 'sitemap') {
    const db = await getDb();
    return handleSitemapIngest(req, res, db, marketplace);
  }
  const db = await getDb();
  // Manual offset param overrides persisted state (useful for resets/debugging)
  const start = req.query.offset !== undefined
    ? Math.max(0, parseInt(String(req.query.offset), 10) || 0)
    : await getCrawlOffset(db, marketplace);

  const allSeeds = CATALOG_SEEDS[marketplace] || [];
  const slice = allSeeds.slice(start, start + SEEDS_PER_RUN);

  if (!slice.length) {
    return res.json({
      marketplace,
      offset: start,
      seeds: 0,
      discovered: 0,
      upserted: 0,
      nextOffset: start,
      hasMore: false,
    });
  }

  let discovered = 0;
  let upserted = 0;

  for (let i = 0; i < slice.length; i += CONCURRENCY) {
    const batch = slice.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map((path) => crawlSeed(marketplace, path))
    );
    const asins = results
      .filter((r) => r.status === 'fulfilled')
      .flatMap((r) => r.value);

    discovered += asins.length;

    for (const asin of asins) {
      const r = await db.collection('products').updateOne(
        { asin },
        {
          $setOnInsert: {
            asin,
            title: null,
            createdAt: new Date(),
            prices: [],
          },
          $addToSet: { discoveredIn: marketplace },
          $set: { updatedAt: new Date() },
        },
        { upsert: true }
      );
      if (r.upsertedCount) {
        upserted++;
        // Add price stub so the Railway refresh worker picks this up for hydration.
        await db.collection('products').updateOne(
          { asin, 'prices.marketplace': { $ne: marketplace } },
          {
            $push: {
              prices: {
                marketplace,
                basePrice: null,
                shippingPrice: null,
                totalPrice: null,
                availabilityStatus: null,
                needsHydration: true,
                lastChecked: null,
              },
            },
          }
        );
      }
    }
  }

  const nextOffset = start + SEEDS_PER_RUN;
  const total = allSeeds.length;
  const hasMore = nextOffset < total;

  await setCrawlOffset(db, marketplace, hasMore ? nextOffset : 0, hasMore);

  return res.json({
    marketplace,
    offset: start,
    seeds: slice.length,
    discovered,
    upserted,
    nextOffset,
    hasMore,
    total,
    db: db.databaseName,
  });
}
