/**
 * TRUTH-FIRST AMAZON PRODUCT ENGINE
 *
 * Core principles:
 * - Never hallucinate products, prices, or availability
 * - Never infer when data is ambiguous
 * - Never mix discovery with resolution phases
 * - Always show "last checked" timestamp, NEVER "real-time"
 * - Present conservatively - only verified data
 *
 * Separation of concerns:
 * 1. DISCOVERY: Find potentially relevant products (fuzzy OK here)
 * 2. RESOLUTION: Verify each product is actually purchasable
 * 3. VALIDATION: Check Malta deliverability specifically
 *
 * Data flow:
 * Query → Discovery (candidates) → Resolution (verified) → Validation (Malta check)
 */

import { logger } from '../utils/logger.js';
import { load } from 'cheerio';
import { AmazonResolver } from './amazon-resolver.js';
import { getMaltaClient } from '../services/amazonSession.js';
import { MaltaDeliverabilityChecker } from './malta-deliverability.js';
import { DiscoveryCandidate, ResolvedProduct } from './truth-first-types.js';

// Re-export for callers that imported the value-objects from this module.
export { DiscoveryCandidate, ResolvedProduct };

/**
 * Truth-First Engine
 *
 * Manages the complete discovery → resolution → validation pipeline
 */
export class TruthFirstEngine {
  constructor(db, config = {}) {
    this.db = db;
    this.config = {
      discoveryTimeout: config.discoveryTimeout || 10000, // 10 seconds
      resolutionTimeout: config.resolutionTimeout || 15000, // 15 seconds
      resolutionCacheTTL: config.resolutionCacheTTL || 24 * 60 * 60 * 1000, // 24 hours
      discoveryRetryAttempts: config.discoveryRetryAttempts || 2,
      resolutionRetryAttempts: config.resolutionRetryAttempts || 3,
    };

    this.resolver = new AmazonResolver(config);
    this.maltaChecker = new MaltaDeliverabilityChecker();
  }

  /**
   * PHASE 1: DISCOVERY
   *
   * Find potentially relevant products via Amazon search
   * Results are candidates - not verified
   *
   * @param {string} query - Product search query
   * @param {string[]} marketplaces - Marketplaces to search
   * @returns {Object} Discovery result with candidates
   */
  async discover(query, marketplaces = ['de', 'it', 'fr', 'es']) {
    const normalizedMarketplaces = marketplaces
      .map((marketplace) => this._normalizeDiscoveryMarketplace(marketplace))
      .filter(Boolean);

    logger.info({ query, marketplaces: normalizedMarketplaces }, 'Starting discovery phase');

    try {
      // Check discovery cache
      const db = this.db;
      const cacheKey = `discovery_${query.toLowerCase()}_${normalizedMarketplaces.slice().sort().join('_')}`;
      const cached = await db
        .collection('discovery_cache')
        .findOne({ _id: cacheKey });

      if (cached && Date.now() - cached.discoveredAt < 60 * 60 * 1000) {
        // Cache valid (1 hour)
        logger.info({ query }, 'Returning cached discovery candidates');
        return {
          query,
          marketplaces: normalizedMarketplaces,
          candidates: cached.candidates,
          source: 'cache',
          discoveredAt: new Date(cached.discoveredAt),
          isFresh: true,
          note: 'These are discovery candidates. Prices/availability are unverified.',
        };
      }

      const settled = await Promise.allSettled(
        normalizedMarketplaces.map((marketplace) =>
          this._discoverMarketplaceCandidates(query, marketplace)
        )
      );

      const candidates = settled
        .filter((result) => result.status === 'fulfilled')
        .flatMap((result) => result.value);

      // Cache the discovery for future use
      await db.collection('discovery_cache').updateOne(
        { _id: cacheKey },
        {
          $set: {
            query: query.toLowerCase(),
            candidates: candidates.map((c) => c.toJSON()),
            discoveredAt: Date.now(),
            marketplaces: normalizedMarketplaces,
          },
        },
        { upsert: true }
      );

      logger.info(
        { query, candidateCount: candidates.length },
        'Discovery phase complete'
      );

      return {
        query,
        marketplaces: normalizedMarketplaces,
        candidates: candidates.map((c) => c.toJSON()),
        source: 'scraper',
        discoveredAt: new Date(),
        isFresh: true,
        note: 'These are discovery candidates. Prices/availability are unverified.',
      };
    } catch (error) {
      logger.error({ error, query }, 'Discovery phase failed');
      throw {
        phase: 'discovery',
        error: error.message,
        recoverable: true,
      };
    }
  }

  /**
   * PHASE 2: RESOLUTION
   *
   * Verify that discovered products are actually purchasable
   * Fetch actual prices, availability, shipping info
   *
   * @param {string[]} asins - ASINs to resolve
   * @param {string[]} marketplaces - Marketplaces to check
   * @returns {Object} Resolved products
   */
  async resolve(asins, marketplaces = ['de', 'it', 'fr', 'es']) {
    const normalizedMarketplaces = marketplaces
      .map((marketplace) => this._normalizeMarketplace(marketplace))
      .filter(Boolean);

    logger.info({ asinCount: asins.length, marketplaces: normalizedMarketplaces }, 'Starting resolution phase');

    const targets = [];
    for (const asin of asins) {
      for (const marketplace of normalizedMarketplaces) {
        targets.push({ asin, marketplace });
      }
    }

    const { resolved, errors } = await this._resolveTargets(targets);

    logger.info(
      { resolvedCount: resolved.length, errorCount: errors.length },
      'Resolution phase complete'
    );

    return {
      resolved: resolved.map((p) => p.toJSON()),
      errors,
      timestamp: new Date(),
      completeness: {
        total: targets.length,
        successful: resolved.length,
        failed: errors.length,
      },
      note: 'Only products marked as "deliverableToMalta: true" should be shown to users.',
    };
  }

  /**
   * PHASE 2: RESOLUTION (CANDIDATE PAIRS)
   *
   * Resolve exactly the discovered (asin, marketplace) pairs.
   * This avoids cartesian expansion and keeps discovery->resolver flow strict.
   *
   * @param {Array<{asin: string, marketplace: string}>} candidates
   * @returns {Object} Resolved products
   */
  async resolveCandidates(candidates = []) {
    const targets = candidates
      .map((candidate) => ({
        asin: String(candidate?.asin || '').trim().toUpperCase(),
        marketplace: this._normalizeMarketplace(candidate?.marketplace),
      }))
      .filter((candidate) => candidate.asin && candidate.marketplace);

    const dedupedTargets = Array.from(
      new Map(targets.map((target) => [`${target.asin}:${target.marketplace}`, target])).values()
    );

    logger.info({ candidateCount: dedupedTargets.length }, 'Starting candidate-pair resolution phase');

    const { resolved, errors } = await this._resolveTargets(dedupedTargets);

    return {
      resolved: resolved.map((p) => p.toJSON()),
      errors,
      timestamp: new Date(),
      completeness: {
        total: dedupedTargets.length,
        successful: resolved.length,
        failed: errors.length,
      },
      note: 'Candidates were resolved before display. Only deliverable products should be shown to users.',
    };
  }

  /**
   * Resolve a list of (asin, marketplace) targets.
   * @private
   */
  async _resolveTargets(targets) {
    const resolved = [];
    const errors = [];

    for (const { asin, marketplace } of targets) {
      try {
        const cached = await this._getCachedResolution(asin, marketplace);
        if (cached && cached.isFresh()) {
          logger.debug({ asin, marketplace }, 'Using cached resolution');
          resolved.push(cached);
          continue;
        }

        const resolvedProduct = await this._resolveProduct(asin, marketplace);
        resolved.push(resolvedProduct);
        await this._cacheResolution(resolvedProduct);
      } catch (error) {
        logger.warn({ asin, marketplace, error: error.message }, 'Failed to resolve product');
        errors.push({
          asin,
          marketplace,
          error: error.message,
        });
      }
    }

    logger.info(
      { resolvedCount: resolved.length, errorCount: errors.length },
      'Resolution phase complete'
    );

    return { resolved, errors };
  }

  /**
   * Normalize marketplace aliases to resolver-supported codes.
   * @private
   */
  _normalizeMarketplace(marketplace) {
    const normalized = String(marketplace || '').trim().toLowerCase();
    const mapping = {
    };

    const mapped = mapping[normalized] || normalized;
    return ['de', 'it', 'fr', 'es'].includes(mapped) ? mapped : null;
  }

  _normalizeDiscoveryMarketplace(marketplace) {
    const normalized = String(marketplace || '').trim().toLowerCase();
    const mapping = {
    };
    const mapped = mapping[normalized] || normalized;
    return ['de', 'it', 'fr', 'es'].includes(mapped) ? mapped : null;
  }

  _getDiscoveryDomain(marketplace) {
    const mapping = {
      de: 'de',
      it: 'it',
      fr: 'fr',
      es: 'es',
    };

    return mapping[marketplace] || 'de';
  }

  _extractSpecHints(title) {
    const hints = [];
    const screenMatch = title.match(/\b(\d+(?:\.\d+)?)\s*(?:inch|inches|in|")\b/i);
    const generationMatch = title.match(/\b(\d+)(?:st|nd|rd|th)\s+gen(?:eration)?\b/i);

    if (screenMatch?.[1]) {
      hints.push(`${screenMatch[1]}" display`);
    }

    if (generationMatch?.[1]) {
      hints.push(`Gen ${generationMatch[1]}`);
    }

    return hints.length > 0 ? hints.join(', ') : null;
  }

  _isDiscoveryExcluded(title, textBlob) {
    const haystack = `${title} ${textBlob}`;
    const blocked = [
      /\bbundle\b/i,
      /\brefurbished\b/i,
      /\brenewed\b/i,
      /\brenew\b/i,
      /\bused\b/i,
      /\baccessor(?:y|ies)\b/i,
      /\baccesorio(?:s)?\b/i,
      /\baccessoire(?:s)?\b/i,
      /\bzubeh[öo]r\b/i,
      /\bcable\b/i,
      /\bcharger\b/i,
      /\bcargador(?:es)?\b/i,
      /\bchargeur(?:s)?\b/i,
      /\bladeger[aä]t(?:e)?\b/i,
      /\bcase\b/i,
      /\bfunda(?:s)?\b/i,
      /\bcustodia(?:e)?\b/i,
      /\bcoque(?:s)?\b/i,
      /\bh[üu]lle(?:n)?\b/i,
      /\b[ée]tui(?:s)?\b/i,
      /\bscreen protector\b/i,
      /\bprotector(?:es)? de pantalla\b/i,
      /\bprotector(?:i)? schermo\b/i,
      /\bprot[eé]ge[- ](?:ecran|cran)\b/i,
      /\bschutzfolie\b/i,
      /\bpack\b/i,
      /\bkit\b/i,
      /\bsponsored\b/i,
      /\bgesponsert\b/i,
      /\bsponsorisé\b/i,
      /\bsponsorizzato\b/i,
    ];

    return blocked.some((pattern) => pattern.test(haystack));
  }

  async _discoverMarketplaceCandidates(query, marketplace) {
    const domain = this._getDiscoveryDomain(marketplace);
    const searchUrl = `https://www.amazon.${domain}/s?k=${encodeURIComponent(query)}`;

    try {
      const { client } = await getMaltaClient(marketplace);
      const response = await client.get(searchUrl, {
        timeout: this.config.discoveryTimeout,
      });

      const $ = load(response.data);
      const candidates = [];
      const seen = new Set();

      $('[data-component-type="s-search-result"][data-asin]').each((_, element) => {
        const row = $(element);
        const asin = String(row.attr('data-asin') || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{10}$/.test(asin)) return;

        const titleCandidates = [
          row.find('h2 a span').first().text(),
          row.find('h2 span').first().text(),
          row.find('h2').first().text(),
        ];
        const title = titleCandidates
          .map((value) => String(value || '').replace(/\s+/g, ' ').trim())
          .find((value) => value.length > 0) || '';
        if (!title) return;

        const image = row.find('img.s-image').first().attr('src') || null;
        const textBlob = row.text().replace(/\s+/g, ' ').trim();
        if (this._isDiscoveryExcluded(title, textBlob)) return;

        const key = `${asin}:${marketplace}`;
        if (seen.has(key)) return;
        seen.add(key);

        candidates.push(
          new DiscoveryCandidate(
            asin,
            title,
            image,
            this._extractSpecHints(title),
            [marketplace],
            marketplace
          )
        );

        if (candidates.length >= 20) return false;
      });

      return candidates;
    } catch (error) {
      logger.warn({ query, marketplace, error: error.message }, 'Discovery marketplace fetch failed');
      return [];
    }
  }

  /**
   * Resolve a single product on a specific marketplace
   * @private
   */
  async _resolveProduct(asin, marketplace) {
    const product = new ResolvedProduct(asin, marketplace);

    try {
      // Fetch the actual product page
      const productData = await this.resolver.fetchProduct(asin, marketplace);

      // Extract pricing and availability
      const price = this._extractPrice(productData);
      const availability = this._extractAvailability(productData);

      // CHECK MALTA DELIVERABILITY - THE MOST CRITICAL STEP
      const maltaCheck = await this.maltaChecker.check(
        asin,
        marketplace,
        productData
      );

      if (!maltaCheck.canDeliver) {
        logger.info(
          { asin, marketplace, reason: maltaCheck.reason },
          'Product not deliverable to Malta'
        );
        product.markVerified(
          productData.title,
          price,
          availability,
          false, // NOT deliverable
          null
        );
        return product;
      }

      // Product is deliverable! Extract shipping info
      const shippingInfo = this._extractShippingInfo(
        productData,
        maltaCheck
      );

      // Mark as successfully verified
      product.markVerified(
        productData.title,
        price,
        availability,
        true, // Deliverable to Malta
        shippingInfo
      );

      return product;
    } catch (error) {
      logger.error({ asin, marketplace, error: error.message }, 'Resolution failed');
      product.markFailed(error.message);
      return product;
    }
  }

  /**
   * Extract price from product data
   * @private
   */
  _extractPrice(productData) {
    if (!productData.price) return null;

    return {
      amount: productData.price.amount,
      currency: productData.price.currency,
      raw: productData.price.raw,
      extractedAt: new Date(),
    };
  }

  /**
   * Extract availability status
   * @private
   */
  _extractAvailability(productData) {
    // Conservative extraction - only explicit statuses
    if (productData.outOfStock) return 'Out of Stock';
    if (productData.primeOnly) return 'Prime Only';
    if (productData.limitedStock) return 'Limited Stock';
    if (productData.inStock) return 'In Stock';

    // If unsure, mark as unknown
    return 'Unknown';
  }

  /**
   * Extract shipping information
   * @private
   */
  _extractShippingInfo(productData, maltaCheck) {
    return {
      estimatedDays: maltaCheck.estimatedDays || 'Unknown',
      includedInPrime: maltaCheck.includedInPrime || false,
      cost: maltaCheck.shippingCost || null,
      vendorHasMaltaDelivery: maltaCheck.vendorHasExpress || false,
      verifiedAt: new Date(),
    };
  }

  /**
   * Get cached resolution if available
   * @private
   */
  async _getCachedResolution(asin, marketplace) {
    try {
      const cacheKey = `${asin}_${marketplace}`;
      const cached = await this.db
        .collection('resolution_cache')
        .findOne({ _id: cacheKey });

      if (!cached) return null;

      const product = new ResolvedProduct(asin, marketplace);
      Object.assign(product.resolved, cached.resolved);
      product.discovered = cached.discovered;
      product.expiresAt = new Date(cached.expiresAt);

      return product;
    } catch (error) {
      logger.error({ asin, marketplace, error: error.message }, 'Cache retrieval failed');
      return null;
    }
  }

  /**
   * Cache a resolved product
   * @private
   */
  async _cacheResolution(product) {
    try {
      const cacheKey = `${product.asin}_${product.marketplace}`;
      await this.db.collection('resolution_cache').updateOne(
        { _id: cacheKey },
        {
          $set: {
            asin: product.asin,
            marketplace: product.marketplace,
            resolved: product.resolved,
            discovered: product.discovered,
            expiresAt: product.expiresAt,
            cachedAt: new Date(),
          },
        },
        { upsert: true }
      );
    } catch (error) {
      logger.warn({ error: error.message }, 'Failed to cache resolution');
      // Don't throw - caching failure shouldn't break resolution
    }
  }

  /**
   * Mock discovery candidates for testing.
   * In production this always returns [] — fake ASINs must never reach real results.
   * @private
   */
  _getMockDiscoveryCandidates(query) {
    if (process.env.NODE_ENV === 'production') return [];

    const mocks = {
      iphone: [
        new DiscoveryCandidate(
          'B0DHF4Z89H',
          'Apple iPhone 15 Pro Max',
          'https://m.media-amazon.com/images/I/71YLYV39H9L._AC_UL320_.jpg',
          '6.7" display, 48MP camera',
          ['de', 'it', 'fr', 'es']
        ),
        new DiscoveryCandidate(
          'B0CHXFT2Z8',
          'Apple iPhone 15 Pro',
          'https://m.media-amazon.com/images/I/71D3X-XjucL._AC_UL320_.jpg',
          '6.1" display, 48MP camera',
          ['de', 'it', 'fr', 'es']
        ),
        new DiscoveryCandidate(
          'B0CHHRD529',
          'Apple iPhone 15',
          'https://m.media-amazon.com/images/I/71aKt8F5DkL._AC_UL320_.jpg',
          '6.1" display, A17 Pro',
          ['de', 'it', 'fr', 'es']
        ),
      ],
      macbook: [
        new DiscoveryCandidate(
          'B0D5L3NQJX',
          'Apple MacBook Pro 16" M3 Max',
          'https://m.media-amazon.com/images/I/71jG+e7roXL._AC_UL320_.jpg',
          '16" display, M3 Max, 36GB RAM',
          ['de', 'it', 'fr', 'es']
        ),
        new DiscoveryCandidate(
          'B0CM5LYRM9',
          'Apple MacBook Air 14" M2',
          'https://m.media-amazon.com/images/I/71vLKbVKz2L._AC_UL320_.jpg',
          '14" display, M2, 8GB RAM',
          ['de', 'it', 'fr', 'es']
        ),
      ],
      airpods: [
        new DiscoveryCandidate(
          'B0CHXFT111',
          'Apple AirPods Pro (2nd generation)',
          'https://m.media-amazon.com/images/I/71u8U5J8ChL._AC_UL320_.jpg',
          'Active Noise Cancellation, USB-C',
          ['de', 'it', 'fr', 'es']
        ),
        new DiscoveryCandidate(
          'B0CHXFT222',
          'Apple AirPods Max',
          'https://m.media-amazon.com/images/I/71w8U5J8ChL._AC_UL320_.jpg',
          'Over-ear, Spatial Audio, 20h battery',
          ['de', 'it', 'fr', 'es']
        ),
      ],
    };

    const lower = query.toLowerCase();
    return (
      mocks[lower] || [
        new DiscoveryCandidate(
          'B00000000X',
          `${query} - Generic Product`,
          '',
          'No specific specs found',
          ['de', 'it', 'fr', 'es']
        ),
      ]
    );
  }
}

export default TruthFirstEngine;
