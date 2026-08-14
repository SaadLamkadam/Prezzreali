/**
 * Product hydrator — fetches an Amazon product page using a Malta-context
 * guest session and extracts a normalized price update for the catalog.
 *
 * Returns a price row with:
 *   - basePrice            (item price)
 *   - shippingPrice        (Malta shipping if exposed; null if Amazon hides it)
 *   - totalPrice           (basePrice + shippingPrice when both known)
 *   - availabilityStatus   (available | restricted | no_malta_shipping |
 *                           hard_unavailable | not_sold_here)
 *   - deliveryEstimate     (textual e.g. "5-7 business days")
 *
 * Honesty rule: when Malta shipping isn't extractable, shippingPrice and
 * totalPrice stay null. We never invent shipping numbers or present item-only
 * price as delivered price.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import {
  getMaltaClient,
  resetSession,
  isMarketplaceBlocked,
  recordMarketplaceFailure,
  recordMarketplaceSuccess,
  recordMarketplaceMetric,
} from './amazonSession.js';
import { buyboxFingerprint, writeShippingCache, readShippingCache } from './shippingCache.js';
import { recordFailedOutcome } from './failureCache.js';
import { logger } from '../utils/logger.js';
import { normalizeAmazonCategory } from '../utils/normalizeCategory.js';
// Single source of truth — see backend/src/config/affiliate.js. Production
// fails to start without all 4 marketplace env vars set.
import { AFFILIATE_TAGS as FALLBACK_TAGS } from '../config/affiliate.js';
import { getItems as paApiGetItems } from './paApiClient.js';
import { recordMaltaContextOutcome } from './workerMetrics.js';
import { isMaltaPageContextConfirmed, classifyMaltaPageContext, recordPageContextOutcome } from './maltaContextVerifier.js';

// Dev-only capture mode: when DUMP_HYDRATION_FAILURES=1, write the raw HTML
// of any hydration whose shippingOutcome != 'ok' to dev-captures/, named
// <asin>-<marketplace>-<outcome>-<ts>.html. Lets us build regression
// fixtures without scraping by hand. Off in production.
const DUMP_FAILURES = process.env.DUMP_HYDRATION_FAILURES === '1';
const SAMPLE_RATE = parseFloat(process.env.DUMP_HYDRATION_SAMPLE_RATE || '0');
const SNAPSHOT_SAMPLE_RATE = parseFloat(process.env.SNAPSHOT_SAMPLE_RATE || '0.01'); // 1% default
const CAPTURE_DIR = path.resolve(process.cwd(), 'dev-captures');
let captureDirEnsured = false;

async function ensureCaptureDir() {
  if (captureDirEnsured) return;
  await fs.mkdir(CAPTURE_DIR, { recursive: true });
  captureDirEnsured = true;
}

async function dumpCapture(asin, marketplace, outcome, html) {
  const isFailure = outcome !== 'ok';
  const shouldDump = isFailure ? DUMP_FAILURES : (SAMPLE_RATE > 0 && Math.random() < SAMPLE_RATE);
  if (!shouldDump) return;
  try {
    await ensureCaptureDir();
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${asin}-${marketplace}-${outcome}-${ts}.html`;
    await fs.writeFile(path.join(CAPTURE_DIR, filename), html, 'utf8');
    logger.info({ asin, marketplace, outcome, filename }, 'Hydration capture dumped');
  } catch (err) {
    // Capture is a debugging aid — never let it break hydration.
    logger.warn({ err: err.message }, 'Hydration capture write failed');
  }
}

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};


// Reuse the same price normalizer logic as the search-card parser
function parsePriceText(priceText) {
  if (!priceText) return { basePrice: null, currency: null };
  const symbolMatch = priceText.match(/([£€$])/);
  const currency = symbolMatch ? symbolMatch[1] : null;
  const cleaned = priceText.replace(/[^0-9.,-]/g, '');
  if (!cleaned) return { basePrice: null, currency };
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized;
  if (lastComma > lastDot) normalized = cleaned.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma) normalized = cleaned.replace(/,/g, '');
  else normalized = cleaned;
  const parsed = parseFloat(normalized);
  return { basePrice: Number.isFinite(parsed) ? parsed : null, currency };
}

// Phrases Amazon shows on product pages that mean the item won't ship to MT
const NO_MALTA_PATTERNS = [
  /this item cannot be shipped to your selected delivery location/i,
  /cannot be delivered to malta/i,
  /does not ship to malta/i,
  /Lieferung nach Malta nicht möglich/i,           // DE
  /non spedibile a Malta/i,                          // IT
  /ne peut pas être livré à Malta/i,                 // FR
  /no se puede enviar a Malta/i,                     // ES
];

const HARD_UNAVAIL_PATTERNS = [
  /currently unavailable/i,
  /derzeit nicht verfügbar/i,                        // DE
  /attualmente non disponibile/i,                    // IT
  /actuellement indisponible/i,                      // FR
  /actualmente no disponible/i,                      // ES
];

const NOT_SOLD_HERE_PATTERNS = [
  /Looking for something\?/i,
  /We're sorry\.\s*The Web address you entered is not a functioning page/i,
];

/**
 * Canonical list of availability statuses the hydrator may produce.
 * Pinned as a frozen tuple so a future change to the classifier MUST
 * land alongside an update here — and to the matching frontend type.
 *
 * Mirror of `AvailabilityStatus` in `src/types/product.ts`. The two are
 * verified to stay in sync by `productHydrator.test.js`.
 */
export const VALID_AVAILABILITY_STATUSES = Object.freeze([
  'available',
  'restricted',
  'no_malta_shipping',
  'hard_unavailable',
  'not_sold_here',
]);

/**
 * Parse a delivery estimate string into the maximum plausible day count.
 *
 * Handles English, German, Italian, French, and Spanish day-count phrases
 * (e.g. "5 days", "3-7 days", "5 Tagen", "fra 5 giorni", "en 5 jours",
 * "en 5 días"). Returns the largest integer in the string that falls in a
 * plausible delivery range (1..365). Returns null when the string contains
 * only date phrases like "Lun. 18 mai" or "May 18" without a day count.
 *
 * Conservative on purpose: if any integer day count can be extracted we
 * use the max, which is the worst case the user would actually experience.
 */
export function parseDeliveryDays(estimate) {
  if (estimate === null || estimate === undefined) return null;
  const s = String(estimate);
  if (!s) return null;

  // Day-count phrases must include a localized "day" unit immediately after
  // the digit run. Date phrases like "May 18" or "Lun. 18 mai" don't pair an
  // integer with a day unit, so they correctly yield null.
  const unitPattern =
    /(\d+)\s*(?:business\s+|working\s+|werk\s*)?(?:days?|tage(?:n)?|jours?(?:\s+ouvr[ée]s?)?|giorni(?:\s+lavorativi)?|d[ií]as(?:\s+laborables)?)\b/gi;

  const candidates = [];
  let match;
  while ((match = unitPattern.exec(s)) !== null) {
    const n = Number.parseInt(match[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 365) {
      candidates.push(n);
    }
  }

  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

/**
 * Plausible Amazon retail price range for a single ASIN basePrice.
 *
 * Catches bot-degraded sessions that return wildly-wrong numbers (e.g. a
 * scraper that latches onto a 0.01€ rounding artifact, or a 5-digit
 * installment total reported as the buybox price). Anything outside
 * [€0.50, €50,000] is almost certainly an extraction bug, not a real offer.
 */
export function isPricePlausible(basePrice) {
  if (basePrice === null || basePrice === undefined) return false;
  if (typeof basePrice !== 'number' || !Number.isFinite(basePrice)) return false;
  if (basePrice < 0.5) return false;
  if (basePrice > 50000) return false;
  return true;
}

/**
 * Returns true when `price` is consistent with sibling marketplace prices for
 * the same ASIN (i.e. not an outlier). A price is flagged when it is < 40% or
 * > 250% of the median of all valid sibling prices.
 *
 * For the SAME ASIN across EU marketplaces, prices realistically vary by VAT +
 * local pricing — rarely beyond ~0.4x–2.5x of the median. Anything outside that
 * is almost always a wrong-DOM-node scrape (accessory / coupon / installment /
 * a different listing). Tightened from 0.2x–5x after a €18.68 row for a ~€74
 * coffee machine (0.25x) slipped the old band ("better tight than false" — a
 * false positive only nulls + re-queues, never deletes). Returns true when
 * there are fewer than 2 valid siblings — not enough signal to decide.
 */
export function isCrossMarketplaceConsistent(price, siblingPrices) {
  if (!Array.isArray(siblingPrices) || siblingPrices.length < 2) return true;
  if (price === null || !Number.isFinite(price)) return false;

  const valid = siblingPrices.filter(
    (p) => p !== null && Number.isFinite(p) && p > 0
  );
  if (valid.length < 2) return true;

  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];

  if (median === 0) return true;

  const ratio = price / median;
  return ratio >= 0.4 && ratio <= 2.5;
}

export function classifyAvailability($, html, { maltaContextConfirmed = true } = {}) {
  // "Looking for something?" is a full-page state, so a global match is OK
  // (it only appears as the page H1, not inside related-product strips).
  if (NOT_SOLD_HERE_PATTERNS.some((re) => re.test(html.slice(0, 5000)))) {
    return 'not_sold_here';
  }

  // Buy-box scoped: don't let "Currently unavailable" on a related product
  // card downgrade the actual product we're hydrating.
  const buyBoxScope = [
    $('#availability').text(),
    $('#outOfStock').text(),
    $('#availabilityInsideBuyBox_feature_div').text(),
    $('#buybox').text(),
    $('#desktop_buybox').text(),
    $('#partialStateBuybox').text(),
  ]
    .filter(Boolean)
    .join('\n');

  if (HARD_UNAVAIL_PATTERNS.some((re) => re.test(buyBoxScope))) return 'hard_unavailable';
  if (NO_MALTA_PATTERNS.some((re) => re.test(buyBoxScope))) return 'no_malta_shipping';

  // Also check the small alternate-shipping notice block
  const altShippingScope = $('#exportsCommunication_feature_div, #alternatePurchase').text();
  if (NO_MALTA_PATTERNS.some((re) => re.test(altShippingScope))) return 'no_malta_shipping';

  const buyBoxLower = buyBoxScope.toLowerCase();
  if (/in stock|auf lager|disponibile|en stock|en estoque/.test(buyBoxLower)) {
    return 'available';
  }
  if (/only \d+ left|nur noch \d+|solo \d+/i.test(buyBoxLower)) return 'restricted';

  // No explicit signal in the buy box.
  // When Malta context is unconfirmed, we cannot trust in-stock signals that are
  // really domestic availability — downgrade to restricted rather than lying.
  if (!maltaContextConfirmed) return 'restricted';
  return 'available';
}

/**
 * Collect every text region that may contain Malta-shipping info.
 * Returned as one normalised string (whitespace collapsed).
 *
 * Amazon renders prices as twin spans — one visible, one `.a-offscreen` for
 * screen readers — so a naive `.text()` produces things like
 * "€38.81€38 81 delivery 4 - 8 May", which then breaks any regex that
 * expects "<price><whitespace>delivery". We clone the relevant nodes,
 * strip the offscreen siblings, and only then collect text.
 */
function collectShippingText($) {
  const selectors = [
    '#amazonGlobal_feature_div',
    '#shippingMessageInsideBuyBox_feature_div',
    '#priceBadging_feature_div',
    '#delivery-message',
    '#deliveryBlockMessage',
    '#mir-layout-DELIVERY_BLOCK',
    '#mir-layout-DELIVERY_BLOCK_0',
    '#mir-layout-DELIVERY_BLOCK_1',
    '#mir-layout-DELIVERY_BLOCK_2', // Issue 4: FR redesign 2025, 3rd delivery block slot
    '#ddmDeliveryMessage',
    '#fast-track-message',
    '#contextualIngressPt',
    '#priceblock_shippingmessage',
    '[data-csa-c-content-id="DEXUnifiedCXPDM"]',
    '[data-feature-name="deliveryBlock"]',
    // Newer DE/IT/FR/ES layouts seen on beauty/health PDPs (e.g. Medicube).
    // The buy-box shipping line moved out of #delivery-message into a tabular
    // block, and the corePriceDisplay block sometimes carries the only
    // delivery cost callout on slim mobile-first templates.
    '#tabular-buybox',
    '#corePriceDisplay_desktop_feature_div',
    '#shipping-message',
    '#deliveryBlockSelectAddress_feature_div',
    '#promiseAsin-feature-div',
    '#deliverySla_feature_div', // Issue 4: New DE layout mid-2025+
    '#dynamicDeliveryBadge_feature_div', // Issue 4: Prime badge with delivery date
    '[data-csa-c-slot-id="delivery-block"]', // Issue 4: CSA layout (Amazon.it 2026 test)
    '[data-feature-name="delivery"]',
    '[data-feature-name="DEXUnifiedCXPDM"]',
    // Newer CSA component architecture — delivery cost rendered in typed element nodes
    '[data-csa-c-slot-id="delivery-message"] [data-csa-c-type="element"]',
    '[data-csa-c-slot-id="delivery-block"] [data-csa-c-type="element"]',
    // Redesigned DE/IT/FR layouts using the v2 delivery block (seen late 2025)
    '.delivery-block-v2 .a-color-secondary',
    '.delivery-block-v2 .a-size-base',
  ];

  const parts = [];
  const seen = new WeakSet();
  for (const sel of selectors) {
    $(sel).each((_, el) => {
      if (seen.has(el)) return;
      seen.add(el);
      const $el = $(el).clone();
      $el.find('.a-offscreen').remove();
      const text = $el.text();
      if (text) parts.push(text);
    });
  }

  return parts
    .join(' \n ')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract Malta shipping cost. Handles formats observed in the wild:
 *   - "€8.60 Delivery Monday, 4 May"        (IT, ES with Malta context)
 *   - "€8.19 delivery Monday, 4 May"        (lower-case variant)
 *   - "+ €12.99 shipping"                    (UK)
 *   - "Versand: 8,50 €"                      (DE)
 *   - "Spedizione: 5,99 €"                   (IT)
 *   - "FREE delivery" / "Kostenlose Lieferung" → 0
 */
// Price token: €38.81 / €38,81 / EUR 38.81 / 38,81 € / £8.50 / $5
const PRICE_TOKEN = /(?:[£€$]|EUR|USD|GBP)\s*[0-9]+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?\s*(?:[£€$]|EUR|USD|GBP)/gi;

/**
 * Tiered Malta-shipping extractor. Returns BOTH the numeric price AND the
 * pattern source that produced it, so the UI can distinguish:
 *   - 'confirmed' — Amazon explicitly stated the figure (Pattern A/B/C
 *                    or unconditional FREE phrase).
 *   - null        — No shipping info at all.
 *
 * Honesty rule: only Amazon-stated free delivery returns €0. A delivery date
 * without a shipping line is not proof of free Malta shipping, so it returns
 * null and the UI may show item price only, never a delivered total.
 */
// When extracted shipping exceeds this fraction of the item's basePrice, the
// extractor very likely picked the wrong DOM node (e.g. an Amazon Global
// expedited option, an extended-warranty add-on, or a misclassified DOM row).
// Observed in the wild on 2026-05-13: B0FKNNRJW2 Cecotec air fryer, FR
// returned ship=€105.16 on base=€74.92 (1.4x base). Cap nulls these out per
// the Amazon Shipping Truth Rule rather than presenting a fabricated total.
const SUSPICIOUS_SHIPPING_RATIO = 0.5;

function gatherLeadingShippingCandidates(text) {
  const re = /([£€$]\s*[0-9][0-9.,]*|[0-9][0-9.,]*\s*[£€$])[\s ]*(?:delivery|lieferung|spedizione|livraison|envío|envio|consegna|entrega)/gi;
  const out = [];
  for (const m of text.matchAll(re)) {
    const { basePrice } = parsePriceText(m[1]);
    if (basePrice !== null && basePrice >= 0 && basePrice < 500) {
      out.push(basePrice);
    }
  }
  return out;
}

/**
 * @param {object} $ - cheerio instance
 * @param {object} [opts]
 * @param {number|null} [opts.basePrice] - item base price; when present, an
 *   extracted shipping value > basePrice * SUSPICIOUS_SHIPPING_RATIO is nulled
 *   with source='suspicious_high'. Without basePrice the cap is skipped to
 *   preserve callers that scrape shipping in isolation (offer listing pages).
 */
export function extractMaltaShippingWithSource($, opts = {}) {
  const { basePrice: itemBasePrice = null } = opts;
  const text = collectShippingText($);
  if (!text) return { price: null, source: null };

  // Sanity guard wraps every successful return so a misparse on any pattern
  // cannot escape and become a falsely-confirmed shipping line.
  const cap = (price, source) => {
    // Shipping to Malta has a high fixed floor (~€10-€15). A €5 item will legitimately
    // have €10 shipping. We only apply the ratio cap if the shipping itself is notably
    // expensive (e.g., > €20), meaning it's genuinely suspicious, rather than just
    // a cheap item with normal flat-rate postage.
    const MIN_SUSPICIOUS_SHIPPING_FLOOR = 20.0;
    
    if (
      itemBasePrice != null &&
      itemBasePrice > 0 &&
      price != null &&
      price > MIN_SUSPICIOUS_SHIPPING_FLOOR &&
      price > itemBasePrice * SUSPICIOUS_SHIPPING_RATIO
    ) {
      return { price: null, source: 'suspicious_high' };
    }
    return { price, source };
  };

  // Free delivery — must NOT be a conditional/threshold offer (e.g.
  // "FREE delivery on your first order over €25"). Treating those as €0
  // shipping silently lies to the user about the real total. We require
  // the free-delivery phrase AND no "on orders over"/"minimum"/"first" qualifier
  // within a 60-char window around the match.
  // All confirmed free-delivery phrases across DE/IT/FR/ES and English.
  // Keep alternatives in specificity order (longer phrases before shorter
  // prefixes) so the regex engine anchors on the most precise match.
  const freeMatch = text.match(
    /(?:free delivery|free shipping|kostenlose[rs]?\s+(?:lieferung|versand)|gratis(?:versand| versand)|portofrei|spedizione\s+(?:gratuita|gratis|offerta)|consegna\s+(?:gratuita|gratis)|env[ií]o\s+(?:gratis|gratuito)|entrega\s+(?:gratis|gratuita)|livraison\s+(?:gratuite|offerte|offert)|GRATUITE?\b)/i
  );
  if (freeMatch) {
    const windowStart = Math.max(0, (freeMatch.index ?? 0) - 60);
    const windowEnd = (freeMatch.index ?? 0) + freeMatch[0].length + 120;
    const window = text.slice(windowStart, windowEnd);
    const isConditional = /(\bprime\b|on (?:eligible )?(?:orders? )?over|on your first|eligible orders?|with prime|for prime members?|über|ab\s*(?:\d|bestellungen|einem)|sopra|superiore a|ordini superiori|premier achat|primer pedido|pedidos superiores|à partir de|a partir de|minimum|mindestbestellwert|con prime|sólo prime|pour les membres|con abbonamento|abbonati prime|prime-mitglieder|kostenlose lieferung für prime)/i.test(window);
    if (!isConditional) return cap(0, 'confirmed');
    // Otherwise fall through — the real shipping number is elsewhere in the text.
  }

  // Pattern A: leading amount before "delivery/lieferung/spedizione/...".
  // Gather ALL candidates (pages with multiple delivery options used to
  // pick whichever appeared first in the joined text, which on FR was
  // commonly the expedited row) and prefer the LOWEST plausible value.
  const leadingCandidates = gatherLeadingShippingCandidates(text);
  if (leadingCandidates.length > 0) {
    const isCrossBorderMalta = /(?:delivery|lieferung|livraison|envío|consegna)\s*(?:by\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|may|juni|july|august|september|oktober|mai|avril|mayo|giugno|luglio|agosto|settembre|ottobre).*?(?:\d{1,2}\s*-\s*)?\d{1,2}\s+(?:may|juni|luglio|maio|mai)/i.test(text);
    if (!(isCrossBorderMalta && !/(shipping|versand|spedizione|envío|consegna|entrega|frais)/i.test(text))) {
      const lowest = Math.min(...leadingCandidates);
      return cap(lowest, 'confirmed');
    }
  }

  // Pattern B: "+ €12.99" or "shipping: €8.50" / "Versandkosten: 8,50 €" / "Lieferung für 9,82 €"
  const patB = /(?:\+\s*|shipping|versand(?:kosten)?|lieferung(?:\s+f[üu]r)?|spedizione|env[ií]o|livraison|consegna|entrega(?:\s+[a-zA-Z\u00C0-\u017E]+)*|frais\s+de\s+port)[\s:]*([£€$]\s*[0-9][0-9.,]*|[0-9][0-9.,]*\s*[£€$])/i;
  const labelled = text.match(patB);

  if (labelled) {
    const { basePrice } = parsePriceText(labelled[1]);
    if (basePrice !== null) return cap(basePrice, 'confirmed');
  }

  // Pattern C (proximity fallback): pick any price token within 30 chars
  // before a delivery keyword. Catches cases where the regex anchors fail.
  const deliveryMatches = [...text.matchAll(/(?:delivery|lieferung|spedizione|livraison|env[ií]o|consegna|entrega|versand|shipping)/gi)];
  for (const dm of deliveryMatches) {
    const dStart = dm.index ?? -1;
    if (dStart < 0) continue;
    const window = text.slice(Math.max(0, dStart - 40), dStart);
    const priceMatches = [...window.matchAll(PRICE_TOKEN)];
    if (priceMatches.length > 0) {
      const last = priceMatches[priceMatches.length - 1];
      const { basePrice } = parsePriceText(last[0]);
      if (basePrice !== null && basePrice > 0 && basePrice < 500) {
        return cap(basePrice, 'confirmed');
      }
    }
  }

  return { price: null, source: null };
}

/**
 * Backwards-compatible numeric extractor. Internal callers should prefer
 * `extractMaltaShippingWithSource` so they can record the confidence tier.
 */
export function extractMaltaShipping($) {
  return extractMaltaShippingWithSource($).price;
}

/**
 * Task 2: Scan inline <script> tags for Amazon JSON islands that embed
 * shipping cost before the deferred AJAX call fires. Amazon's React/Alexa
 * island hydration sometimes includes shippingCost/deliveryCharge directly
 * in the page, saving a second round-trip.
 * Returns numeric shipping cost (may be 0 for free) or null.
 */
function extractShippingFromEmbeddedJson(html) {
  const priceKeys = ['shippingCost', 'deliveryCharge', 'shippingPrice', 'shippingAmount', 'deliveryCost'];
  const scriptPattern = /<script[^>]*type=["']?application\/json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptPattern.exec(html)) !== null) {
    const body = m[1].trim();
    if (!/ship|deliver|versand|livraison|spedizion/i.test(body)) continue;
    try {
      const obj = JSON.parse(body);
      for (const key of priceKeys) {
        const val = obj[key];
        if (typeof val === 'number' && val >= 0 && val < 500) return val;
        if (typeof val === 'string') {
          const { basePrice } = parsePriceText(val);
          if (basePrice !== null && basePrice >= 0 && basePrice < 500) return basePrice;
        }
      }
    } catch { /* not valid JSON */ }
  }

  // Also scan inline JS variables: window.XXX = { shippingCost: 8.50 }
  const varPattern = /["'](?:shippingCost|deliveryCharge|shippingPrice|deliveryCost)['"]\s*:\s*([0-9]+(?:[.,][0-9]{1,2})?)/g;
  let vm;
  while ((vm = varPattern.exec(html)) !== null) {
    const val = parseFloat(vm[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 0 && val < 500) return val;
  }
  return null;
}

/**
 * Task 1: Find the AJAX delivery-cost endpoint URL that Amazon defers from
 * the initial page render. Amazon loads shipping cost via a second XHR call
 * after the delivery DATE is painted from SSR — this is why the scraper sees
 * a delivery estimate but no price on certain listings.
 *
 * Looks for:
 *   (A) data-a-dynamic-action="deliveryBlockSelectAddress" attribute payload
 *   (B) window.P.register('aod-atc-buybox', ...) or similar JS registration
 *   (C) Inline script URLs referencing gp/delivery-check or getDeliveryPromise
 */
function extractDeliveryAjaxEndpoint($, html) {
  // Method A: dynamic-action attribute carries a JSON payload with the endpoint
  let endpoint = null;
  $('[data-a-dynamic-action="deliveryBlockSelectAddress"]').each((_, el) => {
    if (endpoint) return;
    const payload =
      $(el).attr('data-a-dynamic-action-data') ||
      $(el).attr('data-action-data') ||
      $(el).attr('data-a-action-data');
    if (!payload) return;
    try {
      const data = JSON.parse(payload);
      if (data.url) endpoint = { url: data.url, params: data.params || {} };
    } catch { /* skip */ }
  });
  if (endpoint) return endpoint;

  // Method B: window.P.register JS widget registration
  const wpPattern = /window\.P\.register\(['"](?:aod-atc-buybox|delivery[-_]?block|deliveryCheck)['"]\s*,\s*(\{[\s\S]{10,500}?\})\s*\)/gi;
  let wm;
  while ((wm = wpPattern.exec(html)) !== null) {
    try {
      const obj = JSON.parse(wm[1]);
      const url = obj.ajaxEndpoint || obj.serviceEndpoint || obj.endpoint;
      if (url) return { url, params: obj.params || {} };
    } catch { /* skip */ }
  }

  // Method C: raw URL reference to delivery-cost endpoints in scripts
  const urlPattern = /["']((?:https?:\/\/[^"']*)?\/gp\/(?:delivery-check|getDeliveryPromise|delivery-cost)[^"'?]*)/gi;
  let um;
  while ((um = urlPattern.exec(html)) !== null) {
    return { url: um[1], params: {} };
  }

  return null;
}

/**
 * Task 1: Fire the AJAX delivery-cost call that Amazon defers from the initial
 * page render, using the same Malta-context session cookie. Returns the numeric
 * shipping cost or null if the endpoint isn't found or the call fails.
 */
async function fetchDeliveryAjaxCost(asin, marketplace, $, html, client) {
  const ep = extractDeliveryAjaxEndpoint($, html);
  if (!ep) return null;

  const host = MARKETPLACE_DOMAINS[marketplace];
  const url = ep.url.startsWith('http') ? ep.url : `https://${host}${ep.url}`;
  try {
    const res = await client.get(url, {
      params: { asin, ...ep.params },
      headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/html, */*' },
      validateStatus: () => true,
      timeout: 8000,
    });
    if (!res.data || res.status >= 400) return null;

    if (typeof res.data === 'object') {
      const priceKeys = ['shippingCost', 'deliveryCharge', 'shippingPrice', 'shippingAmount'];
      for (const key of priceKeys) {
        const val = res.data[key];
        if (typeof val === 'number' && val >= 0) return val;
        if (typeof val === 'string') {
          const { basePrice } = parsePriceText(val);
          if (basePrice !== null) return basePrice;
        }
      }
    } else if (typeof res.data === 'string') {
      const $frag = cheerio.load(res.data);
      const { price } = extractMaltaShippingWithSource($frag);
      if (price !== null) return price;
    }
  } catch (err) {
    logger.debug({ asin, marketplace, err: err?.message }, 'AJAX delivery cost fetch failed');
  }
  return null;
}

/**
 * Task 3: Alternative delivery fragment endpoint using deviceType=web.
 * Different from the AOD offer-listing endpoint — this hits the delivery
 * module directly and sometimes returns JSON with the shipping cost.
 */
async function fetchDeliveryDeviceFragment(asin, marketplace, client) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return null;

  try {
    const res = await client.get(`https://${host}/gp/product/ajax`, {
      params: { asin: asin.toUpperCase(), deviceType: 'web', _: String(Date.now()) },
      headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/html, */*' },
      validateStatus: () => true,
      timeout: 8000,
    });
    if (!res.data || res.status >= 400) return null;

    if (typeof res.data === 'object') {
      const priceKeys = ['shippingCost', 'deliveryCharge', 'shippingPrice', 'deliveryCost'];
      for (const key of priceKeys) {
        const val = res.data[key];
        if (typeof val === 'number' && val >= 0) return val;
        if (typeof val === 'string') {
          const { basePrice } = parsePriceText(val);
          if (basePrice !== null) return basePrice;
        }
      }
    } else if (typeof res.data === 'string' && /ship|deliver|versand|livraison/i.test(res.data)) {
      const $frag = cheerio.load(res.data);
      const { price } = extractMaltaShippingWithSource($frag);
      if (price !== null) return price;
    }
  } catch (err) {
    logger.debug({ asin, marketplace, err: err?.message }, 'Device delivery fragment fetch failed');
  }
  return null;
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function isVerifiedShippingSource(source) {
  return source === 'confirmed' || source === 'cart-simulated';
}

function normalizeFallbackResult(price, source, deliveryEstimate = null) {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  return { price: roundMoney(price), source, deliveryEstimate: deliveryEstimate ?? null };
}

function resolveFromSiblingMarketplaces(marketplaceEvidence = []) {
  const confirmed = marketplaceEvidence
    .filter((row) => row?.verificationTier === 'confirmed')
    .map((row) => row.shippingPrice)
    .filter((price) => typeof price === 'number' && Number.isFinite(price) && price >= 0);

  // A single sibling marketplace is too weak: cross-border postage varies
  // materially by origin country and seller.
  if (confirmed.length < 2) return null;
  const average = confirmed.reduce((sum, price) => sum + price, 0) / confirmed.length;
  return normalizeFallbackResult(average, 'marketplace-inferred');
}

function resolveFromWeightTariff(productFacts = {}) {
  const weightKg = Number(productFacts.weightKg);
  if (!Number.isFinite(weightKg) || weightKg <= 0) return null;

  const category = String(productFacts.category || '').toLowerCase();
  const baseByCategory = {
    electronics: 8.99,
    beauty: 6.99,
    gaming: 8.99,
    home: 12.49,
  };
  const base = baseByCategory[category] ?? 9.99;
  const perKg = weightKg > 2 ? 2.5 : 1.75;
  return normalizeFallbackResult(base + weightKg * perKg, 'weight-tariff-estimated');
}

/**
 * Pure helper: median of the recent `displayedTotal` observations.
 * Exported for unit tests; the public entrypoint is
 * `resolveShippingFromClickVerifications` below.
 */
export function medianClickVerifiedTotal(rows = [], { now = new Date(), maxAgeMs = 30 * 24 * 60 * 60_000, maxRows = 5 } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(nowMs)) return null;
  const fresh = (rows || [])
    .map((r) => ({
      total: r?.displayedTotal,
      observedAtMs: r?.observedAt instanceof Date ? r.observedAt.getTime() : new Date(r?.observedAt).getTime(),
    }))
    .filter(
      (r) =>
        typeof r.total === 'number' &&
        Number.isFinite(r.total) &&
        r.total > 0 &&
        Number.isFinite(r.observedAtMs) &&
        nowMs - r.observedAtMs >= 0 &&
        nowMs - r.observedAtMs <= maxAgeMs,
    )
    .sort((a, b) => b.observedAtMs - a.observedAtMs)
    .slice(0, maxRows);
  if (fresh.length === 0) return null;
  const sorted = fresh.map((r) => r.total).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Reader for the `click_verifications` collection populated by the analytics
 * route. Returns the median of recent user-witnessed delivered totals for a
 * given (asin, marketplace), or null when no fresh observations exist.
 *
 * No HTTP traffic — pure DB read. Use as a low-cost anchor when deciding
 * whether a scraped price needs re-verification.
 */
export async function resolveShippingFromClickVerifications(asin, marketplace, db, opts = {}) {
  if (!db || !asin || !marketplace) return null;
  const maxAgeMs = opts.maxAgeMs ?? 30 * 24 * 60 * 60_000;
  const cutoff = new Date(Date.now() - maxAgeMs);
  const recent = await db
    .collection('click_verifications')
    .find({ asin: String(asin).toUpperCase(), marketplace, observedAt: { $gt: cutoff } })
    .sort({ observedAt: -1 })
    .limit(opts.maxRows ?? 5)
    .toArray();
  const median = medianClickVerifiedTotal(recent, { maxAgeMs, maxRows: opts.maxRows ?? 5 });
  if (median === null) return null;
  return { price: median, source: 'click-verified', observationCount: recent.length };
}

function resolveFromCrowdsourcedClicks(crowdsourcedEvidence = [], now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(nowMs)) return null;

  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
  const fresh = crowdsourcedEvidence
    .filter((row) => row?.source === 'click-through')
    .map((row) => ({
      shippingPrice: row.shippingPrice,
      observedAtMs: new Date(row.observedAt).getTime(),
    }))
    .filter((row) =>
      typeof row.shippingPrice === 'number' &&
      Number.isFinite(row.shippingPrice) &&
      row.shippingPrice >= 0 &&
      Number.isFinite(row.observedAtMs) &&
      nowMs - row.observedAtMs >= 0 &&
      nowMs - row.observedAtMs <= maxAgeMs
    )
    .sort((a, b) => b.observedAtMs - a.observedAtMs);

  if (fresh.length === 0) return null;
  return normalizeFallbackResult(fresh[0].shippingPrice, 'crowdsourced-click');
}

/**
 * Resolve missing Malta shipping using the future fallback tiers, in strict
 * order. This is deliberately evidence-driven and side-effect free except for
 * the optional cart simulator callback, which must be explicitly enabled by
 * the caller because it is the riskiest path operationally.
 */
export async function resolveShippingFromFallbackTiers({
  asin,
  marketplace,
  basePrice,
  deliveryEstimate = null,
  enableCartSimulator = false,
  cartSimulator = null,
  marketplaceEvidence = [],
  productFacts = {},
  crowdsourcedEvidence = [],
  now = new Date(),
} = {}) {
  if (basePrice === null || basePrice === undefined) return null;

  if (enableCartSimulator && typeof cartSimulator === 'function') {
    try {
      const simulated = await cartSimulator({ asin, marketplace, basePrice, deliveryEstimate });
      const resolved = normalizeFallbackResult(
        simulated?.shippingPrice,
        'cart-simulated',
        simulated?.deliveryEstimate ?? deliveryEstimate
      );
      if (resolved) return resolved;
    } catch (err) {
      logger.warn({ asin, marketplace, err: err?.message }, 'Cart simulator shipping fallback failed');
    }
  }

  return (
    resolveFromSiblingMarketplaces(marketplaceEvidence) ||
    resolveFromWeightTariff(productFacts) ||
    resolveFromCrowdsourcedClicks(crowdsourcedEvidence, now)
  );
}

/**
 * Pull out a clean delivery date (no "Order within X hrs" countdown noise).
 *
 * Tries, in order:
 *   1. "delivery <Day>, <Date>" / "lieferung am <Date>" / "consegna <Date>"
 *   2. "Get it <Date>" / "Arrives by <Date>" / "Llega <Date>"
 *   3. "Delivery in 3-5 days" / "Lieferung in 3 Werktagen" / "Livraison sous 4 jours"
 *   4. Date-range "between X and Y" / "tra il X e il Y"
 *
 * Returning the trimmed match is enough — the frontend renders it verbatim.
 */

// EU prepositions that Amazon inserts between the delivery keyword and the actual
// date/count. E.g. "consegna a 3 giorni", "Lieferung für 8", "livraison à 8",
// "entrega por 7 días". The regex captures the preposition as part of the date
// token; we strip it here to produce a user-readable string.
// Single-pass: anchored at start so "para" doesn't eat "paris" mid-string.
const DELIVERY_LEADING_PREP = /^(?:a|al|am|an|à|au|aus|bis|de|del|di|du|el|en|für?|il|la|le|pa|para|per|por|su|sur|zu)\s+/i;

// Month names across all 4 EU languages — used to confirm a capture is a real date.
const HAS_MONTH = /jan|feb|m(?:ar|ai|ärz|ag(?:gio)?|ayo)|apr(?:il[ei]?)?|juin|jun[oi]|jul[yi]?|aug|ago(?:sto)?|sep|ott|oct|nov|dez|dic|d[eé]c/i;
// Day names across all 4 EU languages.
const HAS_DAY_NAME = /mon|tue|wed|thu|fri|sat|sun|lun|mar|mer|jeu|ven|sam|dim|mie|gio|sab|dom|mo\b|di\b|mi\b|do\b|fr\b|so\b/i;

/**
 * Sanitize a raw delivery-date/duration capture.
 *
 * Strips leading EU prepositions, then:
 *  - Pure digit(s)       → "N days"    (e.g. "a 3"  → "3 days")
 *  - Digit range only    → "N–M days"  (e.g. "für 3-5" → "3–5 days")
 *  - Contains month/day  → return as-is after strip
 *  - Anything < 4 chars with no month/day name → null (reject artifact)
 */
function sanitizeDeliveryCapture(raw) {
  if (!raw) return null;
  const s = raw.trim();
  if (!s || !/\d/.test(s)) return null;

  const stripped = s.replace(DELIVERY_LEADING_PREP, '').trim();
  if (!stripped || !/\d/.test(stripped)) return null;

  if (/^\d+$/.test(stripped)) return `${stripped} days`;
  if (/^\d+\s*[-–]\s*\d+$/.test(stripped)) return `${stripped.replace(/\s*-\s*/, '–')} days`;

  if (HAS_MONTH.test(stripped) || HAS_DAY_NAME.test(stripped)) return stripped;

  // Has a digit AND a substantive word (≥ 3 chars, e.g. "giorni", "Tage") → keep.
  if (/[A-Za-zÀ-ÿ]{3,}/.test(stripped)) return stripped;

  // Too short and no date anchor — reject rather than confuse the user.
  return null;
}

/**
 * Final-pass normalization for delivery estimate strings.
 *
 * Converts localized EU phrasings to a clean English form. Defensive — runs
 * after sanitizeDeliveryCapture in case a localized phrase leaks through with
 * a stranded preposition (e.g. "für 7") or a fully-localized "N Tagen".
 *
 *   "für 7"                      → "7 days"
 *   "in 7 Tagen" / "7 Tage(n)"   → "7 days"
 *   "livraison en 7 jours"       → "7 days"
 *   "entrega en 7 días"          → "7 days"
 *   "consegna in 7 giorni"       → "7 days"
 *   bare "7"                     → "7 days"
 *   string starting with "für"   → strip prefix, keep remainder
 *
 * Date strings ("Monday, 4 May", "6 maggio") are returned unchanged.
 */
export function normalizeDeliveryEstimate(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;

  // Strip a leading "für" (with or without trailing token). Idempotent.
  s = s.replace(/^für\s*/i, '').trim();
  if (!s) return null;

  // Localized "N days" phrases — capture digit(s) (or a range) plus a localized
  // day-unit keyword. Optional leading delivery verb + connector preposition.
  const localizedDays = s.match(
    /^(?:lieferung|versand|livraison|env[ií]o|entrega|consegna|spedizione)?\s*(?:in|en|sous|entro|innerhalb von|por|para|à|a)?\s*(\d+(?:\s*[-–]\s*\d+)?)\s*(?:business\s+|working\s+|werk\s*)?(?:days?|tage(?:n)?|jours?(?:\s+ouvr[ée]s?)?|giorni(?:\s+lavorativi)?|d[ií]as(?:\s+laborables)?)\b/i
  );
  if (localizedDays) {
    const n = localizedDays[1].replace(/\s*-\s*/, '–');
    return `${n} days`;
  }

  // Bare digit or digit-range → "N days".
  if (/^\d+$/.test(s)) return `${s} days`;
  if (/^\d+\s*[-–]\s*\d+$/.test(s)) return `${s.replace(/\s*-\s*/, '–')} days`;

  return s;
}

export function extractDeliveryEstimate($) {
  const text = collectShippingText($);
  if (!text) return null;

  // 1. Date-range "between X and Y" — checked first because the dated regex
  //    below would otherwise greedily swallow the first half ("between 4 May").
  const between = text.match(
    /(?:between|tra il|entre el|entre le|zwischen dem)\s+([0-9]{1,2}\s*[A-Za-zÀ-ÿ.]+)\s+(?:and|e il|y el|et le|und dem)\s+([0-9]{1,2}\s*[A-Za-zÀ-ÿ.]+)/i
  );
  if (between) return `${between[1].trim()} – ${between[2].trim()}`;

  // 2. Relative-day ranges ("in 3-5 working days") — also checked early so
  //    a leading "delivery" keyword doesn't push us into the dated branch.
  const relative = text.match(
    /(?:delivery|lieferung|livraison|consegna|entrega|spedizione)\s+(?:in|sous|en|entro|innerhalb von)\s+(\d+(?:\s*[-–]\s*\d+)?\s*(?:business\s+|working\s+|werk)?(?:days?|tage|tagen|jours\s+ouvr[ée]s?|jours|giorni(?:\s+lavorativi)?|d[ií]as(?:\s+laborables)?))/i
  );
  if (relative) return normalizeDeliveryEstimate(sanitizeDeliveryCapture(relative[1]));

  // 3. Date-anchored delivery line. Three sub-shapes:
  //    a) "Monday, 4 May"           — word, optional comma, digit, word
  //    b) "Tuesday, May 6"          — word, comma, word, digit
  //    c) "6 May" / "6 maggio"      — digit-leading
  const dated = text.match(
    /(?:delivery|lieferung am|lieferung|spedizione|livraison|entrega|consegna)\s+([A-Za-zÀ-ÿ]+,?\s+[A-Za-zÀ-ÿ]+\s+[0-9]{1,2}|[A-Za-zÀ-ÿ]+,?\s*[0-9]{1,2}(?:\s*[-–]\s*[0-9]{1,2})?(?:\s+[A-Za-zÀ-ÿ]+)?|[0-9]{1,2}\s+[A-Za-zÀ-ÿ]+)/i
  );
  if (dated) {
    const result = sanitizeDeliveryCapture(dated[1]);
    if (result) return normalizeDeliveryEstimate(result);
  }

  // 4. "Get it / Arrives / Llega <Date>" — supports the same three shapes.
  const arrives = text.match(
    /(?:get it|arrives(?:\s+by)?|expected|llega|recibe)\s+(?:by\s+)?([A-Za-zÀ-ÿ]+,?\s+[A-Za-zÀ-ÿ]+\s+[0-9]{1,2}|[A-Za-zÀ-ÿ]+,?\s*[0-9]{1,2}(?:\s*[-–]\s*[0-9]{1,2})?(?:\s+[A-Za-zÀ-ÿ]+)?|[0-9]{1,2}\s+[A-Za-zÀ-ÿ]+)/i
  );
  if (arrives) {
    const result = sanitizeDeliveryCapture(arrives[1]);
    if (result) return normalizeDeliveryEstimate(result);
  }

  return null;
}

// DOM contexts whose `.a-offscreen` text is NOT the buy-box price.
// On obscure-brand pages with deal callouts, strike-through MSRPs, and
// "save €X" badges, the generic `.a-price` selector matches all of them
// and we'd pick the smallest number first. Production case that motivated
// this list: B0GXHMQT9T (Wireless Bluetooth Headphones) where ES/FR
// scraped €23.99 (a coupon callout) while DE/IT correctly scraped €89/€129.
const PRICE_EXCLUDE_CLASSES = [
  'a-text-strike',     // strikethrough list price
  'a-text-price',      // wraps strikethroughs and "was" prices
  'savingsPercentage', // "Save 30%" badge
  'apex_dp_savings',   // savings call-out container
  'reinventPriceSavingsPercentageMargin',
  'priceBlockSavingsString',
  // Installment / monthly-payment widgets. Observed on Amazon.it TV PDPs
  // where a 55" QLED whose buy-box price was ~€300 scraped €24.84 because
  // the Klarna/Cofidis rate widget rendered first inside the price block
  // (B0BKGT1DPT, 2026-05-13). These markers cover the EU locales:
  'installmentRetailPrice',
  'installmentCalculator',
  'monthlyPayment',
  // Per-unit / per-volume price callouts on beauty & health PDPs. Amazon renders
  // a "€2.00 per unit" or "€29.96/100ml" tile BEFORE the buy-box in DOM order;
  // pickFirstValidPriceEl hits it first and returns the per-unit price instead of
  // the real item price. Adding these ancestor classes blocks that extraction path.
  // NOTE: 'a-size-small' and 'a-color-secondary' are excluded only when they appear
  // as ANCESTORS (checked by isInExcludedContext walking up 5 levels) — the buy-box
  // price itself is never inside these ancestor containers. This is safe.
  'unitPricingBlock',   // Amazon's per-unit price container
  'unit-price',         // observed on beauty/health PDPs
  'pricePerUnit',       // some DE/IT layouts
  // NOTE: 'a-size-small' intentionally omitted here — it is too broad and appears
  // on many non-price elements. The aria-label and csaId checks in isInExcludedContext
  // are sufficient to block per-unit prices without this class.
  // NOTE: 'a-color-secondary' intentionally omitted — it is used for per-ml callouts
  // but also appears on many legitimate secondary text elements near the buy-box.
  // NOTE: 'a-color-price' intentionally omitted — Amazon repurposed this class
  // for the main buy-box price across all 2024-2025 EU layouts (DE/IT/FR/ES).
  // Keeping it caused 54% null-basePrice rate on correctly-hydrated products.
  // The remaining exclusions above are sufficient to block savings badges.
];

// Ancestor IDs that wrap installment / financing widgets across EU locales.
// Each Amazon marketplace renders these into its own feature_div slot, but
// the id stems are stable enough that prefix matching catches all variants.
const PRICE_EXCLUDE_ID_PREFIXES = [
  'installmentCalculator',
  'installment_feature_div',
  'klarna',
  'cofidis',
  'monthlyInstallment',
  // Per-unit price ID stems observed on beauty/health PDPs across EU locales.
  'unitPrice',
  'pricePerUnit',
  'a-unit-price',
];

function isInExcludedContext($, $el) {
  // Walk up the DOM. If any ancestor (within 5 levels) carries a class
  // in PRICE_EXCLUDE_CLASSES, treat the price text as a non-buybox value.
  let current = $el;
  for (let i = 0; i < 5 && current.length > 0; i++) {
    const cls = current.attr('class') || '';
    for (const bad of PRICE_EXCLUDE_CLASSES) {
      if (cls.includes(bad)) return true;
    }
    const id = (current.attr('id') || '').toLowerCase();
    for (const bad of PRICE_EXCLUDE_ID_PREFIXES) {
      if (id.startsWith(bad.toLowerCase())) return true;
    }
    // Some markups wrap savings text in <span aria-label="You Save…">
    const aria = (current.attr('aria-label') || '').toLowerCase();
    if (aria.startsWith('save ') || aria.includes('you save')) return true;
    if (aria.includes('installment') || aria.includes('per month') || aria.includes('rate')) {
      return true;
    }
    // Per-unit / per-volume callout aria-labels on beauty & health PDPs.
    if (
      aria.includes('per 100') ||
      aria.includes('/100ml') ||
      aria.includes('per unit') ||
      aria.includes('per item') ||
      aria.includes('/unit')
    ) return true;
    // data-csa-c-* attributes Amazon uses to mark installment slots.
    const csaId = (current.attr('data-csa-c-content-id') || '').toLowerCase();
    if (csaId.includes('installment') || csaId.includes('monthly')) return true;
    if (csaId.includes('unit-price') || csaId.includes('unitprice')) return true;
    current = current.parent();
  }
  return false;
}

// Read a price from an `.a-price` element, preferring its `.a-offscreen`
// child when present. Real Amazon pages (observed: amazon.it/dp/B0BDJ6QBTL)
// sometimes render the buy-box `.a-price` with an EMPTY `.a-offscreen` and
// only the visible symbol/whole/fraction spans. Falling back to the parent
// `.text()` rebuilds the price from those spans (cheerio concatenates
// "€" + "97" + "," + "02" → "€97,02") which `parsePriceText` already
// handles. Skips elements whose ancestors carry exclusion classes.
function readPriceFromPriceEl($, $priceEl) {
  if (isInExcludedContext($, $priceEl)) return { basePrice: null, currency: null };
  const offscreen = $priceEl.find('.a-offscreen').first().text().trim();
  if (offscreen) {
    const parsed = parsePriceText(offscreen);
    if (parsed.basePrice !== null) return parsed;
  }
  const visible = $priceEl.text();
  if (visible) {
    const parsed = parsePriceText(visible);
    if (parsed.basePrice !== null) return parsed;
  }
  return { basePrice: null, currency: null };
}

function pickFirstValidPriceEl($, $priceElements) {
  for (const el of $priceElements.toArray()) {
    const result = readPriceFromPriceEl($, $(el));
    if (result.basePrice !== null) return result;
  }
  return { basePrice: null, currency: null };
}

/**
 * Detect whether the buy-box offer is sold/shipped by Amazon itself (vs a
 * third-party marketplace seller). Pure, cheerio-only (per the Amazon HTML
 * Parsing Rule — selectors, never raw-HTML substring matching).
 *
 * Why it matters: third-party sellers almost always charge higher, less
 * predictable shipping to Malta, so a marginally-cheaper 3rd-party item often
 * costs more delivered. The ranking prefers Amazon-sold offers ("Amazon choice
 * first"), so we capture the signal at scrape time.
 *
 * Returns:
 *   true  — confidently Amazon-sold ("Sold by Amazon" in any locale)
 *   false — a named non-Amazon seller holds the buy-box
 *   null  — unknown (no merchant block found); ranking treats null as neutral
 *
 * Localized "sold by" labels: DE Verkauf durch · IT Venduto da · FR Vendu par ·
 * ES Vendido por · EN Sold by.
 */
const SOLD_BY_LABEL = /(sold by|verkauf durch|venduto da|vendu par|vendido por)/i;
const SOLD_BY_AMAZON = /(sold by|verkauf durch|venduto da|vendu par|vendido por)\s*:?\s*amazon/i;

export function extractBuyBoxSeller($) {
  const region = $('#merchant-info, #tabular-buybox, #fulfillerInfoFeature_feature_div, #merchantInfoFeature_feature_div, #sellerProfileTriggerId')
    .map((_, el) => $(el).text())
    .get()
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!region) return null;

  if (SOLD_BY_AMAZON.test(region)) return true;

  // A named third-party seller link that isn't Amazon → not Amazon-sold.
  const sellerLink = $('#sellerProfileTriggerId').text().trim();
  if (sellerLink && !/amazon/i.test(sellerLink)) return false;

  // "Dispatched from and sold by Amazon" style blocks that name Amazon as the seller.
  if (SOLD_BY_LABEL.test(region) && /amazon/i.test(region)) return true;

  return null;
}

export function extractPrice($) {
  // Strict containers first. Inside each, prefer the .priceToPay element
  // (Amazon's apex buy-box class) — this defends against cross-sell and
  // accessory listings that appear earlier in document order.
  // List ordered by specificity: newest layouts first, legacy IDs last.
  const strictContainers = [
    '#corePriceDisplay_desktop_feature_div',
    '#corePrice_feature_div',
    '#apex_desktop',
    // 2025+ EU layouts: price moved into the tabular buybox or a dedicated
    // CSA element when the product has a deal or a Prime price variant.
    '#tabular-buybox-truncator',
    '#tabbedBuybox',
    '[data-csa-c-slot-id="apex-price"]',
    // 2025+ FR/ES accordion buybox: amazon.fr wraps the buy-box price inside
    // an apex newAccordionRow row instead of (or in addition to) the legacy
    // corePrice containers. Observed on amazon.fr PDP where €58,99 was only
    // reachable via the accordion container — missing this selector returned
    // null basePrice even though the price was clearly in the DOM.
    '#apex_desktop_newAccordionRow',
    '#newAccordionRow_0_AccordionRow',
    '#corePrice_desktop',
    '#buybox',
    '#desktop_buybox',
  ];
  for (const sel of strictContainers) {
    const $container = $(sel).first();
    if ($container.length === 0) continue;
    const $pay = $container.find('.a-price.priceToPay, .priceToPay .a-price');
    const fromPay = pickFirstValidPriceEl($, $pay);
    if (fromPay.basePrice !== null) return fromPay;
    const $any = $container.find('.a-price');
    const fromAny = pickFirstValidPriceEl($, $any);
    if (fromAny.basePrice !== null) return fromAny;
  }

  // Legacy global IDs (pre-2022 Amazon layouts).
  for (const sel of ['#priceblock_ourprice', '#priceblock_dealprice']) {
    const text = $(sel).first().text();
    if (text) {
      const parsed = parsePriceText(text);
      if (parsed.basePrice !== null) return parsed;
    }
  }

  // Last-resort fallback. The exclusion-class filter prevents picking up
  // strike-throughs and savings badges, but at this depth we may still
  // pick up a cross-sell carousel item — accept that as the best we can
  // do without a strict container, and rely on the outlier guard upstream.
  return pickFirstValidPriceEl($, $('span.a-price'));
}

function extractTitle($) {
  return ($('#productTitle').text() || $('h1 span').first().text() || '').trim();
}

function extractCategory($) {
  // Try the standard product-page breadcrumb container first, then fall back
  // to the generic breadcrumb list. Strip script/style text before scanning.
  const crumb =
    $('#wayfinding-breadcrumbs_feature_div .a-list-item').last().text().trim() ||
    $('.a-breadcrumb .a-list-item').last().text().trim() ||
    $('#nav-subnav .nav-a-content').first().text().trim();
  if (!crumb) return null;
  return normalizeAmazonCategory(crumb) ?? null;
}

/**
 * Extract a product price from structured data embedded in the HTML.
 * Tries three sources in order of reliability:
 *   1. JSON-LD `Product` schema (most reliable — explicitly machine-readable)
 *   2. OpenGraph `product:price:amount` meta tag
 *   3. `window.__PRELOADED_STATE__` / `dataLayer` price fields
 *
 * Returns { basePrice: number|null, currency: string|null }
 * Pure function — exported for unit testing.
 */
export function extractFromStructuredData(html) {
  if (!html) return { basePrice: null, currency: null };

  // 1. JSON-LD
  const ldMatches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    try {
      const blob = JSON.parse(m[1]);
      const items = Array.isArray(blob) ? blob : [blob];
      for (const item of items) {
        const target = item['@type'] === 'Product' ? item : (item['@graph'] || []).find(n => n['@type'] === 'Product');
        if (!target) continue;
        const offer = Array.isArray(target.offers) ? target.offers[0] : target.offers;
        if (!offer) continue;
        const price = parseFloat(String(offer.price ?? offer.lowPrice ?? '').replace(',', '.'));
        if (Number.isFinite(price) && price > 0) {
          return { basePrice: price, currency: offer.priceCurrency || null };
        }
      }
    } catch { /* malformed JSON-LD — skip */ }
  }

  // 2. OpenGraph meta
  const ogMatch = html.match(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([0-9.,]+)["']/i);
  if (ogMatch) {
    const price = parseFloat(ogMatch[1].replace(',', '.'));
    if (Number.isFinite(price) && price > 0) {
      const currencyMatch = html.match(/<meta[^>]+property=["']product:price:currency["'][^>]+content=["']([A-Z]{3})["']/i);
      return { basePrice: price, currency: currencyMatch ? currencyMatch[1] : null };
    }
  }

  // 3. dataLayer push with a price field (Google Tag Manager pattern)
  const dlMatch = html.match(/dataLayer\.push\(\s*\{[\s\S]*?"price"\s*:\s*"?([0-9.,]+)"?/);
  if (dlMatch) {
    const price = parseFloat(dlMatch[1].replace(',', '.'));
    if (Number.isFinite(price) && price > 0) {
      return { basePrice: price, currency: null };
    }
  }

  return { basePrice: null, currency: null };
}

/**
 * Check coherence between a CSS-extracted price and the structured-data price.
 * Returns { coherent: boolean, cssPrice: number|null, sdPrice: number|null, delta: number|null }
 *
 * Incoherence (delta > COHERENCE_THRESHOLD_RATIO of the CSS price) suggests the
 * CSS selector picked the wrong element (deal-badge, accessory cross-sell, etc.).
 * Pure function — exported for unit testing.
 *
 * COHERENCE_THRESHOLD_RATIO: 0.15 = allow 15% deviation (accounts for VAT display
 * variants and rounding in JSON-LD embeds).
 */
const COHERENCE_THRESHOLD_RATIO = 0.15;
export function detectPriceCoherence(cssPrice, html) {
  const sdResult = extractFromStructuredData(html);
  const sdPrice = sdResult.basePrice;
  if (cssPrice === null || sdPrice === null) {
    return { coherent: true, cssPrice, sdPrice, delta: null };
  }
  const delta = Math.abs(cssPrice - sdPrice);
  const threshold = cssPrice * COHERENCE_THRESHOLD_RATIO;
  const coherent = delta <= threshold;
  return { coherent, cssPrice, sdPrice, delta };
}

/**
 * Hydrate a single ASIN+marketplace.
 *
 * @param {string} asin
 * @param {string} marketplace  one of DE | IT | FR | ES
 * @param {object} [options]
 * @param {'auto'|'offers'} [options.mode='auto']
 *   `'auto'` — fetch the PDP buy-box first; if the buy-box cannot deliver
 *   to Malta (no offer / no_malta_shipping / hard_unavailable), automatically
 *   escalate to the offer-listing scraper which surfaces every third-party
 *   seller and picks the best Malta-deliverable one.
 *   `'offers'` — skip the PDP entirely and go straight to the offer-listing.
 *   Used when the user explicitly asks "Check other sellers" via the
 *   product-page button.
 */
/**
 * Detect and click through Amazon's "continue shopping" interstitial.
 *
 * When Amazon detects suspicious request patterns it serves an intermediate
 * page (no product title, one form with a submit button) instead of the PDP.
 * The form just POSTs back to the same URL with the CSRF token — no JavaScript
 * required. We extract the hidden fields and POST through it using the same
 * cookie-jar session, then return the real product HTML (or null if the
 * response is still not a real page).
 */
async function tryClickThroughInterstitial(client, html, originalUrl) {
  const $ = cheerio.load(html);
  const form = $('form').first();
  if (!form.length) return null;

  // Extract form action — fall back to the original URL if missing.
  const rawAction = form.attr('action') || '';
  const action = rawAction.startsWith('http')
    ? rawAction
    : rawAction
      ? new URL(rawAction, originalUrl).href
      : originalUrl;

  // Collect all hidden fields into a URL-encoded body.
  const fields = [];
  form.find('input[type="hidden"]').each((_i, el) => {
    const name = $(el).attr('name');
    const value = $(el).attr('value') || '';
    if (name) fields.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  });
  const body = fields.join('&');

  const res = await client.post(action, body, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': originalUrl,
    },
  });

  if (!res || res.status >= 400) return null;

  // Verify the follow-through landed on a real product page.
  const $2 = cheerio.load(res.data);
  if (!extractTitle($2)) return null;

  return res.data;
}

/**
 * Detect Amazon page layout version by checking for distinctive ID markers.
 * Each layout generation has a unique set of root-level IDs.
 *
 * Returns a version identifier or 'unknown' if none match. Unknown layouts
 * should trigger alerts — they may indicate a redesign that breaks selectors.
 */
function detectLayoutVersion($) {
  if ($('#corePriceDisplay_desktop_feature_div').length) return 'v2024-apex';
  if ($('#corePrice_feature_div').length) return 'v2023-core';
  if ($('#priceblock_ourprice').length) return 'v2019-legacy';
  if ($('[data-csa-c-slot-id="price-block"]').length) return 'v2026-csa';
  if ($('#apex_desktop').length) return 'v2024-apex-mobile';
  return 'unknown';
}

/**
 * Visible-text phrases that an Amazon CAPTCHA / robot-check page renders to the
 * user, in every marketplace language we scrape. Amazon DE/IT/FR/ES serve the
 * challenge in the marketplace locale, so an English-only marker set silently
 * misses a localized block — the page then falls through to the generic
 * "no title" path, which classifies it as `parse_failure` (30s retry backoff)
 * instead of `captcha` (5min backoff), and we hammer a marketplace that has
 * already gated us. All phrases are lowercase; matched against DOM text only.
 */
const BOT_CHALLENGE_PHRASES = [
  // English
  'enter the characters you see below',
  'type the characters you see in this image',
  'sorry, we just need to make sure you',
  'sorry! something went wrong on our end',
  // German
  'geben sie die zeichen ein',
  'tippen sie die zeichen',
  'die unten angezeigten zeichen',
  'zur sicherheit müssen wir',
  'automatisierten zugriff',
  // Italian
  'inserisci i caratteri',
  'digita i caratteri',
  'ci serve solo assicurarci',
  'caratteri visualizzati',
  // French
  'saisissez les caractères',
  'entrez les caractères',
  'nous devons juste nous assurer',
  'tapez les caractères',
  // Spanish
  'introduce los caracteres',
  'escribe los caracteres',
  'necesitamos asegurarnos',
  'introduzca los caracteres',
];

/**
 * Detect cloaked / anti-bot responses from Amazon before attempting to parse.
 * Pure function — exported for unit testing.
 *
 * Two layers:
 *   1. Structural markers (WAF/Akamai cookies, captcha endpoint, signin
 *      redirect) live inside <script>/cookie-config and are matched on the
 *      raw string — that is where they legitimately occur.
 *   2. Human-readable challenge text is matched on cheerio-parsed DOM text
 *      (scripts/styles stripped), localized for DE/IT/FR/ES. Per the Amazon
 *      HTML Parsing Rule we never substring-scan raw HTML for visible content,
 *      because Amazon's bootloader JS embeds literal markup strings that fool
 *      naive `html.includes()`.
 *
 * Returns { isCloaked: boolean, reason: string | null } where `reason` is a
 * short machine-readable label for logging + metrics + retry-backoff class.
 */
export function detectCloakedResponse(html) {
  if (!html || html.length < 20_000) {
    return { isCloaked: true, reason: 'tiny_body' };
  }
  if (html.includes('window.gokuProps') || html.includes('awsWafCookieDomainList')) {
    return { isCloaked: true, reason: 'aws_waf' };
  }
  if (html.includes('/_sec/verify') || html.includes('bm-verify=')) {
    return { isCloaked: true, reason: 'akamai_interstitial' };
  }
  if (html.includes('/errors/validateCaptcha')) {
    return { isCloaked: true, reason: 'captcha' };
  }

  // Visible-text scan for localized challenge pages — but ONLY for small
  // bodies. Amazon CAPTCHA / robot-check pages are compact styled pages
  // (~20–120 KB); a real product page is 150–500 KB. Loading a second full
  // cheerio DOM on every large product page (the parser loads its own below)
  // doubled per-fetch heap and tipped a memory-tight container into OOM under
  // concurrent hydration. Gating the scan to small bodies keeps the hot path
  // (real products) cheerio-free here while still catching localized captchas.
  const CHALLENGE_MAX_BYTES = 150_000;
  if (html.length < CHALLENGE_MAX_BYTES) {
    let titleText = '';
    let bodyText = '';
    try {
      const $ = cheerio.load(html);
      $('script, style, noscript').remove();
      titleText = ($('title').first().text() || '').toLowerCase();
      bodyText = ($('body').text() || $.root().text() || '').toLowerCase();
    } catch {
      // Parse failure: fall back to a conservative raw scan of challenge phrases.
      const lower = html.toLowerCase();
      titleText = lower;
      bodyText = lower;
    }

    const haystack = `${titleText}\n${bodyText}`;
    if (BOT_CHALLENGE_PHRASES.some((p) => haystack.includes(p))) {
      return { isCloaked: true, reason: 'captcha' };
    }
    if (titleText.includes('robot check')) {
      return { isCloaked: true, reason: 'robot_check' };
    }
  }

  if (html.includes('/ap/signin') && !html.includes('dp/')) {
    return { isCloaked: true, reason: 'signin_redirect' };
  }
  return { isCloaked: false, reason: null };
}

/**
 * Check if a product's buy-box has likely changed by fetching just the first
 * 8KB of the PDP (using HTTP Range header) and scanning for price tokens.
 *
 * This is a lightweight pre-check before the full 200KB fetch. If the price
 * hasn't moved more than $0.01 from lastKnownPrice, we skip the full fetch
 * and return early. This reduces network overhead by 60-80% for stable products.
 *
 * Returns true if the price likely changed (or we can't tell), false if it's stable.
 */
async function hasBuyboxChanged(asin, marketplace, client, lastKnownPrice) {
  if (!Number.isFinite(lastKnownPrice) || lastKnownPrice < 0) return true;

  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return true;

  const url = `https://${host}/dp/${asin.toUpperCase()}`;

  try {
    const res = await client.get(url, {
      headers: { 'Range': 'bytes=0-8192' },
      validateStatus: () => true,
      timeout: 5 * 1000, // 5 sec timeout for range fetch
    });

    if (res.status >= 400 || !res.data) return true; // Can't tell, assume it changed

    const fragment = String(res.data).slice(0, 8192);

    // Scan for price tokens (€38.81, $45.50, etc.) in the fragment
    const priceMatches = [...fragment.matchAll(PRICE_TOKEN)];
    if (priceMatches.length === 0) return true; // No prices found, assume it changed

    // Extract and parse the first few price tokens
    const prices = [];
    for (let i = 0; i < Math.min(5, priceMatches.length); i++) {
      const { basePrice } = parsePriceText(priceMatches[i][0]);
      if (basePrice !== null && basePrice > 0 && basePrice < 500) {
        prices.push(basePrice);
      }
    }

    if (prices.length === 0) return true; // No valid prices, assume it changed

    // Check if any price is within €0.01 of the last known price
    const hasStablePrice = prices.some((price) => Math.abs(price - lastKnownPrice) <= 0.01);
    return !hasStablePrice;
  } catch (err) {
    logger.debug(
      { asin, marketplace, err: err?.message },
      'Buy-box change detection failed — assuming price changed'
    );
    return true; // Assume it changed if we can't check
  }
}

/**
 * Fetch a lightweight delivery block fragment instead of the full PDP.
 *
 * Amazon exposes this as an AJAX endpoint that returns just the delivery/shipping
 * block HTML (~3-8KB vs 200KB full PDP). The client must have Malta context
 * already established (via address-change POST). Uses the same selectors as
 * the full-PDP extraction path.
 *
 * Returns the fragment HTML on success, or null if the fragment fetch fails
 * (caller falls back to full PDP fetch).
 */
async function fetchDeliveryFragment(asin, marketplace, client) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return null;

  const fragmentUrl = `https://${host}/gp/product/ajax/ref=dp_aod_unknown_mbc`;
  const params = new URLSearchParams({
    asin: asin.toUpperCase(),
    experienceId: 'aodAjaxMain',
    _: String(Date.now()),
  });

  try {
    const res = await client.get(`${fragmentUrl}?${params}`, {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'text/html, */*',
      },
      validateStatus: () => true,
      timeout: 10 * 1000, // 10 sec timeout for fragments
    });

    if (res.status >= 400 || !res.data) {
      logger.debug(
        { asin, marketplace, status: res.status },
        'Delivery fragment fetch failed — falling back to full PDP'
      );
      return null;
    }

    logger.debug(
      { asin, marketplace, fragmentSize: res.data?.length || 0 },
      'Delivery fragment fetched successfully'
    );
    return res.data;
  } catch (err) {
    logger.debug(
      { asin, marketplace, err: err?.message },
      'Delivery fragment fetch error — falling back to full PDP'
    );
    return null;
  }
}

/**
 * Hydrate a product page with Malta shipping data.
 *
 * Options:
 *   - mode: 'auto' (background refresh) or 'offers' (user-triggered seller lookup)
 *   - previousPrice: When provided, enables differential scraping — checks if
 *     the buy-box price is still in the same €0.01 range. If stable, skips
 *     full PDP fetch and tries lightweight fragment fetch instead (3-8KB vs 200KB).
 *     Falls back gracefully to full PDP if fragment fails.
 *   - enableCartSimulator, cartSimulator, marketplaceEvidence, productFacts,
 *     crowdsourcedEvidence: Fallback tiers for shipping resolution
 */
export async function hydrate(asin, marketplace, options = {}) {
  const {
    mode = 'auto',
    enableCartSimulator = process.env.ENABLE_CART_SIMULATOR_FALLBACK === 'true',
    cartSimulator = null,
    marketplaceEvidence = [],
    productFacts = {},
    crowdsourcedEvidence = [],
  } = options;
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) return null;

  // Fail-fast if the breaker is open — burning retries on a flagged marketplace
  // just makes it worse. The job will be retried after the worker's normal
  // backoff, by which time the cooldown should have lapsed.
  if (isMarketplaceBlocked(marketplace)) {
    logger.info({ asin, marketplace }, 'Hydration skipped — circuit breaker open');
    return null;
  }

  // Forced offer-listing path. Imported lazily to avoid a circular dep
  // (offerListingScraper imports extractMaltaShipping from this module).
  if (mode === 'offers') {
    const { hydrateFromOfferListing } = await import('./offerListingScraper.js');
    return hydrateFromOfferListing(asin, marketplace);
  }

  // Fix 6: Try cache before any fetch. If we have a cached result for this
  // (asin, marketplace) pair, replay it and skip the entire PDP scrape.
  // Only cache hits apply when mode is 'auto' (background refresh);
  // forced user checks bypass cache.
  if (mode === 'auto' && !options.skipCache) {
    const cached = await readShippingCache({ asin, marketplace });
    if (cached) {
      logger.info(
        { asin, marketplace, outcome: cached.shippingOutcome, age: Date.now() - new Date(cached.updatedAt).getTime() },
        'Shipping cache hit — skipping PDP fetch'
      );
      const cachedBase = cached.basePrice ?? null;
      const cachedShipping = cached.shippingPrice ?? null;
      return {
        marketplace,
        title: cached.title ?? null,
        basePrice: cachedBase,
        shippingPrice: cachedShipping,
        totalPrice: cachedBase != null && cachedShipping != null ? cachedBase + cachedShipping : null,
        currency: '€',
        availabilityStatus: cached.availabilityStatus,
        deliveryEstimate: cached.deliveryEstimate,
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        source: 'cache',
        shippingPriceSource: cached.shippingPriceSource,
        verificationTier: cached.verificationTier,
      };
    }
  }

  // PA API fast-path: if credentials are configured, try a structured lookup
  // first. This avoids the scrape entirely when the product is unavailable or
  // not listed, and avoids the interstitial on the base-price fetch entirely.
  // We still fall through to the scrape for shipping cost, which PA API does
  // not expose.
  const paItems = await paApiGetItems([asin], marketplace).catch(() => []);
  const paItem  = paItems.find((i) => i.asin === asin);
  if (paItem && paItem.availabilityStatus === 'unavailable') {
    logger.info({ asin, marketplace }, 'PA API: product unavailable — skipping scrape');
    return {
      marketplace,
      basePrice: null,
      shippingPrice: null,
      totalPrice: null,
      currency: paItem.currency,
      availabilityStatus: 'hard_unavailable',
      deliveryEstimate: null,
      affiliateUrl: paItem.affiliateUrl,
      lastChecked: new Date(),
      needsHydration: false,
      source: 'pa-api',
    };
  }
  // paItem?.basePrice is used below to enrich the scrape result when the
  // scrape produces a null price (e.g. price loaded by JS on some pages).

  let html;
  let client;
  let maltaContextConfirmed = false;
  const startedAt = Date.now();
  const { previousPrice, session } = options;
  try {
    // When a pre-warmed session is supplied (disposable session pool path),
    // use it directly and skip the per-call getMaltaClient roundtrip.
    if (session && session.client) {
      client = session.client;
      maltaContextConfirmed = Boolean(session.maltaContextConfirmed);
    } else {
      ({ client, maltaContextConfirmed } = await getMaltaClient(marketplace));
    }
    recordMaltaContextOutcome({ marketplace, confirmed: maltaContextConfirmed });
    const url = `https://${host}/dp/${asin}`;

    // Differential scraping: if we have a previous price, check if it's still in
    // the buy-box before committing to a full PDP fetch. If stable, try fragment
    // fetch instead (3-8KB vs 200KB). Falls back gracefully to full PDP if fragment fails.
    if (previousPrice !== null && previousPrice !== undefined) {
      const hasChanged = await hasBuyboxChanged(asin, marketplace, client, previousPrice);
      if (!hasChanged) {
        logger.debug(
          { asin, marketplace, previousPrice },
          'Buy-box price stable — trying fragment fetch instead of full PDP'
        );
        const fragment = await fetchDeliveryFragment(asin, marketplace, client);
        if (fragment) {
          html = fragment;
          logger.info(
            { asin, marketplace, fragmentSize: fragment.length },
            'Using delivery fragment for hydration'
          );
          recordMarketplaceSuccess(marketplace);
          recordMarketplaceMetric(marketplace, { ok: true, latencyMs: Date.now() - startedAt });
          // Fragment contains only the delivery block, so we'll extract shipping
          // from it but need to keep the previous basePrice
          let $ = cheerio.load(html);
          const layoutVersion = detectLayoutVersion($) || 'fragment-only';
          const shippingText = collectShippingText($);
          const { price: rawShippingPrice, source: rawShippingSource } = extractMaltaShippingWithSource($, { basePrice: previousPrice ?? null });
          const deliveryEstimate = extractDeliveryEstimate($);
          const tag = FALLBACK_TAGS[marketplace];
          const currency = '€';

          let shippingPrice = rawShippingPrice;
          let verificationTier = rawShippingSource;

          // Fragment fallback: if no explicit Malta shipping in fragment, try cache.
          // Skip when Malta context is unconfirmed — the cache may hold domestic shipping.
          // Also require the cached entry itself was written with confirmed Malta context.
          if (shippingPrice === null && maltaContextConfirmed) {
            const cached = await readShippingCache({ asin, marketplace });
            if (cached?.shippingPrice !== null && cached?.maltaContextConfirmed !== false) {
              shippingPrice = cached.shippingPrice;
              verificationTier = cached.shippingPriceSource || verificationTier;
              logger.debug({ asin, marketplace }, 'Fragment missing shipping; using cache');
            }
          }

          if (!maltaContextConfirmed && shippingPrice !== null) {
            logger.warn(
              { asin, marketplace, verificationTier },
              'Fragment shipping ignored because Malta session context was not confirmed'
            );
            shippingPrice = null;
            verificationTier = 'unverified_context';
          }

          const hasVerifiedFragmentShipping =
            maltaContextConfirmed &&
            shippingPrice !== null &&
            (verificationTier === 'confirmed' || verificationTier === 'cart-simulated');

          const totalPrice = previousPrice !== null && hasVerifiedFragmentShipping
            ? previousPrice + shippingPrice
            : null;

          const result = {
            marketplace,
            basePrice: previousPrice,
            shippingPrice,
            totalPrice,
            currency,
            availabilityStatus: 'available',
            deliveryEstimate,
            affiliateUrl: `https://${host}/dp/${asin}?tag=${tag}`,
            lastChecked: new Date(),
            needsHydration: false,
            source: 'fragment-cached',
            basePriceSource: paItem?.basePrice != null ? 'pa-api' : 'scrape',
            shippingPriceSource: verificationTier,
            verificationTier,
          };
          if (result.availabilityStatus === 'available' && result.basePrice === null) {
            result.availabilityStatus = 'pending_hydration';
          }

          // Cache the shipping result
          if (shippingPrice !== null) {
            await writeShippingCache({
              asin,
              marketplace,
              shippingPrice,
              shippingPriceSource: verificationTier,
              availabilityStatus: 'available',
              deliveryEstimate,
              updatedAt: new Date(),
            }).catch((err) => {
              logger.warn({ asin, marketplace, err: err?.message }, 'Shipping cache write failed');
            });
          }

          return result;
        }
        // Fragment fetch failed — fall through to full PDP fetch
      }
    }

    // Standard full PDP fetch.
    // ETag conditional re-fetch: if a stored ETag or Last-Modified exists in the
    // shipping cache for this ASIN+marketplace, send a conditional GET. Amazon
    // may return 304 Not Modified — which is best-effort; not all PDP variants
    // honour it. On 304 we replay the cached result and skip parse entirely.
    const conditionalHeaders = {};
    let cachedForEtag = null;
    if (mode === 'auto' && !options.skipCache) {
      try {
        cachedForEtag = await readShippingCache({ asin, marketplace });
        if (cachedForEtag?.etag) {
          conditionalHeaders['If-None-Match'] = cachedForEtag.etag;
        } else if (cachedForEtag?.lastModified) {
          conditionalHeaders['If-Modified-Since'] = cachedForEtag.lastModified;
        }
      } catch (_) {
        // Advisory — never block the fetch on a cache read error.
      }
    }

    const res = await client.get(url, {
      validateStatus: () => true,
      ...(Object.keys(conditionalHeaders).length > 0 ? { headers: conditionalHeaders } : {}),
    });

    // 304 Not Modified — return cached data directly, no parse needed.
    if (res.status === 304 && cachedForEtag) {
      logger.info(
        { asin, marketplace },
        'ETag 304 Not Modified — serving cached shipping result'
      );
      recordMarketplaceSuccess(marketplace);
      recordMarketplaceMetric(marketplace, { ok: true, latencyMs: Date.now() - startedAt });
      const cachedBase = cachedForEtag.basePrice ?? null;
      const cachedShip = cachedForEtag.shippingPrice ?? null;
      return {
        marketplace,
        title: cachedForEtag.title ?? null,
        basePrice: cachedBase,
        shippingPrice: cachedShip,
        totalPrice: cachedBase != null && cachedShip != null ? cachedBase + cachedShip : null,
        currency: '€',
        availabilityStatus: cachedForEtag.availabilityStatus,
        deliveryEstimate: cachedForEtag.deliveryEstimate,
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        source: 'etag-304',
        shippingPriceSource: cachedForEtag.shippingPriceSource,
        verificationTier: cachedForEtag.shippingPriceSource,
      };
    }

    if (res.status === 404) {
      recordMarketplaceSuccess(marketplace);
      recordMarketplaceMetric(marketplace, { ok: true, latencyMs: Date.now() - startedAt });
      recordFailedOutcome(asin, marketplace, 'not_sold_here');
      return {
        marketplace,
        basePrice: null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'not_sold_here',
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        source: 'product-page',
      };
    }
    if (res.status >= 400) {
      logger.warn({ asin, marketplace, status: res.status }, 'Hydration HTTP error');
      // Reset session in case we've been flagged. Bot-challenge / rate-limit
      // signals also feed the circuit breaker.
      if (res.status === 503 || res.status === 429) {
        resetSession(marketplace);
        recordMarketplaceFailure(marketplace);
        recordFailedOutcome(asin, marketplace, 'rate_limited_active');
      }
      recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
      return null;
    }
    html = res.data;
    // Capture ETag/Last-Modified from the response so they can be persisted in the
    // shipping cache. On the next hydration for the same ASIN, we'll send a
    // conditional GET to allow Amazon to return 304 Not Modified and skip the parse.
    // Amazon does not honour conditional requests on all PDP variants — this is best-effort.
    options._responseEtag = res.headers?.etag ?? res.headers?.['etag'] ?? null;
    options._responseLastModified = res.headers?.['last-modified'] ?? null;
  } catch (err) {
    logger.warn({ asin, marketplace, err: err.message }, 'Hydration fetch failed');
    resetSession(marketplace);
    recordMarketplaceFailure(marketplace);
    recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
    return null;
  }

  // Fast-fail for cloaked responses (bot challenge, WAF interstitial, CAPTCHA).
  // Real Amazon product pages are 200-500 KB; challenge pages are 4-20 KB.
  const cloakCheck = detectCloakedResponse(html);
  if (cloakCheck.isCloaked) {
    logger.warn({ asin, marketplace, reason: cloakCheck.reason, bodyLen: html.length }, 'Cloaked response detected — resetting session');
    resetSession(marketplace);
    recordMarketplaceFailure(marketplace);
    recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
    recordFailedOutcome(asin, marketplace, 'captcha_confirmed');
    return null;
  }

  let $ = cheerio.load(html);
  let title = extractTitle($);
  const scrapedCategory = extractCategory($);
  const layoutVersion = detectLayoutVersion($);

  // No title = likely the "continue shopping" interstitial or a CAPTCHA.
  // Attempt one click-through before giving up.
  if (!title) {
    const url = `https://${host}/dp/${asin}`;
    const clickedHtml = await tryClickThroughInterstitial(client, html, url).catch(() => null);
    if (clickedHtml) {
      html = clickedHtml;
      $ = cheerio.load(html);
      title = extractTitle($);
      logger.info({ asin, marketplace }, 'Interstitial click-through succeeded');
    }
    if (!title) {
      logger.warn({ asin, marketplace }, 'No title — bot challenge unresolved');
      resetSession(marketplace);
      recordMarketplaceFailure(marketplace);
      recordMarketplaceMetric(marketplace, { ok: false, latencyMs: Date.now() - startedAt });
      recordFailedOutcome(asin, marketplace, 'captcha_confirmed');
      return null;
    }
  }

  // Alert if layout is unknown — selectors may be broken
  if (layoutVersion === 'unknown') {
    logger.warn(
      { asin, marketplace },
      'Unknown page layout — selector coverage may be incomplete. Check DUMP_HYDRATION_FAILURES for debug captures.'
    );
  }

  // We have a real product page (title present, not a bot challenge).
  // Whatever happens next is a parse-quality issue, not a marketplace-health
  // issue, so reset the failure counter for this marketplace.
  recordMarketplaceSuccess(marketplace);
  recordMarketplaceMetric(marketplace, { ok: true, latencyMs: Date.now() - startedAt });

  const availability = classifyAvailability($, html, { maltaContextConfirmed });
  const purchasable = availability === 'available' || availability === 'restricted';

  if (!purchasable) {
    // Buy-box says "no Malta shipping" or "currently unavailable", but the
    // offer-listing might still have a third-party seller that ships to
    // Malta. Try one escalation pass before giving up.
    if (availability === 'no_malta_shipping' || availability === 'hard_unavailable') {
      const { hydrateFromOfferListing } = await import('./offerListingScraper.js');
      const offerResult = await hydrateFromOfferListing(asin, marketplace);
      if (offerResult && offerResult.availabilityStatus === 'available') {
        logger.info(
          { asin, marketplace, buyBoxStatus: availability, offerCount: offerResult.offerCount },
          'Buy-box failed Malta delivery; offer-listing recovered an offer'
        );
        return offerResult;
      }
    }

    // For items that are completely missing/discontinued from the catalog
    if (availability === 'not_sold_here' || availability === 'hard_unavailable') {
      return {
        marketplace,
        basePrice: null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: availability,
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        source: 'product-page',
      };
    }

    // When availability is 'no_malta_shipping', the product is still listed and has
    // a valid base price on Amazon. In V1 base price comparison, extract and preserve
    // the basePrice so the comparison across DE, IT, FR, ES is visible.
    let { basePrice: noDirectBasePrice, currency: noDirectCcy } = extractPrice($);
    if (noDirectBasePrice === null && html) {
      const sd = extractFromStructuredData(html);
      if (sd.basePrice !== null) {
        noDirectBasePrice = sd.basePrice;
        noDirectCcy = sd.currency || noDirectCcy;
      }
    }

    return {
      marketplace,
      basePrice: noDirectBasePrice,
      shippingPrice: null,
      totalPrice: null,
      currency: noDirectCcy ?? '€',
      availabilityStatus: availability,
      deliveryEstimate: null,
      affiliateUrl: null,
      lastChecked: new Date(),
      needsHydration: false,
      source: 'product-page',
    };
  }

  let { basePrice, currency: parsedCurrency } = extractPrice($);

  // Price coherence check: if both CSS and structured data returned a price,
  // compare them. An incoherent pair (>15% delta) suggests the CSS selector
  // picked the wrong element. Log a warning so ops can detect selector drift.
  if (basePrice !== null && html) {
    const coherence = detectPriceCoherence(basePrice, html);
    if (!coherence.coherent) {
      logger.warn(
        { asin, marketplace, cssPrice: coherence.cssPrice, sdPrice: coherence.sdPrice, delta: coherence.delta },
        'Price coherence check failed — CSS and structured-data prices diverge'
      );
    }
  }

  // Structured-data fallback: if CSS selectors returned nothing (JS-rendered
  // buybox or selectors outdated), try JSON-LD / OpenGraph / dataLayer in the
  // raw HTML. This is cheaper than PA API and works whenever Amazon embeds a
  // Product schema (which they do for most commodity PDPs).
  if (basePrice === null && html) {
    const sdResult = extractFromStructuredData(html);
    if (sdResult.basePrice !== null) {
      basePrice = sdResult.basePrice;
      if (!parsedCurrency && sdResult.currency) parsedCurrency = sdResult.currency;
      logger.info({ asin, marketplace, price: sdResult.basePrice }, 'Price recovered from structured data (JSON-LD/OG)');
    }
  }

  // Scrape is the primary price source in the live hydrator — it was just fetched fresh.
  // PA API is a fallback only when the scrape returns null (e.g. JS-rendered buybox).
  let basePriceSource = basePrice != null ? 'scrape' : null;
  const finalCurrency = parsedCurrency ?? '€';

  // Buy-box rendered the page but yielded no price (commonly the
  // "No featured offers available" state seen on some marketplaces).
  // Try PA API price first (no extra HTTP round-trip if we already called it),
  // then escalate to the offer-listing scraper.
  if (basePrice === null) {
    if (paItem?.basePrice != null) {
      logger.info({ asin, marketplace }, 'PA API: enriched missing scrape price');
      ({ basePrice } = paItem);
      basePriceSource = 'pa-api';
    } else {
      const { hydrateFromOfferListing } = await import('./offerListingScraper.js');
      const offerResult = await hydrateFromOfferListing(asin, marketplace);
      if (offerResult && offerResult.basePrice !== null) {
        logger.info(
          { asin, marketplace, offerCount: offerResult.offerCount },
          'Buy-box had no featured offer; offer-listing recovered one'
        );
        return offerResult;
      }
    }
  }

  const shippingText = collectShippingText($);
  let { price: rawShippingPrice, source: rawShippingSource } = extractMaltaShippingWithSource($, { basePrice });

  // Task 2: If DOM selectors returned nothing, scan embedded JSON islands in
  // the raw HTML — Amazon sometimes bakes shipping cost into script data
  // attributes before the deferred AJAX call fires.
  if (rawShippingPrice === null && html) {
    const embeddedPrice = extractShippingFromEmbeddedJson(html);
    if (embeddedPrice !== null) {
      rawShippingPrice = embeddedPrice;
      rawShippingSource = 'confirmed';
      logger.info({ asin, marketplace, price: embeddedPrice }, 'Shipping cost recovered from embedded page JSON');
    }
  }

  const deliveryEstimate = extractDeliveryEstimate($);
  const tag = FALLBACK_TAGS[marketplace];
  const currency = finalCurrency;

  let shippingPrice = rawShippingPrice;
  let verificationTier = rawShippingSource;

  // TIER 1 SHIPPING FALLBACK — buy-box has a price but the PDP didn't
  // render a Malta postage line (common for cross-border listings; see
  // 2026-04-30 Kenwood mixer screenshot where the PDP showed €417.29 +
  // delivery date but the real €63.58 postage only appeared at
  // checkout). The offer-listing AOD panel sometimes carries an explicit
  // shipping cost that the buy-box hides, because third-party offers are
  // forced to disclose postage per offer.
  //
  // Fix 5: Only fire offer-listing when the delivery block exists but our
  // regex couldn't extract a price (regex_miss). Don't fire when the
  // delivery block is missing entirely (block_missing) — that's a layout
  // change that affects all offers equally, not something one seller can
  // work around.
  const willAttemptOfferFallback =
    shippingPrice === null &&
    basePrice !== null &&
    deliveryEstimate &&
    !!shippingText && // delivery block text exists (Fix 5: skip when block is missing entirely)
    process.env.SKIP_OFFER_LISTING_FALLBACK !== 'true';

  if (willAttemptOfferFallback) {
    try {
      const { hydrateFromOfferListing } = await import('./offerListingScraper.js');
      const offerResult = await hydrateFromOfferListing(asin, marketplace);
      if (
        offerResult &&
        typeof offerResult.shippingPrice === 'number' &&
        offerResult.shippingPrice >= 0
      ) {
        shippingPrice = offerResult.shippingPrice;
        // Preserve the source the offer-listing scraper assigned (e.g. 'confirmed'
        // for an explicit €0 free-delivery card). Only fall back to 'inferred' when
        // the offer-listing itself had no source — which means the price is a guess.
        verificationTier = offerResult.shippingPriceSource ?? 'inferred';
        logger.info(
          { asin, marketplace, recoveredShipping: shippingPrice, source: verificationTier },
          'PDP postage missing; recovered from offer-listing AOD'
        );
      }
    } catch (err) {
      // Don't let the fallback mask the original problem; log and
      // continue. The 'checkout-only' branch below still fires.
      logger.warn({ asin, marketplace, err: err?.message }, 'Offer-listing shipping fallback failed');
    }
  }

  // Task 1: AJAX delivery-cost intercept. Amazon renders the delivery DATE in
  // the initial HTML but loads the shipping COST via a deferred XHR. Try to
  // find and fire that endpoint before falling through to checkout-only.
  // Only fires when a delivery date is visible (proving the item IS deliverable)
  // but we couldn't extract a price from the page HTML.
  if (shippingPrice === null && basePrice !== null && deliveryEstimate && html && client) {
    try {
      const ajaxPrice = await fetchDeliveryAjaxCost(asin, marketplace, $, html, client);
      if (ajaxPrice !== null) {
        shippingPrice = ajaxPrice;
        verificationTier = 'confirmed';
        logger.info({ asin, marketplace, price: ajaxPrice }, 'Shipping cost recovered from AJAX delivery endpoint');
      }
    } catch (err) {
      logger.debug({ asin, marketplace, err: err?.message }, 'AJAX delivery-cost intercept failed');
    }
  }

  // Task 3: Device fragment fallback — alternative Amazon AJAX endpoint that
  // sometimes returns delivery cost as JSON. Fires only when AJAX intercept
  // and offer-listing both failed to find a price.
  if (shippingPrice === null && basePrice !== null && deliveryEstimate && client) {
    try {
      const devicePrice = await fetchDeliveryDeviceFragment(asin, marketplace, client);
      if (devicePrice !== null) {
        shippingPrice = devicePrice;
        verificationTier = 'confirmed';
        logger.info({ asin, marketplace, price: devicePrice }, 'Shipping cost recovered from device delivery fragment');
      }
    } catch (err) {
      logger.debug({ asin, marketplace, err: err?.message }, 'Device delivery fragment fetch failed');
    }
  }

  if (shippingPrice === null && basePrice !== null) {
    const fallback = await resolveShippingFromFallbackTiers({
      asin,
      marketplace,
      basePrice,
      deliveryEstimate,
      enableCartSimulator,
      cartSimulator,
      marketplaceEvidence,
      productFacts,
      crowdsourcedEvidence,
    });
    if (fallback) {
      shippingPrice = fallback.price;
      verificationTier = fallback.source;
    }
  }

  // CHECKOUT-ONLY DETECTION (Issue 1, Kenwood mixer). Some Amazon EU
  // listings show a delivery DATE on the PDP but never display the
  // postage line — and the AOD fallback above didn't recover one. The
  // real cost only manifests at checkout (€63.58 in the captured
  // example). Mark the source as 'checkout-only' so the UI can render
  // "Postage shown at checkout" honestly instead of fabricating a
  // delivered total or hiding the marketplace.
  if (shippingPrice === null && basePrice !== null && (deliveryEstimate || shippingText || !verificationTier)) {
    verificationTier = 'checkout-only';
  }

  // If the Malta address-change POST failed during session bootstrap, any
  // "confirmed" shipping we found is domestic delivery (Spain/Germany/etc.),
  // not Malta delivery. Downgrade to 'inferred' so the UI doesn't show a
  // confident "Free" or a wrong total when we never had Malta context.
  if (!maltaContextConfirmed) {
    // Track the rate of Malta context failures per marketplace so we can spot
    // when the address-change POST is routinely failing (e.g. CSRF drift, WAF
    // block). A high rate here means shippingPriceSource='confirmed' will never
    // appear and the free-shipping badge will never render.
    logger.warn(
      { asin, marketplace, verificationTier, hadConfirmed: verificationTier === 'confirmed' },
      'Malta session context not confirmed — check address-change POST success rate'
    );
    if (verificationTier === 'confirmed') {
      verificationTier = 'inferred';
    }
  }

  // Telemetry: classify why shipping is or isn't known. Lets us watch
  // failure-mode rates over time per marketplace and spot when a layout
  // change starts blowing up the selectors. `block_missing` is the canary
  // for "Amazon redesigned the page and we no longer find the delivery
  // block at all".
  const hasVerifiedShipping = shippingPrice !== null && isVerifiedShippingSource(verificationTier);
  const rawShippingOutcome =
    hasVerifiedShipping
      ? 'ok'
      : shippingPrice !== null
        ? 'unverified_fallback'
        : !shippingText
        ? 'block_missing'
        : !basePrice
          ? 'no_buybox'
          : 'regex_miss';

  // When Malta context was not confirmed, any 'ok' outcome is domestic shipping —
  // reclassify so the cache write records the actual confidence level.
  const shippingOutcome = (!maltaContextConfirmed && rawShippingOutcome === 'ok')
    ? 'unverified_context'
    : rawShippingOutcome;

  // Granular failure reason for debugging locale/selector misses. Distinct from
  // shippingOutcome (which is coarse) so ops can distinguish "regex missed IT
  // phrase" from "delivery block not in DOM" without re-running the scrape.
  let shippingFailureReason = null;
  if (shippingOutcome !== 'ok') {
    if (shippingOutcome === 'block_missing') {
      shippingFailureReason = 'SHIPPING_NODE_NOT_FOUND';
    } else if (shippingOutcome === 'no_buybox') {
      shippingFailureReason = 'NO_BUYBOX_PRICE';
    } else if (shippingOutcome === 'unverified_context') {
      shippingFailureReason = 'DELIVERY_TO_MALTA_NOT_CONFIRMED';
    } else if (shippingOutcome === 'unverified_fallback') {
      shippingFailureReason = 'UNVERIFIED_FALLBACK_SOURCE';
    } else if (shippingOutcome === 'regex_miss' && shippingText) {
      // Extractor saw delivery-block text but no pattern matched — most likely a
      // locale phrase not yet in the parser (e.g. new Amazon IT/ES wording).
      shippingFailureReason = 'LOCALE_PATTERN_MISS';
    } else {
      shippingFailureReason = 'UNKNOWN';
    }
  }

  logger.info(
    {
      asin,
      marketplace,
      shippingOutcome,
      shippingFailureReason,
      verificationTier,
      maltaContextConfirmed,
      hasShippingText: !!shippingText,
      shippingText: shippingFailureReason === 'LOCALE_PATTERN_MISS' ? shippingText : undefined,
      hasBasePrice: basePrice !== null,
    },
    'Shipping extraction outcome'
  );
  void dumpCapture(asin, marketplace, shippingOutcome, html);

  const cacheableOutcomes = ['ok', 'block_missing', 'unverified_context'];
  if (cacheableOutcomes.includes(shippingOutcome)) {
    const ttl =
      shippingOutcome === 'ok' ? undefined
      : shippingOutcome === 'unverified_context' ? 30 * 60 * 1000  // 30min — re-try soon
      : 2 * 60 * 60 * 1000;                                         // 2h for block_missing
    void writeShippingCache(
      { asin, marketplace },
      {
        title: title ?? null,
        basePrice,
        shippingPrice,
        shippingPriceSource: verificationTier,
        verificationTier,
        deliveryEstimate,
        availabilityStatus: availability,
        shippingOutcome,
        maltaContextConfirmed,
        etag: options._responseEtag ?? null,
        lastModified: options._responseLastModified ?? null,
      },
      ttl
    );
  }

  const resolvedAvailability =
    availability === 'available' && basePrice === null ? 'pending_hydration' : availability;

  const result = {
    marketplace,
    title,
    basePrice,
    shippingPrice,
    totalPrice:
      basePrice !== null && hasVerifiedShipping
        ? Math.round((basePrice + shippingPrice) * 100) / 100
        : null,
    currency,
    availabilityStatus: resolvedAvailability,
    deliveryEstimate,
    affiliateUrl:
      basePrice !== null && tag &&
      (hasVerifiedShipping || (verificationTier === 'checkout-only' && !!deliveryEstimate))
        ? `https://${host}/dp/${asin}?tag=${tag}`
        : null,
    lastChecked: new Date(),
    needsHydration: false,
    source: 'product-page',
    category: scrapedCategory,
    // Amazon-sold buy-box → preferred in ranking (3rd-party Malta shipping is
    // pricier/less predictable). true/false/null; null is neutral.
    soldByAmazon: extractBuyBoxSeller($),
    basePriceSource,
    shippingPriceSource: verificationTier, // Backwards compat for now
    verificationTier,
    pageContextConfirmed: (() => {
      const v = classifyMaltaPageContext(html);
      recordPageContextOutcome(v.verdict, html);
      if (v.verdict === 'confirmed') return true;
      if (v.verdict === 'rejected') return false;
      return null;
    })(),
    // Internal-use only: raw HTML that produced this result. Used by the canary
    // to detect cloaked responses that slip past the pre-parse check (e.g. a
    // valid-looking 200KB response that is actually a soft-WAF interstitial).
    // Consumers must not forward this to the API layer or persist it.
    _rawHtml: html ?? null,
  };

  const finalResult = applyVerificationGuards(result, { asin, marketplace });

  // Sample successful hydrations for layout-change detection
  if (finalResult && SNAPSHOT_SAMPLE_RATE > 0) {
    try {
      const { getDatabase } = await import('../db/connection.js');
      await maybePersistSnapshot(getDatabase(), { asin, marketplace, html, update: finalResult });
    } catch { /* non-fatal */ }
  }

  return finalResult;
}

/**
 * Two final sanity gates applied to every hydrated row:
 *
 *   Guard 1 — implausible delivery time. Bot-degraded Amazon sessions can
 *   return a 60+ day delivery estimate together with a plausible-looking
 *   €3 shipping line. Both numbers are wrong; the canary doesn't catch this
 *   because the buybox price itself is fine. If deliveryEstimate exceeds
 *   45 days we drop the shipping/total and flag for reverification.
 *
 *   Guard 2 — implausible base price. Anything outside [€0.50, €50,000]
 *   is almost certainly a parser artifact, not a real Amazon offer.
 *
 * Both guards return a NEW object — never mutates `result`.
 */
function applyVerificationGuards(result, { asin, marketplace }) {
  let next = result;

  if (!isPricePlausible(next.basePrice) && next.basePrice !== null) {
    logger.warn(
      { asin, marketplace, basePrice: next.basePrice },
      'Verification guard: implausible basePrice — nulling row'
    );
    next = {
      ...next,
      basePrice: null,
      totalPrice: null,
      basePriceVerificationStatus: 'implausible',
      verificationTier: 'pending',
      needsReverification: true,
    };
  }

  const days = parseDeliveryDays(next.deliveryEstimate);
  if (days != null && days > 45) {
    logger.warn(
      { asin, marketplace, deliveryEstimate: next.deliveryEstimate, days },
      'Verification guard: implausible delivery time — clearing shipping/total'
    );
    next = {
      ...next,
      shippingPrice: null,
      totalPrice: null,
      shippingPriceSource: 'failed_sanity',
      deliveryVerificationStatus: 'implausible_delivery_time',
      verificationTier: 'pending',
      needsReverification: true,
    };
  }

  return next;
}

/**
 * Structured snapshot store for parser resilience.
 * Writes 1 in every SNAPSHOT_SAMPLE_RATE successful hydrations to
 * the 'hydration_snapshots' collection with TTL of 7 days.
 * A sudden drop in snapshot.shippingSource='confirmed' signals a DOM change.
 *
 * db.collection('hydration_snapshots').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
 */
export async function maybePersistSnapshot(db, { asin, marketplace, html, update }) {
  if (!db || !html || Math.random() > SNAPSHOT_SAMPLE_RATE) return;
  try {
    await db.collection('hydration_snapshots').insertOne({
      asin,
      marketplace,
      shippingSource: update?.shippingPriceSource ?? null,
      availabilityStatus: update?.availabilityStatus ?? null,
      basePrice: update?.basePrice ?? null,
      htmlSize: html.length,
      htmlPrefix: html.slice(0, 4096),
      capturedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
  } catch {
    // Non-fatal — never let snapshot writes break hydration
  }
}

export { hasBuyboxChanged, fetchDeliveryFragment, detectLayoutVersion };
