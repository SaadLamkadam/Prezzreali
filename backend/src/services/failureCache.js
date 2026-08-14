/**
 * Failure cache — tracks terminal error outcomes (404, captcha, rate-limit)
 * to avoid re-scraping the same bad patterns repeatedly.
 *
 * Outcomes are cached for a short window (5 minutes) so we:
 * - Skip 404 checks that will still 404
 * - Don't hammer marketplace that's actively rate-limiting
 * - Don't retry confirmed captcha patterns immediately
 *
 * Does NOT cache transient errors like network timeouts or delivery-fragment
 * misses — those retries are necessary and handled by the refresh queue.
 */

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

const TERMINAL_OUTCOMES = new Set([
  'not_sold_here',       // 404 — product doesn't exist on this marketplace
  'captcha_confirmed',   // Confirmed captcha/bot challenge after click-through
  'rate_limited_active', // 503/429 with active circuit breaker
]);

const failureCache = new Map(); // key: "ASIN:MARKETPLACE", value: { outcome, expiresAt }

export function shouldSkipFailedOutcome(asin, marketplace) {
  const key = `${asin.toUpperCase()}:${marketplace}`;
  const cached = failureCache.get(key);
  if (!cached) return false;
  if (Date.now() > cached.expiresAt) {
    failureCache.delete(key);
    return false;
  }
  return true;
}

export function recordFailedOutcome(asin, marketplace, outcome) {
  // Only cache confirmed terminal outcomes
  if (!TERMINAL_OUTCOMES.has(outcome)) return;
  const key = `${asin.toUpperCase()}:${marketplace}`;
  failureCache.set(key, {
    outcome,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export function clearFailureCache() {
  failureCache.clear();
}

export function getFailureCacheSize() {
  return failureCache.size;
}
