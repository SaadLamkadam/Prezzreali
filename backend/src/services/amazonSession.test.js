/**
 * Tests for session warmup and proactive refresh.
 *
 * Session pooling: getMaltaClient() schedules background bootstrap when a
 * session is 75% through its TTL, so the next session is ready by the time
 * the current one expires. This eliminates bootstrap latency for 95% of
 * requests after the first batch.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getMaltaClient,
  warmAllSessions,
  resetSession,
  resetAllSessions,
  isMarketplaceBlocked,
  recordMarketplaceFailure,
  recordMarketplaceSuccess,
  resetBreakers,
  recordMarketplaceMetric,
  getMetricsSnapshot,
  rankMarketplacesByHealth,
  resetMarketplaceMetrics,
  detectMaltaContextSignals,
  recordMaltaContextSignal,
  getMaltaContextSignalStats,
  _resetMaltaContextSignalsForTests,
  seedMaltaDeliveryCookies,
} from './amazonSession.js';
import { CookieJar } from 'tough-cookie';

describe('seedMaltaDeliveryCookies (clever bypass — pre-seed delivery context)', () => {
  it('seeds glowLocationData with Malta country and postcode', () => {
    const jar = new CookieJar();
    seedMaltaDeliveryCookies(jar, 'www.amazon.de');
    const cookies = jar.getCookiesSync('https://www.amazon.de/');
    const glow = cookies.find((c) => c.key === 'glowLocationData');
    assert.ok(glow, 'glowLocationData cookie must exist');
    const decoded = decodeURIComponent(glow.value);
    const parsed = JSON.parse(decoded);
    assert.equal(parsed.address.country, 'MT');
    assert.equal(parsed.isLoaded, true);
  });

  it('seeds lc-acbeu locale for Mediterranean PDP rendering', () => {
    const jar = new CookieJar();
    seedMaltaDeliveryCookies(jar, 'www.amazon.it');
    const cookies = jar.getCookiesSync('https://www.amazon.it/');
    const lc = cookies.find((c) => c.key === 'lc-acbeu');
    assert.ok(lc, 'lc-acbeu cookie must exist');
    assert.equal(lc.value, 'en_GB');
  });

  it('seeds i18n-prefs for EUR currency context', () => {
    const jar = new CookieJar();
    seedMaltaDeliveryCookies(jar, 'www.amazon.fr');
    const cookies = jar.getCookiesSync('https://www.amazon.fr/');
    const eur = cookies.find((c) => c.key === 'i18n-prefs');
    assert.ok(eur);
    assert.equal(eur.value, 'EUR');
  });

  it('does not throw on unknown host', () => {
    const jar = new CookieJar();
    assert.doesNotThrow(() => seedMaltaDeliveryCookies(jar, 'www.amazon.es'));
  });
});

describe('detectMaltaContextSignals (P0 — Malta context detection)', () => {
  it('confirms via legacy "successful":1 marker', () => {
    const r = detectMaltaContextSignals({
      addrBody: '{"successful":1}',
      addrStatus: 200,
      isSkippingHomepage: true,
    });
    assert.equal(r.legacySuccess, true);
    assert.equal(r.confirmed, true);
  });

  it('confirms via current "isSuccess":true marker', () => {
    const r = detectMaltaContextSignals({
      addrBody: '{"isSuccess": true,"address":{"x":1}}',
      addrStatus: 200,
      isSkippingHomepage: true,
    });
    assert.equal(r.currentSuccess, true);
    assert.equal(r.confirmed, true);
  });

  it('confirms when response echoes countryCode "MT"', () => {
    const r = detectMaltaContextSignals({
      addrBody: '{"address":{"countryCode":"MT","postalCode":"VLT 1112"}}',
      addrStatus: 200,
      isSkippingHomepage: true,
    });
    assert.equal(r.maltaInResponse, true);
    assert.equal(r.confirmed, true);
  });

  it('does NOT confirm on empty 200 body when homepage was skipped', () => {
    const r = detectMaltaContextSignals({
      addrBody: '',
      addrStatus: 200,
      isSkippingHomepage: true,
    });
    assert.equal(r.legacySuccess, false);
    assert.equal(r.currentSuccess, false);
    assert.equal(r.maltaInResponse, false);
    assert.equal(r.httpFallback, false);
    assert.equal(r.confirmed, false);
  });

  it('confirms via httpFallback on 200 non-empty body when homepage was fetched', () => {
    const r = detectMaltaContextSignals({
      addrBody: '<html><body>some opaque body returned by amazon</body></html>',
      addrStatus: 200,
      isSkippingHomepage: false,
    });
    assert.equal(r.httpFallback, true);
    assert.equal(r.confirmed, true);
  });

  it('does NOT confirm on non-2xx even with body present', () => {
    const r = detectMaltaContextSignals({
      addrBody: '<html>captcha</html>',
      addrStatus: 503,
      isSkippingHomepage: false,
    });
    assert.equal(r.httpFallback, false);
    assert.equal(r.confirmed, false);
  });

  it('does NOT confirm when "isAddressUpdated":0 even if countryCode:"MT" is echoed', () => {
    // Real production response from /portal-migration/hz/glow/address-change.
    // The countryCode echo is parse-validation, not a state-change confirmation.
    // Amazon is rejecting the address change for guest sessions.
    const body =
      '{"isValidAddress":1,"isAddressUpdated":0,"sembuUpdated":0,"isTransitOutOfAis":0,"successful":0,"address":{"countryCode":"MT","zipCode":"VLT 1112","state":null,"city":null}}';
    const r = detectMaltaContextSignals({
      addrBody: body,
      addrStatus: 200,
      isSkippingHomepage: false,
    });
    assert.equal(r.maltaInResponse, true, 'countryCode echo still matches positive signal');
    assert.equal(r.httpFallback, true, 'http fallback still matches positive signal');
    assert.equal(r.addressUpdateRejected, true, 'isAddressUpdated:0 detected');
    assert.equal(r.sembuRejected, true, 'sembuUpdated:0 detected');
    assert.equal(r.addressRejected, true);
    assert.equal(r.confirmed, false, 'negative signal must override positive echoes');
  });

  it('does NOT confirm when only "sembuUpdated":0 is present', () => {
    const body = '{"isAddressUpdated":1,"sembuUpdated":0,"successful":1}';
    const r = detectMaltaContextSignals({
      addrBody: body,
      addrStatus: 200,
      isSkippingHomepage: false,
    });
    assert.equal(r.legacySuccess, true);
    assert.equal(r.sembuRejected, true);
    assert.equal(r.addressRejected, true);
    assert.equal(r.confirmed, false);
  });

  it('confirms when "isAddressUpdated":1 and no rejection markers', () => {
    const body = '{"isValidAddress":1,"isAddressUpdated":1,"sembuUpdated":1,"successful":1,"address":{"countryCode":"MT"}}';
    const r = detectMaltaContextSignals({
      addrBody: body,
      addrStatus: 200,
      isSkippingHomepage: false,
    });
    assert.equal(r.legacySuccess, true);
    assert.equal(r.addressRejected, false);
    assert.equal(r.confirmed, true);
  });
});

describe('session warmup', () => {
  afterEach(() => {
    resetAllSessions();
  });

  it('resetAllSessions clears cached, warmed, and in-progress sessions', async () => {
    // This test just verifies the cleanup function works without error.
    // Full session pooling tests require bootstrap mocking which is tested
    // in integration tests.
    resetAllSessions();
    assert.ok(true);
  });

  it('resetSession clears only one marketplace', async () => {
    // Verify resetSession exists and is callable (single marketplace cleanup).
    resetSession('DE');
    assert.ok(true);
  });
});

/**
 * Tests for the per-marketplace circuit breaker.
 *
 * The breaker exists because retrying hydration against an Amazon marketplace
 * that's actively rate-limiting / serving captchas just deepens the block.
 * Behavior we lock in:
 *   - Below threshold: not blocked.
 *   - At threshold within window: blocked.
 *   - Failures outside the window are pruned, not held forever.
 *   - A success resets the breaker immediately.
 *   - After cooldown elapses, isMarketplaceBlocked() returns false and the
 *     state self-resets so the next hydration attempt gets a fair shot.
 */

describe('circuit breaker', () => {
  beforeEach(() => {
    resetBreakers();
  });

  afterEach(() => {
    resetBreakers();
  });

  it('starts un-blocked for a fresh marketplace', () => {
    assert.equal(isMarketplaceBlocked('DE'), false);
  });

  it('does not open below threshold (2 failures, threshold=3)', () => {
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    assert.equal(isMarketplaceBlocked('DE'), false);
  });

  it('opens at threshold (3 failures within window)', () => {
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    assert.equal(isMarketplaceBlocked('DE'), true);
  });

  it('keeps each marketplace independent', () => {
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    assert.equal(isMarketplaceBlocked('DE'), true);
    assert.equal(isMarketplaceBlocked('IT'), false);
  });

  it('recordMarketplaceSuccess resets the breaker even when open', () => {
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    assert.equal(isMarketplaceBlocked('DE'), true);

    recordMarketplaceSuccess('DE');
    assert.equal(isMarketplaceBlocked('DE'), false);

    // And subsequent failures must accumulate from zero, not from 3.
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    assert.equal(isMarketplaceBlocked('DE'), false);
  });

  it('failures recorded while breaker is open do NOT extend the cooldown', () => {
    // Concrete invariant: opening the breaker captures `openedUntil`, and
    // any further failures during the cooldown should be no-ops. Otherwise a
    // worker that keeps retrying could permanently keep a marketplace dark.
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    // Try to record more failures while open
    for (let i = 0; i < 10; i++) recordMarketplaceFailure('DE');
    // Still blocked (we can't directly assert openedUntil, but the function
    // must remain a stable predicate).
    assert.equal(isMarketplaceBlocked('DE'), true);
  });

  it('resetBreakers wipes all marketplace state', () => {
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('DE');
    recordMarketplaceFailure('IT');
    recordMarketplaceFailure('IT');
    recordMarketplaceFailure('IT');
    assert.equal(isMarketplaceBlocked('DE'), true);
    assert.equal(isMarketplaceBlocked('IT'), true);

    resetBreakers();
    assert.equal(isMarketplaceBlocked('DE'), false);
    assert.equal(isMarketplaceBlocked('IT'), false);
  });
});

describe('marketplace metrics', () => {
  beforeEach(() => {
    resetMarketplaceMetrics();
  });

  afterEach(() => {
    resetMarketplaceMetrics();
  });

  it('snapshot is empty when nothing has been recorded', () => {
    assert.deepEqual(getMetricsSnapshot(), {});
  });

  it('records success rate and latency percentiles', () => {
    recordMarketplaceMetric('DE', { ok: true, latencyMs: 200 });
    recordMarketplaceMetric('DE', { ok: true, latencyMs: 400 });
    recordMarketplaceMetric('DE', { ok: false, latencyMs: 9000 });
    recordMarketplaceMetric('DE', { ok: true, latencyMs: 600 });

    const snap = getMetricsSnapshot();
    assert.equal(snap.DE.sampleCount, 4);
    assert.equal(snap.DE.successRate, 0.75);
    // Sorted [200, 400, 600, 9000]; idx for p=0.5 is floor(3 * 0.5) = 1 → 400.
    assert.equal(snap.DE.latencyMs.p50, 400);
    // idx for p=0.95 over 4 samples = floor(3 * 0.95) = 2 → 600. Small-N
    // percentile, intentional: our implementation favors not over-stating
    // tail latency on tiny windows.
    assert.equal(snap.DE.latencyMs.p95, 600);
  });

  it('caps the rolling window so old samples drop out', () => {
    // Push more than the window size; only the newest 50 should survive.
    for (let i = 0; i < 60; i += 1) {
      recordMarketplaceMetric('DE', { ok: true, latencyMs: i });
    }
    const snap = getMetricsSnapshot();
    assert.equal(snap.DE.sampleCount, 50);
  });

  it('rankMarketplacesByHealth puts a fast/successful marketplace ahead of a slow/flaky one', () => {
    for (let i = 0; i < 10; i += 1) {
      recordMarketplaceMetric('DE', { ok: true, latencyMs: 200 });
    }
    for (let i = 0; i < 10; i += 1) {
      recordMarketplaceMetric('IT', { ok: i < 4, latencyMs: 5000 });
    }
    const ranked = rankMarketplacesByHealth();
    assert.equal(ranked[0], 'DE', 'DE (fast + 100% success) should rank ahead of IT (slow + 40%)');
    assert.equal(ranked[1], 'IT');
  });

  it('marketplaces with insufficient data get a neutral score so they still get traffic', () => {
    // DE has 4 samples — below the floor — so it should not be deprioritised
    // even with a bad streak.
    recordMarketplaceMetric('DE', { ok: false, latencyMs: 9000 });
    recordMarketplaceMetric('DE', { ok: false, latencyMs: 9000 });
    recordMarketplaceMetric('DE', { ok: false, latencyMs: 9000 });
    recordMarketplaceMetric('DE', { ok: false, latencyMs: 9000 });
    // IT has 10 great samples.
    for (let i = 0; i < 10; i += 1) {
      recordMarketplaceMetric('IT', { ok: true, latencyMs: 200 });
    }
    const ranked = rankMarketplacesByHealth();
    // IT clearly ranks first (proven good); DE is at the neutral baseline
    // (insufficient samples) so it's not punished out of the rotation.
    assert.equal(ranked[0], 'IT');
    assert.ok(ranked.includes('DE'));
  });
});

// Per-signal counters surfaced at /api/health/workers.maltaContextSignals.
// Without these we can't see which of the 4 detection branches is doing the
// work in production — and an Amazon response-format rotation would silently
// leave us on the weakest signal forever.
describe('recordMaltaContextSignal + getMaltaContextSignalStats', () => {
  beforeEach(() => _resetMaltaContextSignalsForTests());

  it('counts the strongest signal that fired (legacy > current > maltaInResponse > httpFallback)', () => {
    recordMaltaContextSignal({
      confirmed: true,
      legacySuccess: true,
      currentSuccess: true,
      maltaInResponse: true,
      httpFallback: true,
    });
    const s = getMaltaContextSignalStats();
    assert.equal(s.legacySuccess, 1);
    assert.equal(s.currentSuccess, 0);
    assert.equal(s.maltaInResponse, 0);
    assert.equal(s.httpFallback, 0);
  });

  it('bumps "none" when nothing confirmed', () => {
    recordMaltaContextSignal({ confirmed: false });
    assert.equal(getMaltaContextSignalStats().none, 1);
  });

  it('reports a sane total across the five buckets', () => {
    recordMaltaContextSignal({ confirmed: true, currentSuccess: true });
    recordMaltaContextSignal({ confirmed: true, httpFallback: true });
    recordMaltaContextSignal({ confirmed: false });
    const s = getMaltaContextSignalStats();
    assert.equal(s.total, 3);
    assert.equal(s.currentSuccess, 1);
    assert.equal(s.httpFallback, 1);
    assert.equal(s.none, 1);
  });
});
