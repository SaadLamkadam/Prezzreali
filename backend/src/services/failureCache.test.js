import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldSkipFailedOutcome,
  recordFailedOutcome,
  clearFailureCache,
  getFailureCacheSize,
} from './failureCache.js';

describe('failureCache', () => {
  beforeEach(() => {
    clearFailureCache();
  });

  afterEach(() => {
    clearFailureCache();
  });

  it('returns false for uncached (asin, marketplace) pair', () => {
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), false);
  });

  it('caches not_sold_here outcome and skips on subsequent checks', () => {
    recordFailedOutcome('B0ABC123', 'DE', 'not_sold_here');
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), true);
  });

  it('caches captcha_confirmed outcome', () => {
    recordFailedOutcome('B0XYZ789', 'IT', 'captcha_confirmed');
    assert.equal(shouldSkipFailedOutcome('B0XYZ789', 'IT'), true);
  });

  it('caches rate_limited_active outcome', () => {
    recordFailedOutcome('B0DEF456', 'FR', 'rate_limited_active');
    assert.equal(shouldSkipFailedOutcome('B0DEF456', 'FR'), true);
  });

  it('keeps different marketplaces separate', () => {
    recordFailedOutcome('B0ABC123', 'DE', 'not_sold_here');
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), true);
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'IT'), false);
  });

  it('case-insensitive for ASIN', () => {
    recordFailedOutcome('b0abc123', 'DE', 'not_sold_here');
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), true);
    assert.equal(shouldSkipFailedOutcome('b0abc123', 'DE'), true);
  });

  it('expires cached outcomes after 5 minutes', () => {
    recordFailedOutcome('B0ABC123', 'DE', 'not_sold_here');
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), true);
    assert.equal(getFailureCacheSize(), 1);

    // Simulate time passing (5+ minutes)
    const originalNow = Date.now;
    Date.now = () => originalNow() + 6 * 60 * 1000;

    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), false);
    assert.equal(getFailureCacheSize(), 0);

    Date.now = originalNow;
  });

  it('ignores non-terminal outcomes (transient errors)', () => {
    recordFailedOutcome('B0ABC123', 'DE', 'network_timeout');
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), false);
  });

  it('clearFailureCache removes all entries', () => {
    recordFailedOutcome('B0ABC123', 'DE', 'not_sold_here');
    recordFailedOutcome('B0XYZ789', 'IT', 'captcha_confirmed');
    assert.equal(getFailureCacheSize(), 2);

    clearFailureCache();
    assert.equal(getFailureCacheSize(), 0);
    assert.equal(shouldSkipFailedOutcome('B0ABC123', 'DE'), false);
    assert.equal(shouldSkipFailedOutcome('B0XYZ789', 'IT'), false);
  });
});
