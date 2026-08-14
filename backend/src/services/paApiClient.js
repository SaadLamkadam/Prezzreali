/**
 * Amazon Product Advertising API 5.0 client.
 *
 * Uses AWS Signature V4 signing over HTTPS — no SDK required. Covers the
 * GetItems operation which returns structured price + availability data for
 * known ASINs without triggering bot-detection pages.
 *
 * Credentials required (set in backend/.env):
 *   AMAZON_PAAPI_ACCESS_KEY   — AWS access key ID from Associates → PA API
 *   AMAZON_PAAPI_SECRET_KEY   — AWS secret access key
 *
 * Associate tags are shared with the existing affiliate config. No new env
 * vars needed for tags.
 */

import { createHmac, createHash } from 'node:crypto';
import { logger } from '../utils/logger.js';
import { getAffiliateTag } from '../config/affiliate.js';

// PA API endpoint config per EU marketplace.
const PA_API_CONFIG = {
  DE: { host: 'webservices.amazon.de',  marketplace: 'www.amazon.de',  region: 'eu-west-1' },
  FR: { host: 'webservices.amazon.fr',  marketplace: 'www.amazon.fr',  region: 'eu-west-1' },
  IT: { host: 'webservices.amazon.it',  marketplace: 'www.amazon.it',  region: 'eu-west-1' },
  ES: { host: 'webservices.amazon.es',  marketplace: 'www.amazon.es',  region: 'eu-west-1' },
};

const PATH_GET    = '/paapi5/getitems';
const PATH_SEARCH = '/paapi5/searchitems';
const SERVICE     = 'ProductAdvertisingAPI';
const TARGET_GET    = 'com.amazon.paapi5.v1.ProductAdvertisingAPIv1.GetItems';
const TARGET_SEARCH = 'com.amazon.paapi5.v1.ProductAdvertisingAPIv1.SearchItems';

// Fields we need — price + availability + affiliate URL, plus title for
// confirming the ASIN resolved correctly.
const RESOURCES = [
  'ItemInfo.Title',
  'Offers.Listings.Price',
  'Offers.Listings.Availability.Type',
  'Offers.Listings.Availability.Message',
  'Offers.Listings.DeliveryInfo.IsAmazonFulfilled',
  'Offers.Listings.DeliveryInfo.IsFreeShippingEligible',
  'Offers.Listings.MerchantInfo',
];

// ─── AWS SigV4 signing ────────────────────────────────────────────────────────

function sha256Hex(data) {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function getSigningKey(secret, dateStamp, region) {
  const kDate    = hmacSha256(`AWS4${secret}`, dateStamp);
  const kRegion  = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, SERVICE);
  return hmacSha256(kService, 'aws4_request');
}

function signRequest({ host, body, accessKey, secretKey, region, path = PATH_GET, target = TARGET_GET }) {
  const now       = new Date();
  const amzDate   = now.toISOString().replace(/[:\-]|\.\d{3}/g, '').slice(0, 15) + 'Z';
  const dateStamp = amzDate.slice(0, 8);

  const signedHeaders = 'content-encoding;content-type;host;x-amz-date;x-amz-target';
  const canonicalHeaders =
    `content-encoding:amz-1.0\n` +
    `content-type:application/json; charset=utf-8\n` +
    `host:${host}\n` +
    `x-amz-date:${amzDate}\n` +
    `x-amz-target:${target}\n`;

  const canonicalRequest = [
    'POST',
    path,
    '',
    canonicalHeaders,
    signedHeaders,
    sha256Hex(body),
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${SERVICE}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(secretKey, dateStamp, region);
  const signature  = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    'content-encoding': 'amz-1.0',
    'content-type': 'application/json; charset=utf-8',
    host,
    'x-amz-date': amzDate,
    'x-amz-target': target,
    authorization,
  };
}

// ─── GetItems call ────────────────────────────────────────────────────────────

/**
 * Fetch price + availability for up to 10 ASINs from a single marketplace.
 *
 * Returns an array of normalized offer rows — one per ASIN that PA API
 * returned data for. ASINs not found or unavailable are omitted.
 *
 * @param {string[]} asins       — up to 10
 * @param {string}   marketplace — DE | FR | IT | ES
 * @returns {Promise<PaApiItem[]>}
 */
export async function getItems(asins, marketplace) {
  const accessKey = process.env.AMAZON_PAAPI_ACCESS_KEY;
  const secretKey = process.env.AMAZON_PAAPI_SECRET_KEY;

  if (!accessKey || !secretKey) {
    logger.debug({ marketplace }, 'PA API credentials not configured — skipping');
    return [];
  }

  const config = PA_API_CONFIG[marketplace];
  if (!config) {
    logger.warn({ marketplace }, 'PA API: unknown marketplace');
    return [];
  }

  const tag = getAffiliateTag(marketplace);

  const payload = {
    ItemIds: asins.slice(0, 10),
    Resources: RESOURCES,
    PartnerTag: tag,
    PartnerType: 'Associates',
    Marketplace: config.marketplace,
  };

  const body    = JSON.stringify(payload);
  const headers = signRequest({ host: config.host, body, accessKey, secretKey, region: config.region, path: PATH_GET, target: TARGET_GET });
  const url     = `https://${config.host}${PATH_GET}`;

  let json;
  try {
    const res = await fetch(url, { method: 'POST', headers, body });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      logger.warn({ marketplace, status: res.status, text }, 'PA API HTTP error');
      return [];
    }
    json = await res.json();
  } catch (err) {
    logger.warn({ marketplace, err: err.message }, 'PA API request failed');
    return [];
  }

  const items = json?.ItemsResult?.Items ?? [];
  return items.map((item) => normalizeItem(item, marketplace));
}

// ─── Response normalization ───────────────────────────────────────────────────

/**
 * @typedef {object} PaApiItem
 * @property {string}      asin
 * @property {string}      marketplace
 * @property {number|null} basePrice
 * @property {string}      currency
 * @property {string}      availabilityStatus   — 'available' | 'unavailable' | 'unknown'
 * @property {boolean}     isAmazonFulfilled
 * @property {boolean}     isFreeShipping
 * @property {string|null} affiliateUrl
 * @property {string|null} title
 * @property {string}      source               — 'pa-api'
 */
function normalizeItem(item, marketplace) {
  const asin    = item.ASIN ?? null;
  const title   = item.ItemInfo?.Title?.DisplayValue ?? null;
  const detail  = item.DetailPageURL ?? null;

  // Build affiliate URL: the DetailPageURL Amazon returns already contains the
  // associate tag, but we reconstruct from parts for consistency.
  const tag        = getAffiliateTag(marketplace);
  const host       = PA_API_CONFIG[marketplace]?.marketplace ?? 'www.amazon.de';
  const affiliateUrl = asin ? `https://${host}/dp/${asin}?tag=${tag}` : null;

  // Pick the first (best) listing.
  const listings = item.Offers?.Listings ?? [];
  const listing  = listings[0] ?? null;

  const price  = listing?.Price;
  const avail  = listing?.Availability;

  const basePrice = price?.Amount != null ? Math.round(price.Amount * 100) / 100 : null;
  const currency  = price?.Currency ?? '€';

  const availType = avail?.Type ?? '';
  let availabilityStatus = 'unknown';
  if (availType === 'Now') availabilityStatus = 'available';
  else if (availType === 'IncludingPreorder') availabilityStatus = 'available';
  else if (availType !== '') availabilityStatus = 'unavailable';

  const isAmazonFulfilled = listing?.DeliveryInfo?.IsAmazonFulfilled ?? false;
  const isFreeShipping    = listing?.DeliveryInfo?.IsFreeShippingEligible ?? false;

  return {
    asin,
    marketplace,
    basePrice,
    currency,
    availabilityStatus,
    isAmazonFulfilled,
    isFreeShipping,
    affiliateUrl,
    title,
    source: 'pa-api',
  };
}

// ─── Batch price hydration ────────────────────────────────────────────────────

/**
 * Fetch base prices for up to 10 ASINs from PA API in one call.
 * Returns a map: { [asin]: { basePrice, currency, isAvailable } }
 * Returns empty map when PA API creds are not configured.
 * Never throws — price scraping is the fallback.
 */
export async function hydrateBasePricesViaPaApi(asins, marketplace) {
  if (!process.env.AMAZON_PAAPI_ACCESS_KEY) return {};

  const asinBatch = asins.slice(0, 10);
  try {
    const items = await getItems(asinBatch, marketplace);
    const result = {};
    for (const item of items) {
      if (item.asin && item.basePrice !== null) {
        result[item.asin] = {
          basePrice: item.basePrice,
          currency: item.currency || '€',
          isAvailable: item.availabilityStatus === 'available',
          source: 'pa-api',
        };
      }
    }
    return result;
  } catch (err) {
    logger.warn(
      { marketplace, asins: asinBatch, err: err?.message },
      'PA API price hydration failed — falling back to scrape'
    );
    return {};
  }
}

// ─── Browse node taxonomy ─────────────────────────────────────────────────────

/**
 * Amazon browse node IDs for high-gap Malta categories.
 * Keys match SEEDED_CATEGORIES in catalogQuerySeeds.js.
 */
export const BROWSE_NODES = Object.freeze({
  DE: {
    AirConditioning:  '3026036031',
    AirPurifiers:     '427966031',
    Printers:         '429886031',
    Laptops:          '340843031',
    Monitors:         '429878031',
    Smartphones:      '1101660',
    Tablets:          '1101660',
    SmartHome:        '569604',
    Vacuums:          '1981338031',
    CoffeeMachines:   '3109496031',
  },
  IT: {
    AirConditioning:  '1571294031',
    AirPurifiers:     '3730020031',
    Printers:         '410877031',
    Laptops:          '801279031',
    Monitors:         '801278031',
    Smartphones:      '1865067031',
    SmartHome:        '2504478031',
  },
});

// ─── SearchItems by browse node ───────────────────────────────────────────────

/**
 * Search PA API by browse node, returning up to `itemCount` ASINs.
 *
 * Uses SearchItems operation (different path/target from GetItems).
 *
 * @param {string} marketplace  — DE | IT
 * @param {string} browseNodeId — Amazon browse node ID
 * @param {number} [itemCount]  — items per page, max 10
 * @returns {Promise<PaApiItem[]>}
 */
export async function searchItemsByNode(marketplace, browseNodeId, itemCount = 10) {
  const accessKey = process.env.AMAZON_PAAPI_ACCESS_KEY;
  const secretKey = process.env.AMAZON_PAAPI_SECRET_KEY;

  if (!accessKey || !secretKey) {
    logger.debug({ marketplace }, 'PA API credentials not configured — skipping searchItemsByNode');
    return [];
  }

  const config = PA_API_CONFIG[marketplace];
  if (!config) {
    logger.warn({ marketplace }, 'PA API searchItemsByNode: unknown marketplace');
    return [];
  }

  const tag = getAffiliateTag(marketplace);

  const payload = {
    BrowseNodeId: browseNodeId,
    Resources: RESOURCES,
    PartnerTag: tag,
    PartnerType: 'Associates',
    Marketplace: config.marketplace,
    ItemCount: Math.min(10, Math.max(1, itemCount)),
    SortBy: 'Relevance',
  };

  const body    = JSON.stringify(payload);
  const headers = signRequest({
    host: config.host,
    body,
    accessKey,
    secretKey,
    region: config.region,
    path: PATH_SEARCH,
    target: TARGET_SEARCH,
  });
  const url = `https://${config.host}${PATH_SEARCH}`;

  let json;
  try {
    const res = await fetch(url, { method: 'POST', headers, body });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      logger.warn({ marketplace, browseNodeId, status: res.status, text }, 'PA API SearchItems HTTP error');
      return [];
    }
    json = await res.json();
  } catch (err) {
    logger.warn({ marketplace, browseNodeId, err: err.message }, 'PA API SearchItems request failed');
    return [];
  }

  const items = json?.SearchResult?.Items ?? [];
  return items.map((item) => normalizeItem(item, marketplace));
}
