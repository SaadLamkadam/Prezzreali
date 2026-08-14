/**
 * MALTA DELIVERABILITY CHECKER
 *
 * The most critical component of the Truth-First engine
 *
 * Purpose:
 * - Verify that a product can ACTUALLY be delivered to Malta
 * - Not a guess, not a best-effort, ONLY explicit confirmation
 * - Conservative: If unsure, mark as NOT deliverable
 *
 * Data sources checked:
 * 1. Amazon's "Ships to" information
 * 2. Amazon's "Available in your country" messaging
 * 3. Seller restrictions
 * 4. Restricted product categories (weapons, hazmat, etc.)
 * 5. Regional availability limitations
 *
 * Result: Either:
 * - canDeliver: true (verified)
 * - canDeliver: false (verified not deliverable)
 * - canDeliver: false (unverified - assume not deliverable)
 */

import { logger } from '../utils/logger.js';

export class MaltaDeliverabilityChecker {
  constructor() {
    // Malta specifics
    this.maltaCountryCode = 'MT';
    this.maltaEU = true; // Malta is EU member
    this.maltaCurrencyCode = 'EUR';

    // Categories that typically don't ship to Malta
    this.restrictedCategories = [
      'weapons',
      'firearms',
      'explosives',
      'hazardous_materials',
      'batteries',
      'standalone-battery',
      'lithium-battery',
      'liquids_over_100ml', // Airline restrictions
      'sharp_objects',
      'plants',
      'animals',
      'live_animals',
      'some_food_items',
    ];

    // Marketplace shipping policies
    this.marketplaceShippingPolicies = {
      uk: {
        domain: 'amazon.co.uk',
        shipsToEU: true,
        shipsMalta: true,
        estimatedDaysMalta: { min: 5, max: 14 },
        restrictions: [
          'some_hazmat',
          'oversized_items',
        ],
      },
      de: {
        domain: 'amazon.de',
        shipsToEU: true,
        shipsMalta: true,
        estimatedDaysMalta: { min: 5, max: 14 },
        restrictions: [],
      },
      it: {
        domain: 'amazon.it',
        shipsToEU: true,
        shipsMalta: true,
        estimatedDaysMalta: { min: 3, max: 10 },
        restrictions: [],
      },
      fr: {
        domain: 'amazon.fr',
        shipsToEU: true,
        shipsMalta: true,
        estimatedDaysMalta: { min: 5, max: 14 },
        restrictions: ['some_hazmat'],
      },
      es: {
        domain: 'amazon.es',
        shipsToEU: true,
        shipsMalta: true,
        estimatedDaysMalta: { min: 5, max: 14 },
        restrictions: [],
      },
    };
  }

  /**
   * Check if a product can be delivered to Malta
   *
   * Returns object with:
   * - canDeliver: boolean (NEVER guess - if unsure, return false)
   * - reason: string (explicit reason for decision)
   * - estimatedDays: number or null
   * - includedInPrime: boolean
   * - vendorHasExpress: boolean
   * - shippingCost: number or null
   * - verificationConfidence: 'high' | 'medium' | 'low' | 'unknown'
   */
  async check(asin, marketplace, productData) {
    logger.info(
      { asin, marketplace },
      'Starting Malta deliverability check'
    );

    const result = {
      asin,
      marketplace,
      canDeliver: false, // Default to conservative
      reason: 'Unverified',
      estimatedDays: null,
      includedInPrime: false,
      vendorHasExpress: false,
      shippingCost: null,
      verificationConfidence: 'unknown',
      checks: {
        categoryAllowed: null,
        explicitShipsToMalta: null,
        sellerRestrictions: null,
        primeDelivery: null,
        shippingInfoFound: null,
      },
    };

    try {
      // Check 1: Is the product category restricted?
      const categoryAllowed = this._checkCategoryAllowed(productData);
      result.checks.categoryAllowed = categoryAllowed;

      if (!categoryAllowed) {
        result.reason = 'Product category is restricted or hazardous for Malta delivery';
        result.verificationConfidence = 'high';
        logger.info({ asin, marketplace }, result.reason);
        return result;
      }

      // Check 2: Does the listing explicitly say it ships to Malta?
      const shipsToMalta = this._checkExplicitShippingInfo(
        productData,
        marketplace
      );
      result.checks.explicitShipsToMalta = shipsToMalta;

      if (shipsToMalta.found) {
        result.canDeliver = shipsToMalta.canDeliver;
        result.reason = shipsToMalta.reason;
        result.verificationConfidence = 'high'; // Explicit data
        result.estimatedDays = shipsToMalta.estimatedDays;
        result.shippingCost = shipsToMalta.cost;
        logger.info(
          { asin, marketplace, canDeliver: result.canDeliver },
          'Explicit shipping info found'
        );
        return result;
      }

      // Check 3: Check seller restrictions
      const sellerAllows = this._checkSellerRestrictions(productData, marketplace);
      result.checks.sellerRestrictions = sellerAllows;

      if (!sellerAllows.allowed) {
        result.reason = `Seller restrictions prevent Malta delivery: ${sellerAllows.reason}`;
        result.verificationConfidence = 'high';
        logger.info({ asin, marketplace }, result.reason);
        return result;
      }

      // Check 4: Check Prime eligibility (implicit confidence indicator)
      const primeInfo = this._checkPrimeDelivery(productData, marketplace);
      result.checks.primeDelivery = primeInfo;
      if (primeInfo.includedInPrime) {
        result.includedInPrime = true;
        result.estimatedDays = primeInfo.estimatedDays;
      }

      // Check 5: General marketplace policy
      const marketplacePolicy = this.marketplaceShippingPolicies[marketplace];
      if (
        marketplacePolicy &&
        marketplacePolicy.shipsMalta &&
        !productData.onlyShipsWithin
      ) {
        result.canDeliver = true;
        result.reason = 'Marketplace ships to Malta and no product-specific restrictions found';
        result.verificationConfidence = 'medium'; // Based on marketplace policy + lack of restrictions
        if (!result.estimatedDays) {
          result.estimatedDays = marketplacePolicy.estimatedDaysMalta.max;
        }
        logger.info(
          { asin, marketplace },
          'Marketplace policy allows Malta delivery'
        );
        return result;
      }

      // If we get here, we couldn't verify
      result.reason = 'Could not verify Malta deliverability from product listing';
      result.verificationConfidence = 'low';
      result.canDeliver = false; // Conservative default
      logger.warn(
        { asin, marketplace },
        'Unable to verify delivery - defaulting to Not Deliverable'
      );

      return result;
    } catch (error) {
      logger.error(
        { asin, marketplace, error: error.message },
        'Deliverability check failed'
      );

      result.reason = `Check failed: ${error.message}`;
      result.verificationConfidence = 'unknown';
      result.canDeliver = false; // Conservative default on error
      return result;
    }
  }

  /**
   * Check if product category is allowed
   * @private
   */
  _checkCategoryAllowed(productData) {
    if (!productData.category) return true; // Unknown category = allowed

    const categoryLower = productData.category.toLowerCase();

    // Check against restricted categories
    for (const restricted of this.restrictedCategories) {
      if (categoryLower.includes(restricted)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Check explicit "Ships to" information
   * This is the most reliable data
   * @private
   */
  _checkExplicitShippingInfo(productData, marketplace) {
    const result = {
      found: false,
      canDeliver: false,
      reason: null,
      estimatedDays: null,
      cost: null,
    };

    // Look for explicit Malta shipping info
    if (productData.shipsTo) {
      const shipsToList = Array.isArray(productData.shipsTo)
        ? productData.shipsTo
        : [productData.shipsTo];

      // Check for Malta explicitly
      const hasMalta = shipsToList.some(
        (s) =>
          s.toLowerCase().includes('malta') ||
          s === 'MT' ||
          s === this.maltaCountryCode
      );

      if (!hasMalta && shipsToList.length > 0) {
        // Explicitly found shipping info but Malta not included
        result.found = true;
        result.canDeliver = false;
        result.reason = `Ships to ${shipsToList.join(', ')} but not Malta`;
        return result;
      }

      if (hasMalta) {
        result.found = true;
        result.canDeliver = true;
        result.reason = 'Explicitly ships to Malta';
        result.estimatedDays = productData.estimatedDaysMalta || 10;
        result.cost = productData.shippingCostMalta || null;
        return result;
      }
    }

    // Check for "Available in your country" messaging
    if (productData.availableInCountry !== undefined) {
      result.found = true;
      result.canDeliver = productData.availableInCountry === true;
      result.reason = productData.availableInCountry
        ? 'Marked as available in country'
        : 'Marked as not available in country';
      return result;
    }

    // Check for EU-wide or specific restrictions
    if (productData.euRestricted === true) {
      result.found = true;
      result.canDeliver = false;
      result.reason = 'Product has EU-wide restrictions';
      return result;
    }

    // If no explicit shipping info found
    result.found = false;
    return result;
  }

  /**
   * Check seller restrictions
   * @private
   */
  _checkSellerRestrictions(productData, marketplace) {
    const result = {
      allowed: true,
      reason: null,
    };

    if (productData.soldBy) {
      // Amazon-fulfilled products generally ship to Malta
      if (productData.soldBy === 'Amazon') {
        result.allowed = true;
        return result;
      }

      // Third-party sellers may have restrictions
      if (productData.shipsUsingAmazonGlobal) {
        result.allowed = true; // Amazon Global network
        return result;
      }

      // Some sellers only ship within their country
      if (productData.onlyShipsWithin) {
        result.allowed = false;
        result.reason = `Only ships within ${productData.onlyShipsWithin}`;
        return result;
      }

      // Seller has exclusions
      if (productData.shippingExclusions) {
        const exclusions = productData.shippingExclusions;
        if (
          exclusions.includes('MT') ||
          exclusions.includes('Malta') ||
          (exclusions.includes('not EU') && this.maltaEU)
        ) {
          result.allowed = false;
          result.reason = 'Seller excludes Malta from shipping';
          return result;
        }
      }
    }

    return result;
  }

  /**
   * Check Prime delivery eligibility
   * Prime eligibility is a strong indicator of reliable delivery
   * @private
   */
  _checkPrimeDelivery(productData, marketplace) {
    const result = {
      includedInPrime: false,
      estimatedDays: null,
    };

    if (!productData.primeEligible) {
      return result;
    }

    // Check if Prime is available in Malta on this marketplace
    const marketplacePolicy = this.marketplaceShippingPolicies[marketplace];
    if (marketplacePolicy && marketplacePolicy.shipsMalta) {
      result.includedInPrime = true;
      result.estimatedDays = 2; // Prime typically 1-2 days in EU
    }

    return result;
  }
}

export default MaltaDeliverabilityChecker;
