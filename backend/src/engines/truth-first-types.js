/**
 * TRUTH-FIRST PIPELINE — VALUE OBJECTS
 *
 * Pure data types for the discover → resolve → validate flow. The engine
 * lives in truth-first-engine.js; these classes are extracted so that file
 * stays focused on orchestration logic.
 *
 *   DiscoveryCandidate — fuzzy match found via search; not yet verified.
 *   ResolvedProduct    — verified after a real product-page fetch.
 */

/**
 * Product discovery result.
 * These are candidates that MIGHT be relevant. No guarantees about
 * availability or deliverability yet.
 */
export class DiscoveryCandidate {
  constructor(asin, title, image, specHints, sourceMarketplaces, marketplace = null) {
    this.asin = asin;
    this.title = title;
    this.image = image;
    this.specHints = specHints; // From search results - NOT authoritative
    this.sourceMarketplaces = sourceMarketplaces; // Where we found it
    this.marketplace = marketplace; // Exact marketplace where this candidate was found
    this.discoveredAt = new Date();
  }

  toJSON() {
    return {
      asin: this.asin,
      title: this.title,
      image: this.image,
      specHints: this.specHints,
      sourceMarketplaces: this.sourceMarketplaces,
      marketplace: this.marketplace,
      discoveredAt: this.discoveredAt.toISOString(),
      status: 'candidate', // Clearly marked as unverified
      note: 'This is a discovery candidate. Prices and availability are unverified.',
    };
  }
}

/**
 * Product resolution result.
 * These are verified products with actual pricing and availability.
 * Only created AFTER fetching the actual product page.
 */
export class ResolvedProduct {
  constructor(asin, marketplace) {
    this.asin = asin;
    this.marketplace = marketplace;

    // Discovery metadata
    this.discovered = {
      timestamp: null,
      query: null,
    };

    // Resolution metadata
    this.resolved = {
      timestamp: null,
      title: null,
      price: null, // { amount: 999.99, currency: "€" }
      availability: null, // e.g., "In Stock", "Out of Stock", "Prime Only"
      deliverableToMalta: false, // THE critical check
      shippingInfo: null, // { estimatedDays, includedInPrime, cost }
      verificationStatus: 'pending', // pending | verified | stale | failed
      resolutionError: null,
    };

    // Expiry tracking
    this.expiresAt = null;
  }

  /** Mark this product as successfully resolved. */
  markVerified(title, price, availability, deliverable, shippingInfo) {
    this.resolved.timestamp = new Date();
    this.resolved.title = title;
    this.resolved.price = price;
    this.resolved.availability = availability;
    this.resolved.deliverableToMalta = deliverable;
    this.resolved.shippingInfo = shippingInfo;
    this.resolved.verificationStatus = 'verified';
    this.resolved.resolutionError = null;

    // Set expiry: 24 hours for verified products
    this.expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  }

  /** Mark this product as failed to resolve. */
  markFailed(error) {
    this.resolved.timestamp = new Date();
    this.resolved.verificationStatus = 'failed';
    this.resolved.resolutionError = error;
    this.resolved.deliverableToMalta = false;

    // Set shorter expiry for failures: 1 hour
    this.expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  }

  /** Mark as stale without re-resolving. */
  markStale() {
    this.resolved.verificationStatus = 'stale';
    this.expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
  }

  /** Check if this product's data is still fresh. */
  isFresh() {
    if (!this.expiresAt) return false;
    return new Date() < this.expiresAt;
  }

  /** Get time until expiry in milliseconds. */
  getTimeUntilExpiry() {
    if (!this.expiresAt) return 0;
    return Math.max(0, this.expiresAt.getTime() - Date.now());
  }

  toJSON() {
    return {
      asin: this.asin,
      marketplace: this.marketplace,
      discovered: this.discovered,
      resolved: this.resolved,
      isFresh: this.isFresh(),
      timeUntilExpiry: this.getTimeUntilExpiry(),
      lastVerified: this.resolved.timestamp
        ? this.resolved.timestamp.toISOString()
        : null,
      expiresAt: this.expiresAt ? this.expiresAt.toISOString() : null,
    };
  }
}
