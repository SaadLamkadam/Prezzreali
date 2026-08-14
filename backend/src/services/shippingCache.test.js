/**
 * Tests for the shipping verification cache.
 *
 * The cache now keys by (asin, marketplace) with a TTL, rather than by
 * buybox fingerprint. This allows cache hits to survive price changes
 * and enables cheap reads before the expensive PDP scrape.
 *
 * The buyboxFingerprint function is deprecated (kept for backwards compat
 * only) and now always returns null.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buyboxFingerprint } from './shippingCache.js';

describe('buyboxFingerprint', () => {
  it('always returns null (deprecated — cache no longer uses fingerprints)', () => {
    // The cache now keys by (asin, marketplace) instead of buybox fingerprint.
    // This allows cheaper cache reads before the expensive PDP scrape.
    // The buyboxFingerprint function is kept for backwards compatibility only.
    assert.equal(buyboxFingerprint({ basePrice: 38.81, currency: '€' }), null);
    assert.equal(buyboxFingerprint({ basePrice: null, currency: '€' }), null);
    assert.equal(buyboxFingerprint({ basePrice: 10.0, currency: '£' }), null);
  });
});
