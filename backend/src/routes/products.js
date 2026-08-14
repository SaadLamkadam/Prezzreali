import express from 'express';
import rateLimit from 'express-rate-limit';
import { ObjectId } from 'mongodb';
import { getDatabase } from '../db/connection.js';
import { discoverHomepageDeals } from '../services/dealDiscovery.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { recordMaltaCheckIntent, loadDemandSignals, rankRefreshCandidates } from '../services/demandScoring.js';
import { requireAdmin } from '../utils/auth.js';
import { logger } from '../utils/logger.js';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';
import { getMarketplaceDisplay } from '../services/offerSnapshotReadModel.js';
import { inferCategory as inferCategoryFromTitle } from '../utils/inferCategory.js';
import { OFFER_FRESH_MS } from '../services/freshnessPolicy.js';
import { recordProductView } from '../services/productMetrics.js';

const VALID_MARKETPLACE_SET = new Set(['DE', 'IT', 'FR', 'ES']);
const ASIN_RE = /^[A-Z0-9]{10}$/;

// Track whether the most recent background discovery run failed so callers can
// detect stale deal lists without waiting for discovery to complete. Reset to
// null after a successful run. Does not block the request — the header is purely
// informational for monitoring and frontend staleness indicators.
let _lastDiscoveryError = null;

export function getDiscoveryState() {
  return { lastError: _lastDiscoveryError };
}
export function _resetDiscoveryState() {
  _lastDiscoveryError = null;
}

// Tighter per-route cap on the user-triggered rehydrate. Each call enqueues
// up to 4 worker jobs (one per marketplace), so a runaway client could spam
// the queue. 10/min/IP comfortably covers a real "I clicked retry" UX.
const rehydrateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: 'Too many rehydrate requests. Please wait a moment.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Public ingest is unauthenticated (user-submitted URLs) but must be rate-limited
// to prevent queue flooding. 20/min/IP is well above any legitimate "I pasted a URL"
// UX while blocking automated scrape submissions.
const ingestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: { error: 'Too many ingest requests. Please wait a moment.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const VALID_MODES = new Set(['auto', 'offers']);

/**
 * Validate /:asin/rehydrate inputs into a normalised shape. Pure function so
 * the validation rules are unit-tested directly without spinning up Express.
 *
 * @param {string|undefined} asinRaw  the route param
 * @param {string|undefined} marketplaceRaw  request-body field (optional)
 * @param {string|undefined} modeRaw  'auto' (default) | 'offers'
 * @param {boolean|undefined} forceRaw  promotes an existing pending job
 * @returns {{ ok: true, asin: string, targets: string[], mode: string, force: boolean }
 *           | { ok: false, error: string }}
 */
export function validateRehydrateInput(asinRaw, marketplaceRaw, modeRaw, forceRaw) {
  const asin = String(asinRaw || '').toUpperCase();
  if (!ASIN_RE.test(asin)) {
    return { ok: false, error: 'asin must be 10 alphanumeric characters' };
  }
  const requested = marketplaceRaw
    ? [String(marketplaceRaw).toUpperCase()]
    : ['DE', 'IT', 'FR', 'ES'];
  const targets = requested.filter((m) => VALID_MARKETPLACE_SET.has(m));
  if (targets.length === 0) {
    return { ok: false, error: 'marketplace must be DE, IT, FR, or ES' };
  }
  const mode = modeRaw === undefined ? 'auto' : String(modeRaw);
  if (!VALID_MODES.has(mode)) {
    return { ok: false, error: 'mode must be "auto" or "offers"' };
  }
  return { ok: true, asin, targets, mode, force: !!forceRaw };
}

export async function markRowsVerificationPending(db, asin, targets) {
  const now = new Date();
  await Promise.all(
    targets.map(async (marketplace) => {
      const res = await db.collection('products').updateOne(
        { asin, 'prices.marketplace': marketplace },
        {
          $set: {
            'prices.$.needsHydration': true,
            'prices.$.source': 'user-verification-requested',
            'prices.$.lastChecked': now,
            updatedAt: now,
          },
        }
      );
      if (res.matchedCount === 0) {
        await db.collection('products').updateOne(
          { asin },
          {
            $push: {
              prices: {
                marketplace,
                basePrice: null,
                shippingPrice: null,
                totalPrice: null,
                currency: '€',
                availabilityStatus: 'available',
                needsHydration: true,
                source: 'user-verification-requested',
                lastChecked: now,
              },
            },
            $set: { updatedAt: now },
          }
        );
      }
    })
  );
}

const router = express.Router();

const VALID_CATEGORIES = [
  'Electronics', 'Computers', 'Gaming', 'Home & Kitchen',
  'Clothing', 'Beauty', 'Sports', 'Health', 'Books',
  'Toys', 'Baby', 'Pets', 'Watches', 'Office',
];
const VALID_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const VALID_AVAILABILITY = ['available', 'restricted', 'no_malta_shipping', 'hard_unavailable', 'not_sold_here'];
// V1: base-price filter — confirmed shipping not required (see CLAUDE.md V1 PRODUCT STATE)
const CONFIRMED_MALTA_DELIVERY_FILTER = {
  prices: {
    $elemMatch: {
      availabilityStatus: { $in: ['available', 'restricted'] },
      needsHydration: { $ne: true },
      basePrice: { $type: 'number', $gt: 0 },
    },
  },
};

function inferCategory(product) {
  // Respect a real stored category first. The catalog uses a granular scheme
  // (Audio, Laptops, Vacuums, Accessories…) written by the localized classifier
  // and the category backfill; flattening it back to the coarse 14-bucket set
  // here would erase that work and default everything to 'Electronics'.
  const stored = product.category;
  if (typeof stored === 'string' && stored && stored !== 'unknown' && stored !== 'Electronics') {
    return stored;
  }

  // Otherwise infer from the (possibly localized) title with the shared util.
  const inferred = inferCategoryFromTitle(product.canonicalTitle || product.title);
  if (inferred) return inferred;

  return 'Electronics';
}

function normalizeProductForResponse(product) {
  return {
    ...product,
    category: inferCategory(product),
  };
}

export function classifyOfferConfidence(price, now = new Date()) {
  if (!price) return { confidence: 'UNKNOWN', failureReason: 'NO_OFFER_FOUND' };
  const lastChecked = price.lastChecked ? new Date(price.lastChecked) : null;
  const ageMs = lastChecked && Number.isFinite(lastChecked.getTime()) ? now.getTime() - lastChecked.getTime() : null;
  if (ageMs !== null && ageMs > 3 * 60 * 60 * 1000) {
    return { confidence: 'STALE', failureReason: 'STALE' };
  }
  if (price.needsHydration || price.verificationTier === 'failed') {
    return { confidence: 'HYDRATION_FAILED', failureReason: price.needsHydration ? 'HYDRATION_PENDING' : 'HYDRATION_FAILED' };
  }
  if (price.availabilityStatus === 'hard_unavailable' || price.availabilityStatus === 'not_sold_here') {
    return { confidence: 'DELIVERY_UNAVAILABLE', failureReason: 'DELIVERY_UNAVAILABLE' };
  }
  if (price.availabilityStatus === 'no_malta_shipping') {
    return { confidence: 'DELIVERY_UNAVAILABLE', failureReason: 'DELIVERY_UNAVAILABLE' };
  }
  const source = price.shippingPriceSource || price.verificationTier;
  if (price.totalPrice !== null && price.totalPrice !== undefined && (source === 'confirmed' || source === 'cart-simulated')) {
    return { confidence: 'CONFIRMED_TOTAL', failureReason: null };
  }
  if (price.shippingPrice !== null && price.shippingPrice !== undefined && (source === 'confirmed' || source === 'cart-simulated')) {
    return { confidence: 'CONFIRMED_DELIVERY', failureReason: 'TOTAL_NOT_CONFIRMED' };
  }
  if (source === 'estimated' || source === 'inferred' || source === 'marketplace-inferred' || source === 'weight-tariff-estimated') {
    return { confidence: 'ESTIMATED_TOTAL', failureReason: 'ESTIMATED_SHIPPING' };
  }
  if (source === 'checkout-only') {
    return { confidence: 'DELIVERY_NOT_CONFIRMED', failureReason: 'CHECKOUT_ONLY_SHIPPING' };
  }
  if (price.shippingPrice === null || price.shippingPrice === undefined) {
    return { confidence: 'SHIPPING_NOT_STATED', failureReason: 'SHIPPING_NOT_STATED' };
  }
  return { confidence: 'UNKNOWN', failureReason: 'UNKNOWN' };
}

function validateProductInput(body) {
  const errors = [];
  if (!body.asin || !/^[A-Z0-9]{10}$/.test(body.asin)) {
    errors.push('asin must be 10 uppercase alphanumeric characters');
  }
  if (!body.canonicalTitle || body.canonicalTitle.length < 3) errors.push('canonicalTitle required');
  if (!body.canonicalImage) errors.push('canonicalImage required');
  if (!body.category || !VALID_CATEGORIES.includes(body.category)) {
    errors.push(`category must be one of ${VALID_CATEGORIES.join(', ')}`);
  }
  if (!Array.isArray(body.prices) || body.prices.length === 0) {
    errors.push('prices must be a non-empty array');
  } else {
    body.prices.forEach((p, i) => {
      if (!VALID_MARKETPLACES.includes(p.marketplace)) {
        errors.push(`prices[${i}].marketplace invalid`);
      }
      if (!VALID_AVAILABILITY.includes(p.availabilityStatus)) {
        errors.push(`prices[${i}].availabilityStatus invalid`);
      }
    });
  }
  return errors;
}

/**
 * GET /api/products
 * Query: ?featured=true&category=Electronics&limit=20
 */
router.get('/', async (req, res) => {
  try {
    let db;
    try { db = getDatabase(); } catch { return res.json([]); }
    if (req.query.deals === 'true' || req.query.discover === 'true') {
      // Background-dispatch gate: discoverHomepageDeals() iterates the
      // CATEGORY_DISCOVERY_QUERIES list and calls searchAllMarketplaces()
      // for each one. That is catalog-crawler-class workload — a public
      // user route must never trigger Amazon scraping when v1 workers are
      // off. Circuit breakers are not a substitute for a disabled gate
      // (they only stop egress AFTER dispatch has fired).
      const lifecycle = getWorkerLifecycleConfig();
      if (lifecycle.backgroundDispatchEnabled) {
        discoverHomepageDeals(db)
          .then(() => { _lastDiscoveryError = null; })
          .catch((error) => {
            _lastDiscoveryError = error.message || 'unknown';
            logger.error({ err: error.message }, 'Homepage deal discovery failed — response may return stale or empty deals');
          });
      } else {
        res.setHeader('X-Discovery-Disabled', '1');
      }
    }

    if (_lastDiscoveryError) {
      res.setHeader('X-Discovery-Stale', '1');
      res.setHeader('X-Discovery-Error', _lastDiscoveryError.slice(0, 120));
    }

    // Exclude honeypot canaries from public listing — they're tripwires, not products.
    // (Direct ASIN lookup at /:asin still returns them; that's by design — if a
    // scraper reverse-engineers our shape they'll grab the canaries too.)
    const filter = { _honeypot: { $ne: true }, maltaSuppressed: { $ne: true } };
    if (req.query.featured === 'true') filter.featured = true;
    if (req.query.deliverable === 'true' || req.query.deals === 'true') {
      Object.assign(filter, CONFIRMED_MALTA_DELIVERY_FILTER);
    }
    if (req.query.category && VALID_CATEGORIES.includes(req.query.category)) {
      filter.category = req.query.category;
    }
    if (req.query.q && typeof req.query.q === 'string' && req.query.q.trim()) {
      // Case-insensitive match against title OR ASIN.
      const escaped = req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      filter.$or = [{ canonicalTitle: re }, { asin: re }];
    }
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const collection = db.collection('products');
    let products;
    if (req.query.deals === 'true') {
      products = await collection
        .aggregate([
          { $match: filter },
          {
            $addFields: {
              usablePrices: {
                $filter: {
                  input: '$prices',
                  as: 'price',
                  cond: {
                    $and: [
                      { $in: ['$$price.availabilityStatus', ['available', 'restricted']] },
                      { $ne: ['$$price.needsHydration', true] },
                      { $gt: ['$$price.basePrice', 0] },
                    ],
                  },
                },
              },
            },
          },
          {
            $addFields: {
              dealScore: {
                $cond: {
                  if: { $gt: [{ $size: '$usablePrices' }, 1] },
                  then: {
                    $divide: [
                      {
                        $subtract: [
                          { $max: '$usablePrices.basePrice' },
                          { $min: '$usablePrices.basePrice' },
                        ],
                      },
                      { $max: '$usablePrices.basePrice' },
                    ],
                  },
                  else: 0,
                },
              },
              randomTieBreaker: { $rand: {} },
            },
          },
          { $sort: { featured: -1, dealScore: -1, randomTieBreaker: 1 } },
          { $limit: limit },
          { $project: { usablePrices: 0, dealScore: 0, randomTieBreaker: 0 } },
        ])
    } else {
      // Prioritize products that have at least one confirmed base price
      products = await collection
        .find({
          ...filter,
          'prices.basePrice': { $gt: 0 },
        })
        .sort({ featured: -1, updatedAt: -1 })
        .limit(limit)
        .toArray();

      // If fewer than limit, backfill with remaining products
      if (products.length < limit) {
        const existingAsins = new Set(products.map((p) => p.asin));
        const backfill = await collection
          .find({
            ...filter,
            asin: { $nin: [...existingAsins] },
          })
          .sort({ featured: -1, createdAt: -1 })
          .limit(limit - products.length)
          .toArray();
        products.push(...backfill);
      }
    }

    // Demand-driven SWR hydration enqueue: whenever products are surfaced,
    // fire background hydration for missing marketplace slots.
    const lifecycle = getWorkerLifecycleConfig();
    if (lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled) {
      for (const p of products.slice(0, 12)) {
        for (const pr of p.prices || []) {
          if (pr.needsHydration || pr.basePrice === null) {
            enqueue({
              type: 'hydrate',
              asin: p.asin,
              marketplace: pr.marketplace,
              priority: PRIORITY.HIGH,
              reason: 'public_feed_swr',
            }).catch(() => {});
          }
        }
      }
    }

    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=120, stale-while-revalidate=86400');
    res.json(products.map(normalizeProductForResponse));
  } catch (error) {
    logger.error(error, 'Fetch products error');
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

/**
 * POST /api/products/ingest
 * Public endpoint — accepts an Amazon URL or ASIN and creates a placeholder
 * product if it doesn't exist yet. Real price/title hydration is queued for
 * the worker once PA-API access is wired in.
 *
 * Body: { url?: string, asin?: string, marketplace?: string }
 */
router.post('/ingest', ingestLimiter, async (req, res) => {
  const { url, asin: rawAsin, marketplace } = req.body;

  let asin = rawAsin?.toUpperCase();
  if (!asin && url) {
    const m = String(url).match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
    if (m) asin = m[1].toUpperCase();
  }

  if (!asin || !/^[A-Z0-9]{10}$/.test(asin)) {
    return res.status(400).json({ error: 'Provide a valid Amazon URL or 10-character ASIN' });
  }

  try {
    const db = getDatabase();
    const existing = await db.collection('products').findOne({ asin });
    if (existing) return res.status(200).json(existing);

    // Detect source marketplace from URL if possible
    const mp = marketplace
      ? marketplace.toUpperCase()
      : url
        ? (url.match(/amazon\.(de|it|fr|es)/i)?.[1] || '').toUpperCase() || 'DE'
        : 'DE';

    const now = new Date();
    const placeholder = {
      asin,
      canonicalTitle: `Amazon product ${asin}`,
      canonicalImage: '/placeholder.svg',
      category: 'Electronics',
      featured: false,
      pendingHydration: true,
      sourceMarketplace: mp,
      prices: ['DE', 'IT', 'FR', 'ES'].map((m) => ({
        marketplace: m,
        basePrice: null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'no_malta_shipping',
        needsHydration: true,
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked: now,
      })),
      createdAt: now,
      updatedAt: now,
    };

    await db.collection('products').insertOne(placeholder);

    // Enqueue offer + quote refresh jobs for every marketplace so the worker
    // hydrates real data once Amazon access is configured. Headless Worker
    // Bootstrap: never enqueue when the worker is disabled — a job that
    // will never be drained is a fake-green.
    const lifecycle = getWorkerLifecycleConfig();
    if (lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled) {
      try {
        const { enqueue, PRIORITY } = await import('../services/refreshQueue.js');
        for (const m of ['DE', 'IT', 'FR', 'ES']) {
          await enqueue({ type: 'offer', asin, marketplace: m, priority: PRIORITY.HIGH });
        }
      } catch (e) {
        logger.warn(e, 'Could not enqueue ingest hydration jobs');
      }
    } else {
      logger.info({ asin }, 'Ingest accepted but hydration not enqueued (worker disabled)');
    }

    res.status(201).json(placeholder);
  } catch (error) {
    if (error.code === 11000) {
      const existing = await getDatabase().collection('products').findOne({ asin });
      return res.status(200).json(existing);
    }
    logger.error(error, 'Ingest product error');
    res.status(500).json({ error: 'Failed to ingest product' });
  }
});

/**
 * Pure core logic for the /related endpoint — exported so it can be
 * unit-tested without spinning up Express or a real DB.
 *
 * @param {object} db  MongoDB db handle
 * @param {string} asin  10-char normalised ASIN (caller must validate)
 * @param {number} limit  1–8
 * @returns {Promise<object[]>}  raw product documents (not yet normalised)
 */
export async function findRelatedProducts(db, asin, limit = 8) {
  const collection = db.collection('products');

  const source = await collection.findOne({ asin }, { projection: { category: 1, canonicalTitle: 1 } });
  const category = source ? inferCategory(source) : null;

  let results = [];

  if (category) {
    results = await collection
      .find({ asin: { $ne: asin }, _honeypot: { $ne: true }, maltaSuppressed: { $ne: true }, category })
      .sort({ featured: -1, createdAt: -1 })
      .limit(limit)
      .toArray();
  }

  // Keyword fallback: extract first 2 meaningful tokens from the title.
  if (results.length < 4 && source?.canonicalTitle) {
    const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'for', 'with', 'in', 'on', 'at', 'to', 'by']);
    const tokens = String(source.canonicalTitle)
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2 && !stopWords.has(t))
      .slice(0, 2);
    if (tokens.length > 0) {
      const alreadyFound = new Set(results.map((p) => p.asin));
      const re = new RegExp(tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
      const extras = await collection
        .find({ asin: { $ne: asin, $nin: [...alreadyFound] }, _honeypot: { $ne: true }, maltaSuppressed: { $ne: true }, canonicalTitle: re })
        .sort({ featured: -1, createdAt: -1 })
        .limit(limit - results.length)
        .toArray();
      results = [...results, ...extras];
    }
  }

  return results;
}

/**
 * GET /api/products/:asin/related?limit=8
 */
router.get('/:asin/related', async (req, res) => {
  const asin = String(req.params.asin || '').toUpperCase();
  if (!ASIN_RE.test(asin)) {
    return res.status(400).json({ error: 'Invalid ASIN format' });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 8, 1), 8);
  try {
    let db;
    try { db = getDatabase(); } catch { return res.json({ asin, related: [] }); }
    const related = await findRelatedProducts(db, asin, limit);
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return res.json({ asin, related: related.map(normalizeProductForResponse) });
  } catch (error) {
    logger.error({ error, asin }, 'Related products fetch error');
    return res.json({ asin, related: [] });
  }
});

/**
 * GET /api/products/:asin
 *
 * After serving the cached product, proactively enqueues a HIGH-priority
 * refresh for any price row that is older than OFFER_FRESH_MS. This is
 * fire-and-forget — it never delays the response. The next visitor within
 * a few seconds sees freshly-scraped prices without triggering on-demand
 * hydration from the frontend.
 */
const NON_MALTA_STATUSES = new Set([
  'no_malta_shipping',
  'not_sold_here',
  'hard_unavailable',
]);

/**
 * Filter a product's prices array by Malta truth rules and return
 * { filteredPrices, suppressed } where suppressed=true means all confirmed
 * rows are non-Malta and there are no pending rows — the product must 404.
 */
export function applyMaltaPriceFilter(prices = []) {
  const filteredPrices = prices.filter(price => {
    if (price.needsHydration === true) return true;
    if (NON_MALTA_STATUSES.has(price.availabilityStatus)) return false;
    return true;
  });
  const pendingRows = filteredPrices.filter(p => p.needsHydration === true);
  const deliverableRows = filteredPrices.filter(p => !p.needsHydration);
  return {
    filteredPrices,
    suppressed: deliverableRows.length === 0 && pendingRows.length === 0,
  };
}

export async function suppressConfirmedNonMaltaProducts(db, batchSize = 500) {
  let suppressed = 0;
  let cursor = null;

  while (true) {
    const query = {
      maltaSuppressed: { $ne: true },
      $expr: {
        $and: [
          { $gt: [{ $size: '$prices' }, 0] },
          {
            $eq: [
              { $size: {
                $filter: {
                  input: '$prices',
                  as: 'p',
                  cond: { $ne: ['$$p.needsHydration', true] }
                }
              }},
              { $size: {
                $filter: {
                  input: '$prices',
                  as: 'p',
                  cond: {
                    $and: [
                      { $ne: ['$$p.needsHydration', true] },
                      { $in: ['$$p.availabilityStatus',
                        ['no_malta_shipping', 'not_sold_here', 'hard_unavailable']
                      ]}
                    ]
                  }
                }
              }}
            ]
          },
          { $gt: [
            { $size: {
              $filter: {
                input: '$prices',
                as: 'p',
                cond: { $ne: ['$$p.needsHydration', true] }
              }
            }},
            0
          ]}
        ]
      }
    };

    if (cursor) query._id = { $gt: cursor };

    const batch = await db.collection('products')
      .find(query, { projection: { _id: 1, asin: 1 } })
      .sort({ _id: 1 })
      .limit(batchSize)
      .toArray();

    if (batch.length === 0) break;

    const ids = batch.map(p => p._id);
    await db.collection('products').updateMany(
      { _id: { $in: ids } },
      { $set: { maltaSuppressed: true, suppressedAt: new Date(), suppressedReason: 'all_rows_confirmed_non_malta' } }
    );
    suppressed += batch.length;
    cursor = batch[batch.length - 1]._id;
    if (batch.length < batchSize) break;
  }

  return { suppressed };
}

router.get('/:asin', async (req, res) => {
  try {
    const db = getDatabase();
    const asin = req.params.asin.toUpperCase();
    const product = await db.collection('products').findOne({ asin, maltaSuppressed: { $ne: true } });
    if (!product) return res.status(404).json({ error: 'Product not found' });

    // Malta truth filtering — strip confirmed no-delivery rows before responding.
    const { filteredPrices, suppressed } = applyMaltaPriceFilter(product.prices);

    if (suppressed) {
      logger.info({ asin }, 'Product suppressed: all rows confirmed no_malta_shipping');
      return res.status(404).json({
        error: 'Product not found',
        reason: 'no_malta_delivery_confirmed',
      });
    }

    const filteredProduct = { ...product, prices: filteredPrices };
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=300, stale-while-revalidate=86400');
    res.json(filteredProduct);

    // Record the product view in the background so the tiering cron can
    // dynamically upgrade its refresh frequency if it becomes popular.
    // This replaces the old on-access pre-warm that spiked WAF limits.
    recordProductView(asin).catch(() => {});
  } catch (error) {
    logger.error(error, 'Fetch product error');
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

/**
 * GET /api/products/:asin/marketplace-display
 *
 * Per-marketplace display rows derived from the offer_snapshots store. Surfaces
 * the Snapshot Preservation contract (INV-SNAPSHOT-001): when today's hydration
 * fails, the response still carries `lastConfirmed` so the UI can render
 * "Last confirmed €X — today's refresh failed: <reason>" instead of erasing
 * the prior good data.
 *
 * Returns an array of 4 rows (one per marketplace) regardless of data state.
 * Each row carries an explicit `displayState` enum the UI switches on, so the
 * client never has to infer trust from raw price + timestamp values.
 */
router.get('/:asin/marketplace-display', async (req, res) => {
  const asin = String(req.params.asin || '').toUpperCase();
  if (!ASIN_RE.test(asin)) {
    return res.status(400).json({ error: 'Invalid ASIN format' });
  }
  try {
    const db = getDatabase();
    const rows = await getMarketplaceDisplay(db, asin);
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=300, stale-while-revalidate=86400');
    return res.json({ asin, marketplaces: rows });
  } catch (error) {
    logger.error({ error, asin }, 'Fetch marketplace display error');
    return res.status(500).json({ error: 'Failed to fetch marketplace display' });
  }
});

/**
 * POST /api/products/:asin/rehydrate
 *
 * User-triggered rehydration. When the search UI hits the hydration timeout
 * for a row, it can call this endpoint to enqueue a fresh HIGH-priority
 * hydrate job for the (asin, marketplace) tuple. Idempotent — `enqueue`
 * dedupes against any existing pending job.
 *
 * Body: { marketplace?: 'DE'|'IT'|'FR'|'ES' }  (omit to rehydrate all four)
 */
router.post('/:asin/rehydrate', rehydrateLimiter, async (req, res) => {
  // Headless Worker Bootstrap: a public route must not enqueue
  // hydration/scraping when the worker that would consume the job is
  // disabled. Enqueueing into a drained queue is misleading at best
  // (no row will ever come back verified) and a fake-green at worst.
  const lifecycle = getWorkerLifecycleConfig();
  if (!lifecycle.refreshWorkerEnabled || !lifecycle.scraperEnabled) {
    return res.status(503).json({
      error: 'Hydration is disabled in this environment',
      reason: !lifecycle.scraperEnabled
        ? 'SCRAPER_ENABLED=false'
        : 'REFRESH_WORKER_ENABLED=false',
    });
  }
  const validation = validateRehydrateInput(
    req.params.asin,
    req.body?.marketplace,
    req.body?.mode,
    req.body?.force
  );
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }
  const { asin, targets, mode, force } = validation;
  const reason = req.body?.reason ? String(req.body.reason).slice(0, 64) : 'user_rehydrate';

  try {
    const db = getDatabase();
    await markRowsVerificationPending(db, asin, targets);
    recordMaltaCheckIntent(db, asin, targets)
      .catch((error) => logger.warn({ error, asin, targets }, 'Malta-check intent record failed'));

    const enqueued = [];
    for (const marketplace of targets) {
      await enqueue({
        type: 'hydrate',
        asin,
        marketplace,
        priority: PRIORITY.HIGH,
        mode,
        force,
        reason,
      });
      enqueued.push(marketplace);
    }
    return res.json({ asin, enqueued, mode, force });
  } catch (error) {
    logger.error({ error, asin, targets, mode }, 'Rehydrate enqueue failed');
    return res.status(500).json({ error: 'Failed to enqueue rehydration' });
  }
});

/**
 * POST /api/products  (admin)
 * Body: { asin, title, image, category, featured, prices: [...] }
 */
router.post('/', requireAdmin, async (req, res) => {
  const errors = validateProductInput(req.body);
  if (errors.length) return res.status(400).json({ errors });

  try {
    const db = getDatabase();
    const now = new Date();
    const doc = {
      asin: req.body.asin.toUpperCase(),
      canonicalTitle: req.body.canonicalTitle,
      canonicalImage: req.body.canonicalImage,
      category: req.body.category,
      featured: !!req.body.featured,
      prices: req.body.prices.map((p) => ({
        ...p,
        marketplace: p.marketplace.toUpperCase(),
        lastChecked: p.lastChecked ? new Date(p.lastChecked) : now,
      })),
      createdAt: now,
      updatedAt: now,
    };

    const result = await db.collection('products').insertOne(doc);
    res.status(201).json({ ...doc, _id: result.insertedId });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Product with this ASIN already exists' });
    }
    logger.error(error, 'Create product error');
    res.status(500).json({ error: 'Failed to create product' });
  }
});

/**
 * PUT /api/products/:asin  (admin)
 */
router.put('/:asin', requireAdmin, async (req, res) => {
  try {
    const db = getDatabase();
    const update = { updatedAt: new Date() };
    ['canonicalTitle', 'canonicalImage', 'category', 'featured', 'prices'].forEach((k) => {
      if (req.body[k] !== undefined) update[k] = req.body[k];
    });

    const result = await db.collection('products').findOneAndUpdate(
      { asin: req.params.asin.toUpperCase() },
      { $set: update },
      { returnDocument: 'after' }
    );

    if (!result) return res.status(404).json({ error: 'Product not found' });
    res.json(result);
  } catch (error) {
    logger.error(error, 'Update product error');
    res.status(500).json({ error: 'Failed to update product' });
  }
});

/**
 * DELETE /api/products/:asin  (admin)
 */
router.delete('/:asin', requireAdmin, async (req, res) => {
  try {
    const db = getDatabase();
    const result = await db.collection('products').deleteOne({ asin: req.params.asin.toUpperCase() });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.status(204).send();
  } catch (error) {
    logger.error(error, 'Delete product error');
    res.status(500).json({ error: 'Failed to delete product' });
  }
});

/**
 * GET /api/products/:asin/price-history
 */
router.get('/:asin/price-history', async (req, res) => {
  const { asin } = req.params;
  const { marketplace, days: daysStr } = req.query;
  if (!ASIN_RE.test(asin.toUpperCase())) return res.status(400).json({ error: 'Invalid ASIN' });
  if (!marketplace || !VALID_MARKETPLACE_SET.has(marketplace)) return res.status(400).json({ error: 'marketplace required: DE|IT|FR|ES' });
  const days = Math.min(90, Math.max(1, parseInt(daysStr ?? '7', 10) || 7));
  try {
    const db = getDatabase();
    const { getRollingWindow } = await import('../services/priceHistory.js');
    const rows = await getRollingWindow(db, asin.toUpperCase(), marketplace, days);
    const prices = rows.map((r) => ({ date: r.timestamp.toISOString().slice(0, 10), basePrice: r.basePrice }));
    res.json({ asin: asin.toUpperCase(), marketplace, days, prices });
  } catch (err) {
    logger.error(err, 'price-history error');
    res.status(500).json({ error: 'Failed to fetch price history' });
  }
});

export default router;
