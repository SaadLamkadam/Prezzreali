/**
 * Price row sanity gate.
 *
 * Every price row written to the products collection must pass through this
 * function. It nulls or flags values that are almost certainly scrape errors,
 * so the user-facing layer never has to render obviously-wrong totals.
 *
 * Rules (INV-SANITY-001):
 *   - deliveryEstimate parseable to > 45 days   → null (cross-EU never legitimately exceeds this)
 *   - shippingPrice > basePrice * 0.6           → null shipping + total, mark verificationTier 'suspect'
 *   - basePrice <= 0                            → null all price fields (€0 is always wrong)
 *
 * Immutable: returns a NEW object. Never mutates input.
 *
 * The function is pure and synchronous — no I/O, no DB. Logging is optional
 * (only fires when a sanitize action is taken, via the injected logger).
 */

const DELIVERY_DAYS_HARD_CAP = 45;
const SHIPPING_RATIO_CAP = 0.6;

/**
 * Parse a delivery-estimate string into an upper-bound number of days.
 *
 * Handles:
 *   "5-7 days"   → 7
 *   "30 days"    → 30
 *   "Tomorrow"   → NaN (caller treats NaN as "no signal")
 *
 * @param {string|null|undefined} raw
 * @returns {number}  upper-bound days, or NaN if unparseable
 */
function parseDeliveryUpperBoundDays(raw) {
  if (!raw) return NaN;
  const s = String(raw).toLowerCase().replace(/days?/g, '').trim();
  const last = s.includes('-') ? s.split('-').pop().trim() : s;
  return parseFloat(last);
}

/**
 * Apply every sanity rule to a price row.
 *
 * @param {object} row
 * @param {{ warn: Function }} [logger]
 * @returns {object} new row
 */
export function sanitizePriceRow(row, logger = null) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  const ctx = { asin: out.asin, marketplace: out.marketplace };

  // Rule 1: delivery estimate >45 days is almost certainly a parse error.
  // Amazon cross-EU shipping to Malta is typically 5-15 days; 45 is a wide
  // upper bound that legitimately leaves all real cases untouched.
  if (out.deliveryEstimate) {
    const days = parseDeliveryUpperBoundDays(out.deliveryEstimate);
    if (Number.isFinite(days) && days > DELIVERY_DAYS_HARD_CAP) {
      logger?.warn?.(
        { ...ctx, deliveryEstimate: out.deliveryEstimate, parsedDays: days },
        'Sanity: delivery estimate exceeds 45-day cap — nulling'
      );
      out.deliveryEstimate = null;
    }
  }

  // Rule 2: shipping > 60% of base is almost certainly a wrong DOM node
  // (a coupon amount, a different product's price, an installment row).
  // Null shipping + total, flag as suspect so downstream code never builds
  // an affiliate link from it. Keep basePrice — it's likely still correct.
  if (
    typeof out.shippingPrice === 'number' &&
    typeof out.basePrice === 'number' &&
    out.basePrice > 0 &&
    out.shippingPrice > out.basePrice * SHIPPING_RATIO_CAP
  ) {
    logger?.warn?.(
      { ...ctx, shippingPrice: out.shippingPrice, basePrice: out.basePrice },
      'Sanity: shipping exceeds 60% of base — nulling shipping, marking suspect'
    );
    out.shippingPrice = null;
    out.totalPrice = null;
    out.shippingPriceSource = 'suspicious_high';
    out.verificationTier = 'suspect';
  }

  // Rule 3: basePrice <= 0 is always wrong. Null every dependent field.
  if (typeof out.basePrice === 'number' && out.basePrice <= 0) {
    logger?.warn?.(
      { ...ctx, basePrice: out.basePrice },
      'Sanity: basePrice <= 0 — nulling all price fields'
    );
    out.basePrice = null;
    out.shippingPrice = null;
    out.totalPrice = null;
  }

  return out;
}

export const __internals = {
  parseDeliveryUpperBoundDays,
  DELIVERY_DAYS_HARD_CAP,
  SHIPPING_RATIO_CAP,
};
