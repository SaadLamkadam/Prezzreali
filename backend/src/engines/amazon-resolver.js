/**
 * AMAZON PRODUCT RESOLVER
 *
 * Fetches and parses actual Amazon product pages
 * Extracts:
 * - Title
 * - Price (with currency)
 * - Availability status
 * - Shipping information
 * - Seller information
 * - Product restrictions
 *
 * Implementation strategy:
 * 1. Fetch product page via Amazon's URL
 * 2. Parse HTML using Cheerio
 * 3. Extract structured data from page
 * 4. Validate extracted data for consistency
 * 5. Return only data we're confident about
 *
 * NEVER infer when data is ambiguous
 * NEVER make up prices or availability
 */

import * as cheerio from 'cheerio';
import { getMaltaClient } from '../services/amazonSession.js';
import { logger } from '../utils/logger.js';
import { normalizeAmazonCategory } from '../utils/normalizeCategory.js';
import {
  readScraperCache,
  writeScraperCache,
  interpretScrapeResponse,
} from '../services/scraperCache.js';
import { recordScraperCacheOutcome } from '../services/workerMetrics.js';

const SCRAPER_CACHE_ENABLED = process.env.SCRAPER_CACHE_ENABLED === 'true';

// Cheerio selectors for the Amazon buy-box region. Whichever matches first
// is hashed as the fingerprint. Order mirrors backend/src/scripts/probe-extract2.js.
const BUY_BOX_SELECTORS = [
  '#corePriceDisplay_desktop_feature_div',
  '#corePrice_feature_div',
  '#apex_desktop',
];

function extractBuyBoxHtml($) {
  for (const sel of BUY_BOX_SELECTORS) {
    const el = $(sel).first();
    if (el.length > 0) {
      const html = el.html();
      if (html && html.length > 0) return html;
    }
  }
  return null;
}

export class AmazonResolver {
  constructor(config = {}) {
    this.config = {
      timeout: config.timeout || 15000,
      retries: config.retries || 2,
      ...config,
    };
  }

  /**
   * Fetch and parse an Amazon product page
   *
   * @param {string} asin - Amazon Standard Identification Number
   * @param {string} marketplace - Marketplace code (uk, de, it, fr, es)
   * @returns {Object} Parsed product data
   */
  async fetchProduct(asin, marketplace) {
    logger.info({ asin, marketplace }, 'Fetching product from Amazon');

    const domain = this._getDomainForMarketplace(marketplace);
    const url = `https://${domain}/dp/${asin}`;
    const { client } = await getMaltaClient(marketplace);

    let lastError;

    // Retry logic with exponential backoff
    for (let attempt = 0; attempt <= this.config.retries; attempt++) {
      try {
        const response = await client.get(url, { timeout: this.config.timeout });

        if (response.status !== 200) {
          throw new Error(`HTTP ${response.status}`);
        }

        // Parse the HTML
        const $ = cheerio.load(response.data);

        // Extract product data
        const product = this._parseProductPage($, asin, marketplace);

        if (!product.title) {
          throw new Error('Could not extract product title - page may be blocked');
        }

        logger.info(
          { asin, marketplace, title: product.title },
          'Product fetched successfully'
        );

        // Scraper-cache observer (instrumentation only — does not yet skip
        // the parse path). Behind SCRAPER_CACHE_ENABLED so prod runs only
        // when explicitly turned on. All cache calls are fire-and-forget;
        // failures must never affect product return.
        if (SCRAPER_CACHE_ENABLED) {
          try {
            const prior = await readScraperCache({ asin, marketplace });
            const decision = interpretScrapeResponse({
              statusCode: response.status,
              responseHeaders: response.headers,
              freshBuyBoxHtml: extractBuyBoxHtml($),
              prior,
            });
            recordScraperCacheOutcome(decision.outcome);
            if (decision.newCacheState) {
              await writeScraperCache({ asin, marketplace }, decision.newCacheState);
            }
          } catch (cacheErr) {
            logger.warn(
              { asin, marketplace, err: cacheErr.message },
              'Scraper cache observer failed (non-fatal)'
            );
          }
        }

        return product;
      } catch (error) {
        lastError = error;
        logger.warn(
          {
            asin,
            marketplace,
            attempt,
            error: error.message,
          },
          `Fetch attempt ${attempt + 1} failed`
        );

        // Wait before retry with exponential backoff
        if (attempt < this.config.retries) {
          const delay = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    // All retries exhausted
    logger.error(
      { asin, marketplace, error: lastError.message },
      'Failed to fetch product after all retries'
    );
    throw lastError;
  }

  /**
   * Parse a Cheerio-loaded Amazon product page
   * @private
   */
  _parseProductPage($, asin, marketplace) {
    const product = {
      asin,
      marketplace,
      title: null,
      price: null,
      availability: null,
      shipsTo: null,
      estimatedDaysMalta: null,
      shippingCostMalta: null,
      primeEligible: false,
      category: null,
      soldBy: null,
      shipsUsingAmazonGlobal: false,
      onlyShipsWithin: null,
      availableInCountry: null,
      shippingExclusions: null,
      euRestricted: false,
      outOfStock: false,
      primeOnly: false,
      limitedStock: false,
      inStock: false,
      parseErrors: [],
    };

    try {
      // Extract title
      const titleElements = [
        $('span#productTitle'),
        $('h1 span'),
        $('[data-feature-name="title"]'),
      ];
      const titleElement = titleElements.find((el) => el.text().trim().length > 0);
      if (titleElement) {
        product.title = titleElement.text().trim().substring(0, 500);
      }

      // Extract price
      const priceData = this._extractPrice($, marketplace);
      if (priceData) {
        product.price = priceData;
      }

      // Extract availability
      const availability = this._extractAvailability($);
      if (availability) {
        product.availability = availability.status;
        product.outOfStock = availability.outOfStock;
        product.inStock = availability.inStock;
        product.limitedStock = availability.limitedStock;
        product.primeOnly = availability.primeOnly;
      }

      // Extract shipping information
      const shipping = this._extractShippingInfo($);
      if (shipping) {
        product.shipsTo = shipping.shipsTo;
        product.shipsUsingAmazonGlobal = shipping.amazonGlobal;
        product.onlyShipsWithin = shipping.onlyShipsWithin;
        product.availableInCountry = shipping.availableInCountry;
        product.estimatedDaysMalta = shipping.estimatedDaysMalta;
        product.shippingCostMalta = shipping.costMalta;
      }

      // Extract Prime eligibility
      product.primeEligible = this._checkPrimeEligibility($);

      // Extract category — normalise Amazon breadcrumb to canonical UI category
      const breadcrumb = $('a.a-link-normal.s-color-base')
        .last()
        .text()
        .trim();
      if (breadcrumb && breadcrumb.length > 0) {
        product.category = normalizeAmazonCategory(breadcrumb) ?? breadcrumb;
      }

      // Extract seller information
      const seller = this._extractSeller($);
      if (seller) {
        product.soldBy = seller.name;
        product.shipsUsingAmazonGlobal = seller.amazonGlobal;
      }

      // Check for EU restrictions
      const euRestriction = this._checkEURestrictions($);
      product.euRestricted = euRestriction;

      // Log any parse errors
      if (product.parseErrors.length > 0) {
        logger.warn(
          { asin, errors: product.parseErrors },
          'Some fields could not be parsed'
        );
      }

      return product;
    } catch (error) {
      logger.error(
        { asin, error: error.message },
        'Parse error occurred'
      );
      throw new Error(`Failed to parse product page: ${error.message}`);
    }
  }

  /**
   * Extract price from product page
   * @private
   */
  _extractPrice($, marketplace) {
    // Multiple selectors for different page layouts
    const priceSelectors = [
      '.a-price-whole',
      '.a-price.a-text-price.a-size-medium.a-color-base',
      '[data-a-color="price"]',
      '.apexPriceToPay',
    ];

    let priceText = null;
    for (const selector of priceSelectors) {
      const element = $(selector).first();
      if (element.length > 0) {
        priceText = element.text().trim();
        if (priceText) break;
      }
    }

    if (!priceText) {
      return null;
    }

    // Parse currency and amount
    const currencyMap = {
      uk: { currency: '£', code: 'GBP' },
      de: { currency: '€', code: 'EUR' },
      it: { currency: '€', code: 'EUR' },
      fr: { currency: '€', code: 'EUR' },
      es: { currency: '€', code: 'EUR' },
    };

    const currencyInfo = currencyMap[marketplace] || {
      currency: '?',
      code: 'UNKNOWN',
    };

    // Extract just the number
    const numberMatch = priceText.match(/[\d,]+\.?\d*|\d+/);
    const amount = numberMatch
      ? parseFloat(numberMatch[0].replace(/,/g, ''))
      : null;

    if (!amount) {
      return null;
    }

    return {
      raw: priceText,
      amount,
      currency: currencyInfo.currency,
      currencyCode: currencyInfo.code,
      extractedAt: new Date(),
    };
  }

  /**
   * Extract availability status
   * @private
   */
  _extractAvailability($) {
    const availabilityText = [
      $('#availability span'),
      $('[data-feature-name="availability"] span'),
    ]
      .find((el) => el.text().length > 0)
      ?.text()
      .trim()
      .toLowerCase();

    if (!availabilityText) {
      return null;
    }

    return {
      status: availabilityText,
      outOfStock:
        availabilityText.includes('out of stock') ||
        availabilityText.includes('unavailable'),
      inStock:
        availabilityText.includes('in stock') &&
        !availabilityText.includes('out of'),
      limitedStock: availabilityText.includes('only') &&
        availabilityText.includes('left'),
      primeOnly:
        availabilityText.includes('prime') &&
        availabilityText.includes('only'),
    };
  }

  /**
   * Extract shipping information
   * @private
   */
  _extractShippingInfo($) {
    const info = {
      shipsTo: null,
      amazonGlobal: false,
      onlyShipsWithin: null,
      availableInCountry: null,
      estimatedDaysMalta: null,
      costMalta: null,
    };

    // Look for delivery information section
    const deliverySection = $('[data-feature-name="delivery"]');
    const shippingText = deliverySection.text().toLowerCase();

    // Check for "Ships to" information
    if (shippingText.includes('ships to')) {
      // Try to extract country list
      const matches = shippingText.match(/ships to[\s:]+(.*?)(?:\.|,|$)/i);
      if (matches) {
        info.shipsTo = matches[1]
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
      }
    }

    // Check for Amazon Global
    if (
      shippingText.includes('amazon global') ||
      shippingText.includes('global eligible')
    ) {
      info.amazonGlobal = true;
    }

    // Check for country-only shipping
    const onlyMatch = shippingText.match(
      /only ships (within|to) ([a-z\s,]+?)(?:\.|$)/i
    );
    if (onlyMatch) {
      info.onlyShipsWithin = onlyMatch[2].trim();
    }

    // Check for "Not available in your country" messaging
    if (shippingText.includes('not available in your country')) {
      info.availableInCountry = false;
    } else if (shippingText.includes('available in your country')) {
      info.availableInCountry = true;
    }

    return info;
  }

  /**
   * Check if product is Prime eligible
   * @private
   */
  _checkPrimeEligibility($) {
    const primeIndicators = [
      '.a-icon-prime', // Official Prime badge
      'span:contains("Prime")', // Text mention
      '[data-feature-name="prime"]',
    ];

    for (const selector of primeIndicators) {
      if ($(selector).length > 0) {
        return true;
      }
    }

    return false;
  }

  /**
   * Extract seller information
   * @private
   */
  _extractSeller($) {
    // Look for "Sold by" section
    const soldBySection = $('[data-feature-name="seller-info"]');
    let sellerName = soldBySection.text().trim();

    // Clean up the text
    sellerName = sellerName
      .replace(/Sold by\s+/i, '')
      .replace(/Return|Return to.*$/i, '')
      .trim();

    const info = {
      name: sellerName || 'Unknown Seller',
      amazonGlobal: false,
    };

    // Check if seller uses Amazon Global
    if ($('.a-icon-amazon-global').length > 0) {
      info.amazonGlobal = true;
    }

    return info;
  }

  /**
   * Check for EU-wide restrictions
   * @private
   */
  _checkEURestrictions($) {
    const pageText = $('body').text().toLowerCase();
    const restrictionKeywords = [
      'eu restriction',
      'restricted in the eu',
      'not available in europe',
      'uk only',
      'brexit restriction',
      'geographically restricted',
    ];

    for (const keyword of restrictionKeywords) {
      if (pageText.includes(keyword)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Get domain for marketplace
   * @private
   */
  _getDomainForMarketplace(marketplace) {
    const domains = {
      uk: 'amazon.co.uk',
      de: 'amazon.de',
      it: 'amazon.it',
      fr: 'amazon.fr',
      es: 'amazon.es',
    };

    return domains[marketplace.toLowerCase()] || 'amazon.co.uk';
  }
}

export default AmazonResolver;
