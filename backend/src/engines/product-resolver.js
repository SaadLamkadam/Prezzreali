/**
 * PRODUCT RESOLVER
 *
 * Determines real purchasability and delivery to Malta.
 *
 * INPUT
 * asin: string
 * marketplace: "de" | "it" | "fr" | "es" | "co.uk"
 * delivery_country: "MT"
 *
 * OUTPUT (STRICT)
 * {
 *   asin: string,
 *   marketplace: string,
 *   availability: "available" | "restricted" | "no_malta_shipping" | "hard_unavailable",
 *   base_price_original: number | null,
 *   currency_original: "EUR" | "GBP" | "USD" | null,
 *   base_price_eur: number | null,
 *   shipping_eur: number | null,
 *   total_price_eur: number | null,
 *   delivery_days: string | null,
 *   confidence: number,
 *   last_checked: ISO8601,
 *   source: "cache" | "lightweight" | "fallback"
 * }
 *
 * RULES
 * - Never upgrade availability if ambiguous
 * - hard_unavailable ⇒ all prices MUST be null
 * - no_malta_shipping ⇒ base price allowed, no total price
 * - Confidence < 0.7 if fallback used
 * - Never follow affiliate redirects
 */

import { logger } from '../utils/logger.js';
import { AmazonResolver } from './amazon-resolver.js';
import { MaltaDeliverabilityChecker } from './malta-deliverability.js';

/**
 * Exchange rate snapshot (fallback).
 *
 * These are static rates set on SNAPSHOT_DATE. They are used as a fallback
 * when no env overrides are present and no live-rate update mechanism exists.
 *
 * Env overrides (optional, Railway/Railway-env or .env):
 *   EXCHANGE_RATE_GBP_TO_EUR  — e.g. "1.17"
 *   EXCHANGE_RATE_USD_TO_EUR  — e.g. "0.94"
 *   EXCHANGE_RATE_DATE        — e.g. "2026-05-08" (ISO date the rates were set)
 *
 * Any non-EUR price converted with rates older than STALE_RATE_DAYS is
 * labelled rate_source:'snapshot-stale' in the resolver output so downstream
 * consumers can suppress confirmed-price treatment.
 */
const SNAPSHOT_DATE = '2026-05-14'; // date the GBP/USD fallback rates were recorded
const STALE_RATE_DAYS = 30;

const EXCHANGE_RATES = {
  EUR: 1.0,
  GBP: process.env.EXCHANGE_RATE_GBP_TO_EUR
    ? parseFloat(process.env.EXCHANGE_RATE_GBP_TO_EUR)
    : 1.1543,
  USD: process.env.EXCHANGE_RATE_USD_TO_EUR
    ? parseFloat(process.env.EXCHANGE_RATE_USD_TO_EUR)
    : 0.8537,
};

const EXCHANGE_RATE_DATE = process.env.EXCHANGE_RATE_DATE || SNAPSHOT_DATE;

const EXCHANGE_RATE_AGE_DAYS = (() => {
  const d = new Date(EXCHANGE_RATE_DATE);
  return isNaN(d.getTime())
    ? Infinity
    : Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
})();

// 'env' = operator-supplied override; 'snapshot' = built-in fallback on time; 'snapshot-stale' = fallback past threshold
const EXCHANGE_RATE_SOURCE = process.env.EXCHANGE_RATE_DATE || process.env.EXCHANGE_RATE_GBP_TO_EUR
  ? 'env'
  : EXCHANGE_RATE_AGE_DAYS > STALE_RATE_DAYS
    ? 'snapshot-stale'
    : 'snapshot';

/**
 * Standard shipping costs to Malta by marketplace (in EUR)
 * These are conservative estimates based on typical Amazon Global shipping
 */
const STANDARD_SHIPPING_COSTS = {
  de: { min: 6.99, max: 15.99, default: 9.99 },
  it: { min: 4.99, max: 12.99, default: 7.99 },
  fr: { min: 6.99, max: 15.99, default: 9.99 },
  es: { min: 6.99, max: 14.99, default: 8.99 },
  'co.uk': { min: 8.99, max: 19.99, default: 12.99 },
};

/**
 * Delivery estimates to Malta by marketplace (in days)
 */
const DELIVERY_ESTIMATES = {
  de: { min: 5, max: 14, default: '7-10' },
  it: { min: 3, max: 10, default: '5-7' },
  fr: { min: 5, max: 14, default: '7-10' },
  es: { min: 5, max: 14, default: '7-10' },
  'co.uk': { min: 5, max: 14, default: '7-14' },
};

/**
 * Validates and normalizes marketplace code
 * @param {string} marketplace - Input marketplace code
 * @returns {string} Normalized marketplace code
 */
function normalizeMarketplace(marketplace) {
  const normalized = marketplace.toLowerCase().trim();

  // Map various formats to standard codes
  const mapping = {
    'uk': 'co.uk',
    'gb': 'co.uk',
    'great britain': 'co.uk',
    'germany': 'de',
    'italy': 'it',
    'france': 'fr',
    'spain': 'es',
  };

  return mapping[normalized] || normalized;
}

/**
 * Converts amount from original currency to EUR
 * @param {number} amount - Amount in original currency
 * @param {string} currency - Original currency code (EUR, GBP, USD)
 * @returns {number} Amount in EUR
 */
function convertToEUR(amount, currency) {
  if (!amount || isNaN(amount)) return null;
  if (!currency) return null;

  const upperCurrency = currency.toUpperCase();
  const rate = EXCHANGE_RATES[upperCurrency];

  if (!rate) {
    logger.warn({ currency }, 'Unknown currency for conversion, returning original amount');
    return amount;
  }

  return Math.round(amount * rate * 100) / 100; // Round to 2 decimal places
}

/**
 * Product Resolver Class
 *
 * Main entry point for resolving product availability and pricing
 * with strict adherence to the output contract.
 */
export class ProductResolver {
  constructor(config = {}) {
    this.config = {
      timeout: config.timeout || 15000,
      retries: config.retries || 2,
      cacheEnabled: config.cacheEnabled !== false,
      cacheTTLMinutes: config.cacheTTLMinutes || 60,
      ...config,
    };

    this.amazonResolver = new AmazonResolver(config);
    this.maltaChecker = new MaltaDeliverabilityChecker();

    // Simple in-memory cache (in production, use Redis/MongoDB)
    this.cache = new Map();
  }

  /**
   * Resolve a single product
   *
   * @param {string} asin - Amazon Standard Identification Number
   * @param {string} marketplace - Marketplace code
   * @param {string} deliveryCountry - Delivery country code (default: "MT")
   * @returns {Object} Resolver result following strict output format
   */
  async resolve(asin, marketplace, deliveryCountry = 'MT') {
    const startTime = Date.now();
    const normalizedMarketplace = normalizeMarketplace(marketplace);

    logger.info(
      { asin, marketplace: normalizedMarketplace, deliveryCountry },
      'Starting product resolution'
    );

    // Validate inputs
    if (!asin || typeof asin !== 'string') {
      return this._createErrorResult(asin, marketplace, 'Invalid ASIN provided');
    }

    if (!['de', 'it', 'fr', 'es', 'co.uk'].includes(normalizedMarketplace)) {
      return this._createErrorResult(asin, marketplace, `Unsupported marketplace: ${marketplace}`);
    }

    if (deliveryCountry !== 'MT') {
      logger.warn(
        { asin, deliveryCountry },
        'Non-Malta delivery country requested, proceeding but results may vary'
      );
    }

    // Check cache first
    if (this.config.cacheEnabled) {
      const cached = this._getCached(asin, normalizedMarketplace);
      if (cached) {
        logger.info({ asin, marketplace: normalizedMarketplace }, 'Returning cached result');
        return {
          ...cached,
          source: 'cache',
        };
      }
    }

    try {
      // Fetch product data from Amazon
      const productData = await this.amazonResolver.fetchProduct(asin, normalizedMarketplace);

      // Check Malta deliverability
      const maltaCheck = await this.maltaChecker.check(asin, normalizedMarketplace, productData);

      // Determine availability status
      const availability = this._determineAvailability(productData, maltaCheck);

      // Calculate pricing
      const pricing = this._calculatePricing(productData, availability, normalizedMarketplace);

      // Determine confidence score
      const confidence = this._calculateConfidence(productData, maltaCheck, availability);

      // Determine delivery estimate
      const deliveryDays = this._determineDeliveryDays(productData, maltaCheck, normalizedMarketplace);

      // Build result
      const needsConversion = pricing.currencyOriginal && pricing.currencyOriginal !== 'EUR';
      const result = {
        asin: asin.toUpperCase(),
        marketplace: normalizedMarketplace,
        availability,
        base_price_original: pricing.baseOriginal,
        currency_original: pricing.currencyOriginal,
        base_price_eur: pricing.baseEUR,
        shipping_eur: pricing.shippingEUR,
        total_price_eur: pricing.totalEUR,
        delivery_days: deliveryDays,
        confidence,
        exchange_rate_date: EXCHANGE_RATE_DATE,
        // Only present when a currency conversion was applied. 'snapshot-stale' means
        // the rate is older than STALE_RATE_DAYS — the converted EUR price is an estimate.
        price_conversion_source: needsConversion ? EXCHANGE_RATE_SOURCE : undefined,
        last_checked: new Date().toISOString(),
        source: 'lightweight',
      };

      // Validate invariants
      const validation = this._validateResult(result);
      if (!validation.valid) {
        logger.error(
          { asin, violations: validation.violations },
          'Result validation failed'
        );
        // Return hard_unavailable on validation failure (conservative)
        return this._createHardUnavailableResult(asin, normalizedMarketplace, confidence);
      }

      // Cache the result
      if (this.config.cacheEnabled) {
        this._setCached(asin, normalizedMarketplace, result);
      }

      logger.info(
        {
          asin,
          marketplace: normalizedMarketplace,
          availability,
          confidence,
          duration: Date.now() - startTime
        },
        'Product resolution complete'
      );

      return result;

    } catch (error) {
      logger.error(
        { asin, marketplace: normalizedMarketplace, error: error.message },
        'Product resolution failed'
      );

      // Return fallback result
      return this._createFallbackResult(asin, normalizedMarketplace, error.message);
    }
  }

  /**
   * Resolve a batch of discovery candidates (asin + marketplace pairs).
   *
   * @param {Array<{asin: string, marketplace: string}>} candidates
   * @param {string} deliveryCountry
   * @returns {Promise<Array<Object>>}
   */
  async resolveCandidates(candidates = [], deliveryCountry = 'MT') {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return [];
    }

    const deduped = Array.from(
      new Map(
        candidates
          .map((candidate) => ({
            asin: String(candidate?.asin || '').trim().toUpperCase(),
            marketplace: normalizeMarketplace(String(candidate?.marketplace || '')),
          }))
          .filter((candidate) => candidate.asin && candidate.marketplace)
          .map((candidate) => [`${candidate.asin}:${candidate.marketplace}`, candidate])
      ).values()
    );

    const results = [];
    for (const candidate of deduped) {
      const result = await this.resolve(
        candidate.asin,
        candidate.marketplace,
        deliveryCountry
      );
      results.push(result);
    }

    return results;
  }

  /**
   * Determine availability status based on product data and Malta check
   * @private
   */
  _determineAvailability(productData, maltaCheck) {
    // Priority 1: Check for hard unavailability
    if (productData.outOfStock === true) {
      return 'hard_unavailable';
    }

    if (productData.availability?.toLowerCase().includes('currently unavailable')) {
      return 'hard_unavailable';
    }

    if (productData.availability?.toLowerCase().includes('discontinued')) {
      return 'hard_unavailable';
    }

    // Priority 2: Check for explicit Malta shipping restriction
    if (maltaCheck.canDeliver === false) {
      // Differentiate between "no Malta shipping" vs "hard unavailable"
      if (maltaCheck.reason?.toLowerCase().includes('not') &&
          maltaCheck.reason?.toLowerCase().includes('malta')) {
        return 'no_malta_shipping';
      }
      return 'restricted';
    }

    // Priority 3: Check for EU/product restrictions
    if (productData.euRestricted === true) {
      return 'restricted';
    }

    if (maltaCheck.checks?.categoryAllowed === false) {
      return 'restricted';
    }

    // Priority 4: Check for explicit "only ships within" restrictions
    if (productData.onlyShipsWithin &&
        !productData.onlyShipsWithin.toLowerCase().includes('eu')) {
      return 'no_malta_shipping';
    }

    // Priority 5: Check availability text for ambiguous states
    const availabilityText = (productData.availability || '').toLowerCase();

    if (availabilityText.includes('out of stock')) {
      return 'hard_unavailable';
    }

    if (availabilityText.includes('temporarily unavailable')) {
      return 'hard_unavailable';
    }

    // Prime-only products are available but with restrictions
    if (productData.primeOnly === true) {
      // Prime is available in Malta for EU marketplaces
      return 'available';
    }

    // Limited stock is still available
    if (productData.limitedStock === true || availabilityText.includes('only')) {
      return 'available';
    }

    // Explicit in stock
    if (productData.inStock === true || availabilityText.includes('in stock')) {
      return 'available';
    }

    // If we have Malta delivery confirmed but unclear stock status
    if (maltaCheck.canDeliver === true) {
      // Unknown stock status, but can deliver - mark available but lower confidence
      return 'available';
    }

    // Default: if unclear, be conservative
    logger.warn(
      { availabilityText, maltaCheck: maltaCheck.canDeliver },
      'Unclear availability, defaulting to restricted'
    );
    return 'restricted';
  }

  /**
   * Calculate pricing in original currency and EUR
   * @private
   */
  _calculatePricing(productData, availability, marketplace) {
    const result = {
      baseOriginal: null,
      currencyOriginal: null,
      baseEUR: null,
      shippingEUR: null,
      totalEUR: null,
    };

    // INVARIANT: hard_unavailable has no prices
    if (availability === 'hard_unavailable') {
      return result;
    }

    // Extract original price
    if (productData.price) {
      result.baseOriginal = productData.price.amount || null;
      result.currencyOriginal = productData.price.currencyCode || null;
    }

    // Convert base price to EUR
    if (result.baseOriginal && result.currencyOriginal) {
      result.baseEUR = convertToEUR(result.baseOriginal, result.currencyOriginal);
    }

    // Calculate shipping
    if (availability !== 'hard_unavailable') {
      // Use extracted shipping cost if available
      if (productData.shippingCostMalta) {
        result.shippingEUR = productData.shippingCostMalta;
      } else if (productData.shipsUsingAmazonGlobal) {
        // Amazon Global typically has standard rates
        const estimates = STANDARD_SHIPPING_COSTS[marketplace];
        result.shippingEUR = estimates?.default || 9.99;
      } else {
        // Conservative estimate
        const estimates = STANDARD_SHIPPING_COSTS[marketplace];
        result.shippingEUR = estimates?.default || 9.99;
      }
    }

    // Calculate total price
    // INVARIANT: no_malta_shipping has no total price (shipping unknown)
    if (availability !== 'hard_unavailable' && availability !== 'no_malta_shipping') {
      if (result.baseEUR !== null && result.shippingEUR !== null) {
        result.totalEUR = Math.round((result.baseEUR + result.shippingEUR) * 100) / 100;
      }
    }

    return result;
  }

  /**
   * Calculate confidence score based on data quality
   * @private
   */
  _calculateConfidence(productData, maltaCheck, availability) {
    let confidence = 0.5; // Start neutral

    // Boost confidence for explicit data
    if (productData.price?.amount) {
      confidence += 0.1;
    }

    if (productData.availability) {
      confidence += 0.1;
    }

    // Malta check confidence
    if (maltaCheck.verificationConfidence === 'high') {
      confidence += 0.2;
    } else if (maltaCheck.verificationConfidence === 'medium') {
      confidence += 0.1;
    } else if (maltaCheck.verificationConfidence === 'low') {
      confidence -= 0.1;
    }

    // Explicit shipping info boosts confidence
    if (productData.shipsTo && Array.isArray(productData.shipsTo)) {
      confidence += 0.1;
    }

    // Hard unavailable with clear reason is high confidence
    if (availability === 'hard_unavailable' && productData.outOfStock === true) {
      confidence += 0.1;
    }

    // Clamp to valid range
    confidence = Math.max(0, Math.min(1, confidence));

    return Math.round(confidence * 100) / 100;
  }

  /**
   * Determine delivery days estimate
   * @private
   */
  _determineDeliveryDays(productData, maltaCheck, marketplace) {
    // Use extracted data if available
    if (productData.estimatedDaysMalta) {
      return String(productData.estimatedDaysMalta);
    }

    // Use Malta check data
    if (maltaCheck.estimatedDays) {
      if (typeof maltaCheck.estimatedDays === 'object') {
        return `${maltaCheck.estimatedDays.min}-${maltaCheck.estimatedDays.max}`;
      }
      return String(maltaCheck.estimatedDays);
    }

    // Use marketplace defaults
    const estimates = DELIVERY_ESTIMATES[marketplace];
    if (estimates) {
      return estimates.default;
    }

    return '7-14';
  }

  /**
   * Validate result invariants
   * @private
   */
  _validateResult(result) {
    const violations = [];

    // INVARIANT: hard_unavailable has all null prices
    if (result.availability === 'hard_unavailable') {
      if (result.base_price_original !== null) {
        violations.push('hard_unavailability requires null base_price_original');
      }
      if (result.base_price_eur !== null) {
        violations.push('hard_unavailability requires null base_price_eur');
      }
      if (result.shipping_eur !== null) {
        violations.push('hard_unavailability requires null shipping_eur');
      }
      if (result.total_price_eur !== null) {
        violations.push('hard_unavailability requires null total_price_eur');
      }
    }

    // INVARIANT: no_malta_shipping has null total price
    if (result.availability === 'no_malta_shipping') {
      if (result.total_price_eur !== null) {
        violations.push('no_malta_shipping requires null total_price_eur');
      }
    }

    // INVARIANT: confidence in valid range
    if (result.confidence < 0 || result.confidence > 1) {
      violations.push('confidence must be between 0 and 1');
    }

    // INVARIANT: availability is valid enum value
    const validAvailabilities = ['available', 'restricted', 'no_malta_shipping', 'hard_unavailable'];
    if (!validAvailabilities.includes(result.availability)) {
      violations.push(`invalid availability: ${result.availability}`);
    }

    // INVARIANT: source is valid enum value
    const validSources = ['cache', 'lightweight', 'fallback'];
    if (!validSources.includes(result.source)) {
      violations.push(`invalid source: ${result.source}`);
    }

    // INVARIANT: exchange rate date is always present (YYYY-MM-DD)
    if (!result.exchange_rate_date || !/^\d{4}-\d{2}-\d{2}$/.test(result.exchange_rate_date)) {
      violations.push('exchange_rate_date must be present in YYYY-MM-DD format');
    }

    return {
      valid: violations.length === 0,
      violations,
    };
  }

  /**
   * Create error/fallback result
   * @private
   */
  _createFallbackResult(asin, marketplace, errorMessage) {
    return {
      asin: asin?.toUpperCase() || 'UNKNOWN',
      marketplace: marketplace || 'unknown',
      availability: 'restricted',
      base_price_original: null,
      currency_original: null,
      base_price_eur: null,
      shipping_eur: null,
      total_price_eur: null,
      delivery_days: null,
      confidence: 0.3, // Low confidence for fallback
      exchange_rate_date: EXCHANGE_RATE_DATE,
      last_checked: new Date().toISOString(),
      source: 'fallback',
    };
  }

  /**
   * Create hard_unavailable result
   * @private
   */
  _createHardUnavailableResult(asin, marketplace, confidence = 0.5) {
    return {
      asin: asin?.toUpperCase() || 'UNKNOWN',
      marketplace: marketplace || 'unknown',
      availability: 'hard_unavailable',
      base_price_original: null,
      currency_original: null,
      base_price_eur: null,
      shipping_eur: null,
      total_price_eur: null,
      delivery_days: null,
      confidence,
      exchange_rate_date: EXCHANGE_RATE_DATE,
      last_checked: new Date().toISOString(),
      source: 'fallback',
    };
  }

  /**
   * Create error result for invalid inputs
   * @private
   */
  _createErrorResult(asin, marketplace, errorMessage) {
    logger.error({ asin, marketplace, error: errorMessage }, 'Invalid input for resolution');

    return {
      asin: asin?.toUpperCase() || 'UNKNOWN',
      marketplace: marketplace || 'unknown',
      availability: 'hard_unavailable',
      base_price_original: null,
      currency_original: null,
      base_price_eur: null,
      shipping_eur: null,
      total_price_eur: null,
      delivery_days: null,
      confidence: 0,
      exchange_rate_date: EXCHANGE_RATE_DATE,
      last_checked: new Date().toISOString(),
      source: 'fallback',
    };
  }

  /**
   * Get cached result
   * @private
   */
  _getCached(asin, marketplace) {
    const key = `${asin}_${marketplace}`;
    const cached = this.cache.get(key);

    if (!cached) return null;

    // Check expiry
    if (new Date() > new Date(cached.expiresAt)) {
      this.cache.delete(key);
      return null;
    }

    return cached.data;
  }

  /**
   * Set cached result
   * @private
   */
  _setCached(asin, marketplace, result) {
    const key = `${asin}_${marketplace}`;

    // Determine TTL based on availability
    const ttlHours = {
      available: 6,
      restricted: 6,
      no_malta_shipping: 24,
      hard_unavailable: 24,
    }[result.availability] || 6;

    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

    this.cache.set(key, {
      data: result,
      expiresAt: expiresAt.toISOString(),
    });
  }

  /**
   * Clear cache for specific ASIN or all entries
   * @param {string} asin - Optional ASIN to clear
   * @param {string} marketplace - Optional marketplace to clear
   */
  clearCache(asin = null, marketplace = null) {
    if (asin && marketplace) {
      const key = `${asin}_${marketplace}`;
      this.cache.delete(key);
      logger.info({ asin, marketplace }, 'Cleared cache entry');
    } else if (asin) {
      // Clear all marketplaces for this ASIN
      for (const key of this.cache.keys()) {
        if (key.startsWith(`${asin}_`)) {
          this.cache.delete(key);
        }
      }
      logger.info({ asin }, 'Cleared all cache entries for ASIN');
    } else {
      // Clear all
      this.cache.clear();
      logger.info('Cleared entire cache');
    }
  }

  /**
   * Get cache statistics
   */
  getCacheStats() {
    let valid = 0;
    let expired = 0;
    const now = new Date();

    for (const [key, entry] of this.cache.entries()) {
      if (new Date(entry.expiresAt) > now) {
        valid++;
      } else {
        expired++;
      }
    }

    return {
      total: this.cache.size,
      valid,
      expired,
    };
  }
}

export default ProductResolver;

// Named exports for test introspection and external consumers that need to
// know whether a converted price is based on snapshot or env-supplied rates.
export { EXCHANGE_RATES, EXCHANGE_RATE_DATE, EXCHANGE_RATE_SOURCE, EXCHANGE_RATE_AGE_DAYS, STALE_RATE_DAYS };
