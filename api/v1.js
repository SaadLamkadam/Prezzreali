import * as cheerio from 'cheerio';
import { CATALOG_SNAPSHOT, SNAPSHOT_UPDATED_AT } from './_catalogSnapshot.js';

const DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

const ACCEPT_LANG = {
  DE: 'de-DE,de;q=0.9,en;q=0.8',
  IT: 'it-IT,it;q=0.9,en;q=0.8',
  FR: 'fr-FR,fr;q=0.9,en;q=0.8',
  ES: 'es-ES,es;q=0.9,en;q=0.8',
};

const HOT_QUERIES = [
  'AirPods Pro',
  'PlayStation 5',
  'Dyson V15',
  'Samsung S24',
  'Nespresso Vertuo',
  'Kindle Paperwhite',
  'Garmin Forerunner',
  'Sony WH-1000XM5',
  'LEGO Star Wars',
  'MacBook Air',
];

const BATTERY_PRODUCT_RE = /\b(aa|aaa|9v|cr2032|alkaline|lithium)\b.*\bbatter(y|ies)\b/i;
const BATTERY_QUERY_RE = /\bbatter(y|ies)\b/i;

const CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map();
const productCache = new Map();

function parseEur(raw) {
  if (!raw) return null;
  const cleaned = String(raw).replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;
  let norm = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    norm = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    norm = parts[1] && parts[1].length <= 2 ? `${parts[0]}.${parts[1]}` : cleaned.replace(/,/g, '');
  }
  const n = Number.parseFloat(norm);
  return Number.isFinite(n) && n >= 0.5 && n <= 20000 ? Math.round(n * 100) / 100 : null;
}

export function detectCondition(title) {
  const lower = String(title || '').toLowerCase();
  if (/(refurbished|reconditioned|ricondizionato|reconditionn[eé]|reacondicionado|general[üu]berholt)/i.test(lower)) return 'refurbished';
  if (/(renewed|erneuert|rinnovato|renouvel[eé]|renovado)/i.test(lower)) return 'renewed';
  if (/(open[\s-]?box|warehouse\s+deals|seconda\s+mano)/i.test(lower)) return 'open-box';
  if (/\b(pre[\s-]?owned|second[\s-]?hand|used|usato|usado|occasion|gebraucht)\b/i.test(lower)) return 'used';
  return 'new';
}

function buildMarketplaceLinks(q, marketplaces) {
  return marketplaces.map((mp) => {
    const tag = process.env[`AMAZON_AFFILIATE_TAG_${mp}`] || '';
    const base = `https://${DOMAINS[mp]}/s?k=${encodeURIComponent(q)}`;
    return {
      marketplace: mp,
      url: tag ? `${base}&tag=${encodeURIComponent(tag)}` : base,
      hasAffiliateTag: Boolean(tag),
    };
  });
}

function searchSnapshot(q, marketplaces, limit) {
  const tokens = q.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
  const matches = CATALOG_SNAPSHOT.filter((p) => {
    const hay = `${p.canonicalTitle} ${p.sourceQuery || ''} ${p.category || ''}`.toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });
  const list = (matches.length ? matches : []).slice(0, limit).map((p) => ({
    ...p,
    prices: p.prices.filter((pr) => marketplaces.includes(pr.marketplace)),
  }));
  return list.filter((p) => p.prices.length > 0);
}

async function fetchLiveMarketplace(mp, query) {
  const url = `https://${DOMAINS[mp]}/s?k=${encodeURIComponent(query)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': ACCEPT_LANG[mp],
      },
    });
    if (!r.ok) return { mp, items: [], failed: true };
    const html = await r.text();
    const $ = cheerio.load(html);
    const items = [];
    $('[data-asin][data-component-type="s-search-result"]').each((_, el) => {
      if (items.length >= 6) return;
      const asin = ($(el).attr('data-asin') || '').trim();
      if (!/^[A-Z0-9]{10}$/.test(asin)) return;
      const title = $(el).find('h2').text().trim();
      if (!title || title.length < 6) return;
      const priceText = $(el).find('.a-price .a-offscreen').first().text().trim();
      const basePrice = parseEur(priceText);
      const img = $(el).find('img.s-image').first().attr('src') || '';
      if (!basePrice) return;
      items.push({ asin, title, basePrice, img, mp });
    });
    return { mp, items, failed: false };
  } catch {
    return { mp, items: [], failed: true };
  } finally {
    clearTimeout(timer);
  }
}

async function liveSearch(q, marketplaces, limit) {
  const key = `${q.toLowerCase()}::${marketplaces.join(',')}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.payload, mode: 'scraped-cached', cacheAgeSeconds: Math.round((Date.now() - cached.at) / 1000) };
  }

  const nowIso = new Date().toISOString();
  const snapProducts = searchSnapshot(q, marketplaces, limit);
  const storeResults = await Promise.all(marketplaces.map((mp) => fetchLiveMarketplace(mp, q)));
  const byAsin = new Map();
  const failedMarketplaces = [];
  const scrapedMarketplaces = [];

  for (const p of snapProducts) {
    byAsin.set(p.asin, { ...p, prices: [...p.prices] });
  }

  for (const res of storeResults) {
    if (res.failed || res.items.length === 0) {
      failedMarketplaces.push(res.mp);
      continue;
    }
    scrapedMarketplaces.push(res.mp);
    for (const item of res.items) {
      if (!BATTERY_QUERY_RE.test(q) && BATTERY_PRODUCT_RE.test(item.title)) continue;
      if (!byAsin.has(item.asin)) {
        byAsin.set(item.asin, {
          id: item.asin,
          asin: item.asin,
          canonicalTitle: item.title,
          canonicalImage: item.img,
          category: 'Electronics',
          condition: detectCondition(item.title),
          prices: [],
        });
      }
      const prod = byAsin.get(item.asin);
      const existingIdx = prod.prices.findIndex((x) => x.marketplace === item.mp);
      const row = {
        marketplace: item.mp,
        basePrice: item.basePrice,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked: nowIso,
        needsHydration: false,
        basePriceSource: 'confirmed',
        shippingPriceSource: 'checkout-only',
        totalPriceSource: 'missing',
        verificationTier: 'checkout-only',
        isPartialQuote: true,
      };
      if (existingIdx >= 0) prod.prices[existingIdx] = row;
      else prod.prices.push(row);
      productCache.set(item.asin, prod);
    }
  }

  const products = [...byAsin.values()].slice(0, limit);
  const mode = scrapedMarketplaces.length > 0 ? 'scraped-live' : 'catalog';
  const payload = {
    mode,
    query: q,
    products,
    marketplaceLinks: buildMarketplaceLinks(q, marketplaces),
    blockedMarketplaces: [],
    failedMarketplaces,
    scrapedMarketplaces,
    pagination: {
      hasMore: false,
      totalCandidates: products.length,
      hydratedCount: products.reduce((sum, p) => sum + p.prices.length, 0),
      pendingCount: 0,
      totalMarketplaceSlots: products.length * marketplaces.length,
    },
  };

  if (products.length > 0) {
    searchCache.set(key, { at: Date.now(), payload });
  }
  return payload;
}

function buildStats() {
  const pricesByMarketplace = { DE: 0, IT: 0, FR: 0, ES: 0 };
  let totalOffers = 0;
  for (const p of CATALOG_SNAPSHOT) {
    for (const pr of p.prices) {
      if (pricesByMarketplace[pr.marketplace] !== undefined) {
        pricesByMarketplace[pr.marketplace] += 1;
      }
      totalOffers += 1;
    }
  }
  const ageSeconds = Math.max(0, Math.round((Date.now() - new Date(SNAPSHOT_UPDATED_AT).getTime()) / 1000));
  return {
    asinCount: CATALOG_SNAPSHOT.length,
    cachedQueriesCount: HOT_QUERIES.length,
    maltaDeliverableOfferCount: totalOffers,
    productsWithDeliverableOffer: CATALOG_SNAPSHOT.length,
    pricesByMarketplace,
    lastRefresh: SNAPSHOT_UPDATED_AT,
    lastRefreshAgeSeconds: ageSeconds,
    generatedAt: new Date().toISOString(),
    cached: true,
    statsTruth: {
      asinCountSource: 'cached',
      offerCountSource: 'cached',
      deliveryCountMeaning: 'unknown',
      lastRefreshStatus: 'fresh',
      lastRefreshAgeSeconds: ageSeconds,
    },
  };
}

function buildMarketplaceDisplay(product) {
  const mps = ['DE', 'IT', 'FR', 'ES'];
  return {
    asin: product.asin,
    marketplaces: mps.map((mp) => {
      const row = product.prices.find((p) => p.marketplace === mp) || null;
      if (!row) {
        return {
          marketplace: mp,
          latestAttempt: null,
          lastConfirmed: null,
          displayState: 'NEVER_CHECKED',
          displayTotal: null,
          displayShipping: null,
          displayCurrency: '€',
          displayCheckedAt: null,
          displayFailureReason: null,
          userMessage: 'Not checked on this marketplace yet.',
        };
      }
      return {
        marketplace: mp,
        latestAttempt: row,
        lastConfirmed: row,
        displayState: 'LAST_CONFIRMED_STALE',
        displayTotal: null,
        displayShipping: null,
        displayCurrency: row.currency || '€',
        displayCheckedAt: row.lastChecked || SNAPSHOT_UPDATED_AT,
        displayFailureReason: null,
        userMessage: `Base price €${row.basePrice}. Verify Malta shipping at Amazon checkout.`,
      };
    }),
  };
}

function buildSitemapXml() {
  const base = 'https://prezzreali.mt';
  const staticPaths = ['/', '/compare', '/how-it-works', '/amazon-delivery-malta', '/amazon-cheapest-malta', '/about/data-quality', '/contact', '/donate'];
  const urls = [
    ...staticPaths.map((p) => `  <url><loc>${base}${p}</loc></url>`),
    ...CATALOG_SNAPSHOT.slice(0, 30).map((p) => `  <url><loc>${base}/product/${p.asin}</loc></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export default async function handler(req, res) {
  const host = req.headers.host || 'prezzreali.mt';
  const url = new URL(req.url || '/', `https://${host}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const params = url.searchParams;

  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');

  if (pathname === '/sitemap.xml') {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    return res.status(200).send(buildSitemapXml());
  }

  if (pathname === '/api/health') {
    return res.status(200).json({ status: 'ok', mode: 'vercel-serverless', timestamp: new Date().toISOString() });
  }

  if (pathname === '/api/stats') {
    return res.status(200).json(buildStats());
  }

  if (pathname === '/api/search/hot-queries') {
    return res.status(200).json({ queries: HOT_QUERIES });
  }

  if (pathname === '/api/search/suggestions') {
    const q = (params.get('q') || '').trim().toLowerCase();
    const suggestions = q
      ? HOT_QUERIES.filter((x) => x.toLowerCase().includes(q)).slice(0, 6)
      : HOT_QUERIES.slice(0, 6);
    return res.status(200).json({ suggestions });
  }

  if (pathname === '/api/search/status') {
    return res.status(200).json({
      cached: true,
      query: params.get('q') || '',
      pendingCount: 0,
      hydratedCount: 0,
      totalMarketplaceSlots: 0,
      lastUpdated: SNAPSHOT_UPDATED_AT,
    });
  }

  if (pathname === '/api/search/stream') {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.write('event: done\ndata: {"complete":true}\n\n');
    return res.end();
  }

  if (pathname === '/api/search' || pathname === '/api/search/expand') {
    const q = (params.get('q') || '').trim();
    if (q.length < 2 || q.length > 200) {
      return res.status(400).json({ error: 'Query parameter q must be 2 to 200 characters.' });
    }
    const mpRaw = (params.get('marketplace') || 'DE,IT,FR,ES').toUpperCase();
    const marketplaces = mpRaw.split(',').map((m) => m.trim()).filter((m) => DOMAINS[m]);
    const activeMps = marketplaces.length ? marketplaces : ['DE', 'IT', 'FR', 'ES'];
    const limit = Math.min(24, Math.max(1, Number.parseInt(params.get('limit') || '12', 10) || 12));
    const payload = await liveSearch(q, activeMps, limit);
    return res.status(200).json(payload);
  }

  if (pathname === '/api/products/categories/tree') {
    const counts = new Map();
    for (const p of CATALOG_SNAPSHOT) {
      const cat = p.category || 'Electronics';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    const tree = [...counts.entries()].map(([name, count]) => ({ name, count, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') }));
    return res.status(200).json({ categories: tree });
  }

  if (pathname === '/api/products') {
    const limit = Math.min(100, Math.max(1, Number.parseInt(params.get('limit') || '24', 10) || 24));
    const q = (params.get('q') || '').trim().toLowerCase();
    const category = (params.get('category') || '').trim().toLowerCase();
    const featured = params.get('featured') === 'true';
    const deals = params.get('deals') === 'true';
    let items = CATALOG_SNAPSHOT;
    if (featured) items = items.filter((p) => p.featured);
    if (deals) {
      const multiNew = items.filter((p) => p.condition === 'new' && p.prices.length >= 2);
      if (multiNew.length > 0) items = multiNew;
    }
    if (category) items = items.filter((p) => (p.category || '').toLowerCase() === category);
    if (q) items = items.filter((p) => p.canonicalTitle.toLowerCase().includes(q));
    return res.status(200).json(items.slice(0, limit));
  }

  const productMatch = pathname.match(/^\/api\/products\/([A-Z0-9]{10})(\/[a-z-]+)?$/i);
  if (productMatch) {
    const asin = productMatch[1].toUpperCase();
    const sub = productMatch[2] || '';
    const product = productCache.get(asin) || CATALOG_SNAPSHOT.find((p) => p.asin === asin);
    if (!product) {
      return res.status(404).json({ error: 'Product not found in current snapshot.' });
    }
    if (sub === '/marketplace-display') {
      return res.status(200).json(buildMarketplaceDisplay(product));
    }
    if (sub === '/related') {
      const related = CATALOG_SNAPSHOT.filter((p) => p.asin !== asin && p.category === product.category).slice(0, 8);
      return res.status(200).json({ asin, related });
    }
    if (sub === '/price-history') {
      const mp = (params.get('marketplace') || 'DE').toUpperCase();
      const row = product.prices.find((x) => x.marketplace === mp);
      return res.status(200).json({
        asin,
        marketplace: mp,
        history: row ? [{ date: row.lastChecked, price: row.basePrice, currency: '€' }] : [],
      });
    }
    return res.status(200).json(product);
  }

  if (pathname === '/api/affiliate/redirect') {
    const asin = (params.get('asin') || '').toUpperCase();
    const mp = (params.get('marketplace') || '').toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(asin) || !DOMAINS[mp]) {
      return res.status(400).json({ error: 'Valid asin and marketplace (DE|IT|FR|ES) are required.' });
    }
    const tag = process.env[`AMAZON_AFFILIATE_TAG_${mp}`] || '';
    const dest = `https://${DOMAINS[mp]}/dp/${asin}${tag ? `?tag=${encodeURIComponent(tag)}` : ''}`;
    res.setHeader('Location', dest);
    return res.status(302).end();
  }

  if (pathname === '/api/analytics' || pathname === '/api/analytics/batch') {
    return res.status(202).json({ accepted: true });
  }

  if (pathname.startsWith('/api/data-quality')) {
    return res.status(200).json({ status: 'ok', mode: 'vercel-serverless', updatedAt: SNAPSHOT_UPDATED_AT, items: CATALOG_SNAPSHOT.length });
  }

  return res.status(404).json({ error: 'Endpoint not found', path: pathname });
}
