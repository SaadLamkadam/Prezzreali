import { searchAllMarketplaces } from './amazonSearch.js';
import { enqueue, PRIORITY } from './refreshQueue.js';
import { logger } from '../utils/logger.js';
// Single source of truth — see backend/src/config/affiliate.js. Production
// fails to start without all 4 marketplace env vars set.
import { AFFILIATE_TAGS as FALLBACK_TAGS } from '../config/affiliate.js';

const DISCOVERY_TTL_MS = 2 * 60 * 60 * 1000;
const DISCOVERY_VERSION = 2;
const TRACKED_MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const CARDS_PER_QUERY = 4;

const MARKETPLACE_DOMAINS = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

const CATEGORY_DISCOVERY_QUERIES = {
  Phones: [
    'iphone 16 pro', 'iphone 16', 'iphone 15 pro',
    'samsung galaxy s25', 'samsung galaxy s24', 'samsung galaxy a55',
    'google pixel 9 pro', 'google pixel 9',
    'oneplus 13', 'xiaomi 14',
  ],
  Tablets: [
    'ipad pro m4', 'ipad air m2', 'ipad mini',
    'samsung galaxy tab s10', 'kindle paperwhite', 'kindle scribe',
  ],
  Laptops: [
    'macbook air m4', 'macbook pro m4',
    'dell xps 13', 'lenovo thinkpad x1', 'asus zenbook 14',
    'hp spectre x360', 'microsoft surface pro',
  ],
  Wearables: [
    'apple watch series 10', 'apple watch ultra 2',
    'samsung galaxy watch 7', 'garmin forerunner 265',
    'garmin fenix 7', 'fitbit charge 6',
  ],
  Audio: [
    'airpods pro', 'sony wh-1000xm5', 'sony wf-1000xm5',
    'bose quietcomfort 45', 'jabra evolve2 85', 'sennheiser momentum 4',
    'jbl charge 5', 'marshall stanmore', 'sonos era 300',
  ],
  Gaming: [
    'playstation 5 slim', 'xbox series x', 'xbox series s',
    'nintendo switch oled', 'meta quest 3', 'steam deck oled',
    'ps5 controller dualsense', 'xbox wireless controller',
  ],
  TV: [
    'samsung 55 qled tv', 'lg oled 55 c4', 'sony bravia xr 55',
    'samsung 65 qled tv', 'lg oled 65', 'apple tv 4k',
  ],
  SmartHome: [
    'philips hue starter kit', 'amazon echo dot', 'amazon echo show 10',
    'google nest hub max', 'ring video doorbell pro', 'tp-link deco xe75',
  ],
  Cameras: [
    'sony a7 iv', 'sony zv-e10', 'canon eos r50',
    'fujifilm x100vi', 'gopro hero 13', 'dji mini 4 pro',
  ],
  HomeAppliances: [
    'dyson v15', 'dyson airwrap', 'dyson supersonic',
    'roborock q7 max', 'roomba j9 plus',
    'nespresso vertuo next', 'delonghi magnifica evo',
    'ninja foodi', 'instant pot duo 7',
  ],
  Electronics: [
    'anker 737', 'anker 768 powerbank', 'baseus 65w powerbank',
    'samsung 27 monitor', 'dell p2723d', 'logitech mx master 3',
    'usb c hub 10 in 1',
  ],
  Beauty: [
    'philips oneblade pro', 'oral-b io series 9',
    'braun series 9 pro', 'foreo luna 4', 'ghd platinum plus',
    'waterpik aquarius',
  ],
  Home: [
    'kitchenaid artisan', 'kenwood chef', 'ninja air fryer',
    'instant pot duo', 'nespresso essenza', 'bosch tassimo',
  ],
  Toys: [
    'lego star wars millennium falcon', 'lego technic bugatti',
    'lego icons botanical', 'lego harry potter hogwarts',
  ],
};

let discoveryRunning = false;

function pendingPrice(marketplace, asin) {
  return {
    marketplace,
    basePrice: null,
    shippingPrice: null,
    totalPrice: null,
    currency: '€',
    availabilityStatus: 'available',
    deliveryEstimate: null,
    affiliateUrl: `https://www.${MARKETPLACE_DOMAINS[marketplace]}/dp/${asin}?tag=${FALLBACK_TAGS[marketplace]}`,
    lastChecked: new Date(),
    source: 'deal-discovery',
    needsHydration: true,
  };
}

function productFromCard(card, category, query) {
  const prices = TRACKED_MARKETPLACES.map((marketplace) => {
    if (marketplace !== card.marketplace) return pendingPrice(marketplace, card.asin);
    // Truth-first: search-result cards give us a base price, but we have NOT
    // verified shipping to Malta yet. totalPrice MUST stay null until the
    // hydrator confirms shipping — otherwise the frontend renders an
    // "item-only" figure as a delivered total, breaking the core promise.
    return {
      marketplace,
      basePrice: card.basePrice,
      shippingPrice: null,
      totalPrice: null,
      currency: card.currency || '€',
      availabilityStatus: 'available',
      deliveryEstimate: null,
      affiliateUrl: `https://www.${MARKETPLACE_DOMAINS[marketplace]}/dp/${card.asin}?tag=${FALLBACK_TAGS[marketplace]}`,
      lastChecked: new Date(),
      source: 'deal-discovery-search',
      needsHydration: true,
    };
  });

  return {
    asin: card.asin,
    canonicalTitle: card.title,
    canonicalImage: card.image,
    category,
    featured: false,
    prices,
    sourceQuery: query,
    source: 'deal-discovery',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function shouldDiscover(db, category, query) {
  const key = `v${DISCOVERY_VERSION}:${category}:${query}`.toLowerCase();
  const existing = await db.collection('deal_discovery_runs').findOne({ key });
  if (existing && Date.now() - new Date(existing.ranAt).getTime() < DISCOVERY_TTL_MS) {
    return false;
  }
  return true;
}

async function markDiscoveryRun(db, category, query, found) {
  const key = `v${DISCOVERY_VERSION}:${category}:${query}`.toLowerCase();
  await db.collection('deal_discovery_runs').updateOne(
    { key },
    { $set: { key, category, query, found, ranAt: new Date() } },
    { upsert: true }
  );
}

async function persistCandidate(db, product) {
  await db.collection('products').updateOne(
    { asin: product.asin },
    {
      $setOnInsert: {
        asin: product.asin,
        featured: product.featured,
        prices: product.prices,
        sourceQuery: product.sourceQuery,
        source: product.source,
        createdAt: product.createdAt,
      },
      $set: {
        category: product.category,
        canonicalTitle: product.canonicalTitle,
        canonicalImage: product.canonicalImage,
        updatedAt: new Date(),
      },
    },
    { upsert: true }
  );

  for (const marketplace of TRACKED_MARKETPLACES) {
    await enqueue({
      type: 'hydrate',
      asin: product.asin,
      marketplace,
      priority: PRIORITY.HIGH,
    });
  }
}

export async function discoverHomepageDeals(db) {
  if (discoveryRunning) return;
  discoveryRunning = true;

  try {
    let persisted = 0;
    for (const [category, queries] of Object.entries(CATEGORY_DISCOVERY_QUERIES)) {
      for (const query of queries) {
        if (!(await shouldDiscover(db, category, query))) continue;

        let cards = [];
        try {
          ({ cards } = await searchAllMarketplaces(query, ['DE', 'IT']));
          cards = cards.slice(0, CARDS_PER_QUERY);
        } catch (error) {
          logger.warn({ category, query, err: error.message }, 'Deal discovery search failed');
          continue;
        }

        await markDiscoveryRun(db, category, query, cards.length);

        const seen = new Set();
        for (const card of cards) {
          if (!card.asin || seen.has(card.asin)) continue;
          seen.add(card.asin);
          await persistCandidate(db, productFromCard(card, category, query));
          persisted += 1;
        }
      }
    }

    if (persisted > 0) {
      logger.info({ persisted }, 'Homepage deal discovery enqueued candidates');
    }
  } finally {
    discoveryRunning = false;
  }
}
