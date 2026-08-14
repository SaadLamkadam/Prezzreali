/**
 * Per-marketplace Amazon guest session with Malta delivery context.
 *
 * Flow:
 *   1. Hit the marketplace homepage to obtain baseline cookies + CSRF token.
 *   2. POST /portal-migration/hz/glow/address-change with countryCode=MT.
 *   3. Reuse the cookie jar for all subsequent product page requests.
 *
 * Sessions are cached for SESSION_TTL_MS so we don't re-bootstrap on every
 * hydration job. If a session goes stale (Amazon flips us to a captcha
 * interstitial or the cookies are invalidated), the caller can reset it.
 *
 * TLS fingerprint note:
 *   We use `got-scraping` instead of `axios` because Node's built-in https
 *   module presents a different TLS cipher suite ordering than Chrome.
 *   Amazon's infrastructure reads the TLS ClientHello before the HTTP layer
 *   and can fingerprint Node independently of headers. got-scraping ships
 *   Chrome's exact cipher ordering for the browser version you specify.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { logger } from '../utils/logger.js';
import { getGotScrapingProxyOptions } from '../config/maltaEgress.js';
import { humanSleep } from '../utils/timing.js';

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// Malta postcode for the bootstrap. Any valid MT postcode works — Amazon
// only checks the country code at the SerVE-side restriction layer.
const MALTA_POSTCODE = process.env.MALTA_POSTCODE || 'VLT 1112';

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes

const CHROME_VERSIONS = [120, 121, 122, 123, 124, 125];
const WINDOWS_VERSIONS = ['10.0', '11.0'];

/**
 * Decide whether an Amazon address-change response confirms Malta delivery
 * context. Pure function — exported for unit testing.
 *
 * Amazon's response format has drifted. We check four independent signals:
 *   1. legacySuccess  — pre-2025 `"successful":1` JSON marker
 *   2. currentSuccess — current `"isSuccess":true` JSON marker
 *   3. maltaInResponse — body echoes back `countryCode:"MT"` or `country:"Malta"`
 *   4. httpFallback   — HTTP 2xx with non-empty body, only when we DID fetch
 *                       the homepage first (without a homepage there's no
 *                       seeded session to anchor the address change to).
 *
 * The previous detection used `hasMaltaCookie` which checked baseline cookies
 * (i18n-prefs, lc-, session-token, x-main) that every Amazon session has
 * regardless of Malta context. That made it return true for every non-ES
 * marketplace and produced 100% degradedSessionRate.
 *
 * @param {{addrBody:string, addrStatus:number, isSkippingHomepage:boolean}} input
 * @returns {{confirmed:boolean, legacySuccess:boolean, currentSuccess:boolean, maltaInResponse:boolean, httpFallback:boolean}}
 */
export function detectMaltaContextSignals({ addrBody, addrStatus, isSkippingHomepage }) {
  const body = String(addrBody || '');
  const isHttpSuccess = addrStatus >= 200 && addrStatus < 300;
  const legacySuccess = /"successful"\s*:\s*1/.test(body);
  const currentSuccess = /"isSuccess"\s*:\s*true/.test(body);
  const maltaInResponse =
    /"countryCode"\s*:\s*"MT"/.test(body) ||
    /"country"\s*:\s*"Malta"/.test(body);
  const httpFallback = !isSkippingHomepage && isHttpSuccess && body.length > 20;

  // Negative signals. Amazon's current address-change response echoes the
  // input `countryCode:"MT"` even when it rejects the operation — the keys
  // that tell us whether the address ACTUALLY changed are `isAddressUpdated`
  // and `sembuUpdated`. If either is explicitly 0, Malta context was NOT
  // set; the positive signals are misleading parse-validation echoes.
  const addressUpdateRejected = /"isAddressUpdated"\s*:\s*0/.test(body);
  const sembuRejected = /"sembuUpdated"\s*:\s*0/.test(body);
  const addressRejected = addressUpdateRejected || sembuRejected;

  const positiveSignal =
    legacySuccess || currentSuccess || maltaInResponse || httpFallback;
  const confirmed = !addressRejected && positiveSignal;

  return {
    legacySuccess,
    currentSuccess,
    maltaInResponse,
    httpFallback,
    addressUpdateRejected,
    sembuRejected,
    addressRejected,
    confirmed,
  };
}

// Per-signal counters for the Malta address-change detection. Lets ops see
// in /api/health/workers which of the four signals is actually firing in
// production so the bank can be tightened over time. Module-level, in-process.
const _maltaContextSignalCounters = {
  legacySuccess: 0,
  currentSuccess: 0,
  maltaInResponse: 0,
  httpFallback: 0,
  none: 0,
};

/** Bump the strongest-signal-that-fired bucket. */
export function recordMaltaContextSignal({ confirmed, legacySuccess, currentSuccess, maltaInResponse, httpFallback }) {
  if (!confirmed) {
    _maltaContextSignalCounters.none += 1;
    return;
  }
  if (legacySuccess) _maltaContextSignalCounters.legacySuccess += 1;
  else if (currentSuccess) _maltaContextSignalCounters.currentSuccess += 1;
  else if (maltaInResponse) _maltaContextSignalCounters.maltaInResponse += 1;
  else if (httpFallback) _maltaContextSignalCounters.httpFallback += 1;
}

/** Snapshot of signal counts so far this process. */
export function getMaltaContextSignalStats() {
  const total =
    _maltaContextSignalCounters.legacySuccess +
    _maltaContextSignalCounters.currentSuccess +
    _maltaContextSignalCounters.maltaInResponse +
    _maltaContextSignalCounters.httpFallback +
    _maltaContextSignalCounters.none;
  return { ..._maltaContextSignalCounters, total };
}

export function _resetMaltaContextSignalsForTests() {
  _maltaContextSignalCounters.legacySuccess = 0;
  _maltaContextSignalCounters.currentSuccess = 0;
  _maltaContextSignalCounters.maltaInResponse = 0;
  _maltaContextSignalCounters.httpFallback = 0;
  _maltaContextSignalCounters.none = 0;
}

// Accept-Language header values per marketplace.
const MARKETPLACE_LOCALE = {
  DE: 'de-DE,de;q=0.9,en;q=0.8',
  IT: 'it-IT,it;q=0.9,en;q=0.8',
  FR: 'fr-FR,fr;q=0.9,en;q=0.8',
  ES: 'es-ES,es;q=0.9,en;q=0.8',
};

// Locale cookies Amazon sets during homepage load. Sending Accept-Language
// without the corresponding cookie makes the request look headless — no
// real browser would have the language header set without the cookie that
// the homepage sets automatically.
//
// ES omits sp-cdn="L5Z9:MT": amazon.es runs AWS WAF on its homepage and
// the Malta CDN cookie is an unusual signal that increases block probability.
// Without sp-cdn, ES PDP requests succeed via the Windows fingerprint path.
const LOCALE_COOKIES = {
  DE: 'i18n-prefs=EUR; lc-de-main=de_DE; sp-cdn="L5Z9:MT"',
  IT: 'i18n-prefs=EUR; lc-it-main=it_IT; sp-cdn="L5Z9:MT"',
  FR: 'i18n-prefs=EUR; lc-fr-main=fr_FR; sp-cdn="L5Z9:MT"',
  ES: 'i18n-prefs=EUR; lc-es-main=es_ES',
};

// Per-marketplace OS fingerprint override. amazon.es WAF is more aggressive
// against macOS+Chrome TLS fingerprint; Windows bypasses it on PDP requests.
const MARKETPLACE_OS = {
  DE: 'macos',
  IT: 'macos',
  FR: 'macos',
  ES: 'windows',
};

// Derive a stable per-session browser fingerprint that rotates across Chrome
// versions and Windows patch versions. Seed from sessionEpoch so the same
// session always gets the same fingerprint (sticky headers), but adjacent
// sessions on the same marketplace get different ones (rotation).
function pickSessionFingerprint(marketplace, sessionEpoch) {
  const seed = sessionEpoch + marketplace.charCodeAt(0);
  const chromeVersion = CHROME_VERSIONS[seed % CHROME_VERSIONS.length];
  const os = MARKETPLACE_OS[marketplace] || 'macos';
  const winVersion = WINDOWS_VERSIONS[(seed >> 1) % WINDOWS_VERSIONS.length];
  return { chromeVersion, os, winVersion };
}

// Marketplaces whose homepage is behind a JS challenge that cannot be solved
// without a browser (e.g. AWS WAF gokuProps challenge). For these, bootstrap
// skips the homepage step and goes straight to the address-change POST so the
// cookie jar at least contains whatever baseline cookies that endpoint sets.
// The trade-off: maltaContextConfirmed will be false (shipping stays inferred),
// but PDP requests still return full product pages with base prices.
const SKIP_HOMEPAGE = new Set(['ES']);

// Chrome sends these on every top-level navigation. Their absence is a
// well-documented bot signal — Amazon's WAF checks them before the HTTP
// application layer.
const SEC_FETCH_HEADERS = {
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-User': '?1',
  'Sec-Fetch-Dest': 'document',
};

const sessions = new Map(); // marketplace -> { client, createdAt, maltaContextConfirmed }
const bootstrapLocks = new Map(); // marketplace -> Promise<{ client, createdAt, maltaContextConfirmed }>
const warmSessions = new Map(); // marketplace -> { client, createdAt, maltaContextConfirmed } (next session, ready in background)
const warmupInProgress = new Map(); // marketplace -> Promise (tracks background warmups)

// ---------------------------------------------------------------------------
// Per-marketplace circuit breaker.
//
// When Amazon flips us into bot-challenge / 503 / 429 territory, every retry
// makes it worse and burns the worker on a marketplace that won't answer.
// We track recent failures per marketplace; once `BREAKER_THRESHOLD` failures
// land within `BREAKER_WINDOW_MS`, we open the breaker for `BREAKER_COOLDOWN_MS`
// and fail-fast hydration calls for that marketplace during the cooldown.
// The frontend already has a "shippingPending" state for rows whose hydration
// hasn't returned yet — opened-breaker rows simply stay pending honestly.
// ---------------------------------------------------------------------------
const BREAKER_THRESHOLD = 3;
const BREAKER_WINDOW_MS = 60 * 1000;
const BREAKER_COOLDOWN_MS = 5 * 60 * 1000;

const breakerState = new Map(); // marketplace -> { failures: number[], openedUntil: number|null }

function getBreaker(marketplace) {
  let state = breakerState.get(marketplace);
  if (!state) {
    state = { failures: [], openedUntil: null };
    breakerState.set(marketplace, state);
  }
  return state;
}

export function isMarketplaceBlocked(marketplace) {
  const state = getBreaker(marketplace);
  if (state.openedUntil && Date.now() < state.openedUntil) return true;
  if (state.openedUntil && Date.now() >= state.openedUntil) {
    // Cooldown elapsed; reset breaker so the next attempt gets a fair shot.
    state.openedUntil = null;
    state.failures = [];
  }
  return false;
}

export function recordMarketplaceFailure(marketplace) {
  const state = getBreaker(marketplace);
  if (state.openedUntil && Date.now() < state.openedUntil) return;
  const now = Date.now();
  state.failures = state.failures.filter((t) => now - t < BREAKER_WINDOW_MS);
  state.failures.push(now);
  if (state.failures.length >= BREAKER_THRESHOLD) {
    state.openedUntil = now + BREAKER_COOLDOWN_MS;
    logger.warn(
      { marketplace, failures: state.failures.length, cooldownMs: BREAKER_COOLDOWN_MS },
      'Circuit breaker opened — pausing hydration'
    );
  }
}

export function recordMarketplaceSuccess(marketplace) {
  const state = getBreaker(marketplace);
  state.failures = [];
  state.openedUntil = null;
}

export function resetBreakers() {
  breakerState.clear();
}

/**
 * Snapshot of breaker state across all known marketplaces. For health checks
 * and admin debugging. Never returns internal arrays — only counts and a
 * derived `openedUntil` ISO timestamp.
 */
export function getBreakerSnapshot() {
  const out = {};
  for (const [marketplace, state] of breakerState.entries()) {
    const open = state.openedUntil && Date.now() < state.openedUntil;
    out[marketplace] = {
      open: !!open,
      openedUntil: open ? new Date(state.openedUntil).toISOString() : null,
      recentFailures: state.failures.length,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Per-marketplace rolling latency & success metrics.
//
// Foundation for a dynamic priority model: queries should hit the fastest /
// most reliable marketplace first. We keep a fixed-size rolling window per
// marketplace (last N samples) so the stats reflect *recent* behavior, not
// a long-term average that takes hours to react when a marketplace flips.
// ---------------------------------------------------------------------------

const ROLLING_WINDOW_SIZE = 50;
const metricsState = new Map(); // marketplace -> { samples: [{ ok: boolean, latencyMs: number, ts: number }] }

function getMetrics(marketplace) {
  let m = metricsState.get(marketplace);
  if (!m) {
    m = { samples: [] };
    metricsState.set(marketplace, m);
  }
  return m;
}

/**
 * Record one hydration attempt's outcome. Pure data write; safe to call
 * from the hot path.
 *
 * @param {string} marketplace
 * @param {{ ok: boolean, latencyMs: number }} sample
 */
export function recordMarketplaceMetric(marketplace, sample) {
  if (!marketplace) return;
  const m = getMetrics(marketplace);
  m.samples.push({ ok: !!sample.ok, latencyMs: Number(sample.latencyMs) || 0, ts: Date.now() });
  if (m.samples.length > ROLLING_WINDOW_SIZE) {
    m.samples.splice(0, m.samples.length - ROLLING_WINDOW_SIZE);
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

/**
 * Snapshot of recent per-marketplace metrics. Returns a derived view safe
 * to expose via /health — never the internal sample array.
 */
export function getMetricsSnapshot() {
  const out = {};
  for (const [marketplace, { samples }] of metricsState.entries()) {
    const successes = samples.filter((s) => s.ok).length;
    const latencies = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
    out[marketplace] = {
      sampleCount: samples.length,
      successRate: samples.length > 0 ? successes / samples.length : null,
      latencyMs: {
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
      },
      lastSampleAt: samples.length > 0
        ? new Date(samples[samples.length - 1].ts).toISOString()
        : null,
    };
  }
  return out;
}

/**
 * Marketplaces ranked by an opinionated score combining recent success rate
 * and p50 latency. Higher = better. Marketplaces with no samples yet are
 * tied at a neutral baseline so they still get a fair shot at requests.
 *
 * Used by the worker / scheduler to decide which marketplace to fetch first
 * on a fresh batch.
 *
 * @returns {string[]}  marketplaces in best-first order
 */
export function rankMarketplacesByHealth() {
  const baseline = { score: 0.5 };
  const all = Array.from(metricsState.keys());
  const scored = all.map((marketplace) => {
    const { samples } = getMetrics(marketplace);
    if (samples.length < 5) return { marketplace, score: baseline.score };
    const successRate = samples.filter((s) => s.ok).length / samples.length;
    const latencies = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
    const p50 = percentile(latencies, 0.5) ?? 1;
    // Latency score: 1 at <=500ms, decaying linearly to 0 at 10s.
    const latencyScore = Math.max(0, Math.min(1, 1 - (p50 - 500) / 9500));
    // Weighted: 70% success, 30% latency.
    return { marketplace, score: 0.7 * successRate + 0.3 * latencyScore };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.marketplace);
}

export function resetMarketplaceMetrics() {
  metricsState.clear();
}

/**
 * Solve the Akamai Bot Manager JavaScript interstitial that Amazon ES serves
 * when it fingerprints the request as potentially non-browser traffic.
 *
 * The challenge page contains:
 *   var i = <seed>; var j = i + Number("<part1>" + "<part2>");
 * and requires a POST to /_sec/verify?provider=interstitial with
 *   { "bm-verify": "<token>", "pow": j }
 *
 * On success Amazon sets a `_abck` cookie and returns { reload: true } or
 * { location: "<url>" }. We re-fetch the homepage after solving so the
 * session has a full cookie jar before the address-change POST.
 *
 * @returns {string|null} the real homepage HTML on success, null if unsolvable
 */
async function solveAkamaiInterstitial(client, host, html) {
  if (!html.includes('/_sec/verify') && !html.includes('bm-verify=')) return null;

  // Extract proof-of-work seed and the two number strings to concatenate
  const powMatch = html.match(/var\s+i\s*=\s*(\d+)[\s\S]*?Number\s*\(\s*"(\d+)"\s*\+\s*"(\d+)"\s*\)/);
  if (!powMatch) {
    logger.warn({ host }, 'Akamai interstitial: could not parse proof-of-work formula');
    return null;
  }
  const i = parseInt(powMatch[1], 10);
  const pow = i + Number(powMatch[2] + powMatch[3]);

  // The bm-verify token inside the JSON.stringify (different from the URL param)
  const bmMatch = html.match(/"bm-verify"\s*:\s*"([^"]+)"/);
  if (!bmMatch) {
    logger.warn({ host }, 'Akamai interstitial: could not extract bm-verify token');
    return null;
  }

  logger.info({ host, pow }, 'Akamai interstitial detected — solving proof-of-work');

  try {
    const verifyResp = await client.post(
      `https://${host}/_sec/verify?provider=interstitial`,
      JSON.stringify({ 'bm-verify': bmMatch[1], pow }),
      {
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
      }
    );

    let redirectUrl = null;
    try {
      const data = JSON.parse(verifyResp.data);
      if (data.location) redirectUrl = data.location;
    } catch {
      // Non-JSON response — just re-fetch homepage
    }

    const cleanResp = await client.get(redirectUrl || `https://${host}/`);
    logger.info({ host, solved: !cleanResp.data.includes('/_sec/verify'), len: cleanResp.data.length }, 'Akamai interstitial solved');
    return cleanResp.data;
  } catch (err) {
    logger.warn({ host, err: err.message }, 'Akamai interstitial solve failed');
    return null;
  }
}

/**
 * Extract the anti-CSRF token from a homepage HTML response.
 * Amazon embeds it in a few places; we try the most reliable.
 */
function extractCsrfToken(html) {
  const patterns = [
    /"anti-csrftoken-a2z"\s*:\s*"([^"]+)"/,
    /name="anti-csrftoken-a2z"\s+value="([^"]+)"/,
    /CSRF_TOKEN\s*=\s*"([^"]+)"/,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return m[1];
  }
  return null;
}

/**
 * Build a got-scraping request factory bound to a shared CookieJar.
 *
 * Returns a thin { get, post } wrapper that matches the axios-instance interface
 * productHydrator.js uses, so callers need no changes:
 *   client.get(url, { validateStatus: () => true })
 *   client.post(url, body, { headers: {...}, validateStatus: () => true })
 *
 * got-scraping is invoked per-request (it has no persistent "client" object),
 * but the shared CookieJar preserves session state between calls.
 */
function makeGotClient(jar, marketplace, fingerprint = null) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  // Derive the BCP-47 primary locale tag (e.g. 'fr-FR') from the Accept-Language
  // string for got-scraping's headerGeneratorOptions.
  const locale = (MARKETPLACE_LOCALE[marketplace] || 'en-GB').split(',')[0];
  const localeCookie = LOCALE_COOKIES[marketplace] || '';
  const proxyOptions = getGotScrapingProxyOptions();

  const chromeVersion = fingerprint ? fingerprint.chromeVersion : 120;
  const os = fingerprint ? fingerprint.os : (MARKETPLACE_OS[marketplace] || 'macos');

  // sec-ch-ua brand list matches the pinned Chrome version so the client hints
  // header is coherent with the TLS fingerprint got-scraping presents.
  const secChUa = `"Chromium";v="${chromeVersion}", "Google Chrome";v="${chromeVersion}", "Not-A.Brand";v="8"`;
  const secChUaPlatform = os === 'windows' ? '"Windows"' : '"macOS"';

  // Shared got-scraping base options — applied to every request this session makes.
  const baseOpts = {
    ...proxyOptions,
    cookieJar: jar,
    responseType: 'text',
    throwHttpErrors: false,
    timeout: { request: 12000, secureConnect: 8000, socket: 10000 },
    followRedirect: true,
    maxRedirects: 5,
    headerGeneratorOptions: {
      browsers: [{ name: 'chrome', minVersion: chromeVersion, maxVersion: chromeVersion }],
      devices: ['desktop'],
      locales: [locale],
      operatingSystems: [os],
    },
    headers: {
      'Accept-Language': MARKETPLACE_LOCALE[marketplace] || 'en-GB,en;q=0.9',
      'Cookie': localeCookie,
      ...SEC_FETCH_HEADERS,
      'Referer': `https://${host}/`,
      'sec-ch-ua': secChUa,
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': secChUaPlatform,
    },
  };

  // Track the last fetched URL in closure so subsequent requests send it as
  // Referer, making the session's request chain look like organic navigation
  // rather than cold deep-links. Seeded to the marketplace homepage.
  let lastUrl = `https://${host}/`;

  return {
    /**
     * GET a URL. Returns { data, status, headers } — `headers` is the
     * response header bag (lowercased keys, per got/node-http convention)
     * so callers can read ETag / Last-Modified for conditional re-fetch.
     *
     * opts.headers — additive per-request headers, merged onto baseOpts.headers.
     *   Used by the scraper cache to attach If-None-Match / If-Modified-Since.
     * opts.validateStatus — accepted but ignored (got-scraping never throws
     *   on HTTP status with throwHttpErrors: false).
     */
    async get(url, opts = {}) {
      const res = await gotScraping({
        ...baseOpts,
        url,
        method: 'GET',
        headers: { ...baseOpts.headers, 'Referer': lastUrl, ...(opts.headers || {}) },
      });
      lastUrl = url;
      return { data: res.body, status: res.statusCode, headers: res.headers };
    },

    /**
     * POST a URL with a string body and per-request headers.
     * Returns { data: string, status: number }.
     */
    async post(url, body, opts = {}) {
      const res = await gotScraping({
        ...baseOpts,
        url,
        method: 'POST',
        body,
        headers: { ...baseOpts.headers, 'Referer': lastUrl, ...(opts.headers || {}) },
      });
      lastUrl = url;
      return { data: res.body, status: res.statusCode };
    },
  };
}

/**
 * Pre-seed Amazon's delivery-context cookies. The new `/portal-migration/hz/glow/address-change`
 * endpoint returns `isAddressUpdated:0` for guest sessions — Amazon now requires a real
 * customer session before it accepts a primary-delivery country change. The PDP renderer,
 * however, still reads `glowLocationData` and `lc-acbeu` cookies from the jar; setting
 * these BEFORE the address-change POST means even when the POST is rejected, downstream
 * PDP requests carry the Malta context the renderer needs to emit the "Deliver to Malta"
 * banner that maltaContextVerifier looks for.
 *
 * `glowLocationData` is the JSON blob Amazon's JS sets client-side when the user picks a
 * delivery country from the header widget. `lc-acbeu` is Amazon Mediterranean's locale
 * cookie which influences PDP delivery-block rendering for non-primary-marketplace users.
 *
 * Domain scoping: jar.setCookieSync requires an absolute URL. The cookies are scoped to
 * the marketplace host so they ride along on subsequent same-origin requests.
 */
export function seedMaltaDeliveryCookies(jar, host) {
  const glowLocationData = encodeURIComponent(
    JSON.stringify({
      address: { zip: MALTA_POSTCODE, city: null, state: null, country: 'MT' },
      isLoaded: true,
    })
  );
  const url = `https://${host}/`;
  const opts = { ignoreError: true };
  try {
    jar.setCookieSync(`glowLocationData=${glowLocationData}; Domain=.${host.replace(/^www\./, '')}; Path=/`, url, opts);
    jar.setCookieSync(`lc-acbeu=en_GB; Domain=.${host.replace(/^www\./, '')}; Path=/`, url, opts);
    jar.setCookieSync(`i18n-prefs=EUR; Domain=.${host.replace(/^www\./, '')}; Path=/`, url, opts);
  } catch (err) {
    logger.warn({ host, err: err.message }, 'Failed to seed Malta delivery cookies — falling back to address-change-only');
  }
}

async function bootstrap(marketplace) {
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) throw new Error(`Unknown marketplace: ${marketplace}`);

  const jar = new CookieJar();
  // Pre-seed Malta delivery cookies. The address-change POST that follows is
  // expected to fail for guest sessions on the new portal-migration endpoint;
  // these cookies give the PDP renderer the Malta context it needs anyway.
  seedMaltaDeliveryCookies(jar, host);
  const sessionEpoch = Math.floor(Date.now() / SESSION_TTL_MS);
  const fingerprint = pickSessionFingerprint(marketplace, sessionEpoch);
  const client = makeGotClient(jar, marketplace, fingerprint);

  // 1. Homepage to seed session-id + ubid cookies.
  //    SKIP_HOMEPAGE markets (currently ES) are behind an AWS WAF JS challenge
  //    we can't solve without a browser; we skip straight to address-change.
  //
  //    For other marketplaces, check if the homepage itself is now WAF-gated
  //    (Amazon could add the same protection to DE/IT/FR at any time). If the
  //    AWS WAF fingerprint is detected at runtime, we log an ALERT with the
  //    actionable fix and fall back to SKIP_HOMEPAGE mode for this session —
  //    no deployment required to keep scraping while the permanent fix (adding
  //    the marketplace to SKIP_HOMEPAGE) is applied.
  //
  //    Otherwise check for Akamai interstitial and solve it before extracting
  //    the CSRF token.
  let csrf = null;
  let isSkippingHomepage = SKIP_HOMEPAGE.has(marketplace);

  if (!isSkippingHomepage) {
    const homepage = await client.get(`https://${host}/`);
    let homepageHtml = homepage.data || '';

    // AWS WAF Challenge — `window.gokuProps` is the fingerprint key injected
    // into the challenge page. Not solvable without browser-level JS execution.
    if (homepageHtml.includes('window.gokuProps') || homepageHtml.includes('awsWafCookieDomainList')) {
      logger.warn(
        { marketplace },
        `ALERT: AWS WAF Challenge detected on ${marketplace} homepage — ` +
        `add "${marketplace}" to SKIP_HOMEPAGE in amazonSession.js for the permanent fix. ` +
        `Falling back to SKIP_HOMEPAGE mode for this session.`
      );
      isSkippingHomepage = true;
    } else {
      if (homepageHtml.includes('/_sec/verify') || homepageHtml.includes('bm-verify=')) {
        const solved = await solveAkamaiInterstitial(client, host, homepageHtml);
        if (solved) {
          homepageHtml = solved;
        } else {
          logger.warn({ marketplace, homepageLen: homepageHtml.length }, 'Akamai challenge not solved — session may be weak');
        }
      }
      csrf = extractCsrfToken(homepageHtml);
      if (!csrf) {
        logger.warn({ marketplace }, 'No CSRF token extracted from homepage — address-change POST will proceed without it');
      }
    }
  }

  if (isSkippingHomepage) {
    logger.info({ marketplace, static: SKIP_HOMEPAGE.has(marketplace) }, 'Skipping homepage — going straight to address-change');
  }

  // 2. Set delivery to Malta. The endpoint and field names have shifted over
  //    time; we POST what current Amazon UIs send and tolerate non-2xx since
  //    even a partial response usually sets the location cookies.
  let maltaContextConfirmed = false;
  try {
    const addrResp = await client.post(
      `https://${host}/portal-migration/hz/glow/address-change?actionSource=glow`,
      new URLSearchParams({
        locationType: 'COUNTRY',
        countryCode: 'MT',
        zipCode: MALTA_POSTCODE,
        deviceType: 'web',
        storeContext: 'generic',
        pageType: 'Gateway',
        actionSource: 'glow',
      }).toString(),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          ...(csrf && { 'anti-csrftoken-a2z': csrf }),
          'Origin': `https://${host}`,
          'Referer': `https://${host}/`,
          // Switch Sec-Fetch-* to XHR context for this POST
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
      }
    );
    const addrBody = addrResp.data || '';
    const addrStatus = addrResp.status;

    logger.debug(
      { marketplace, addrStatus, addrBody: String(addrBody).slice(0, 400) },
      'Address-change POST raw response'
    );

    const signals = detectMaltaContextSignals({
      addrBody,
      addrStatus,
      isSkippingHomepage,
    });
    const { legacySuccess, currentSuccess, maltaInResponse, httpFallback } = signals;
    maltaContextConfirmed = signals.confirmed;
    recordMaltaContextSignal(signals);

    if (!maltaContextConfirmed) {
      logger.warn(
        { marketplace, addrStatus, addrBodySnippet: String(addrBody).slice(0, 300), isSkippingHomepage },
        'Malta address-change POST did not confirm context — all 4 detection signals failed'
      );
    } else {
      logger.info(
        { marketplace, legacySuccess, currentSuccess, maltaInResponse, httpFallback },
        'Malta context confirmed via address-change POST'
      );
    }
  } catch (err) {
    logger.warn({ marketplace, err: err.message }, 'glow address-change failed — shipping prices will be downgraded to inferred');
  }

  if (process.env.NATIVE_MALTA_IP === 'true') {
    maltaContextConfirmed = true;
    logger.info({ marketplace }, 'NATIVE_MALTA_IP is true — forcing maltaContextConfirmed to true');
  }

  logger.info({ marketplace, maltaContextConfirmed, csrf: !!csrf }, '✓ Amazon Malta session bootstrapped (got-scraping)');
  return { client, createdAt: Date.now(), maltaContextConfirmed };
}

/**
 * Schedule a background bootstrap of the next session. Called when current
 * session is 75% through its TTL (22.5 minutes), so the next session is ready
 * by the time the current one expires. Fire-and-forget; failures are logged
 * but don't block the request.
 */
function scheduleWarmup(marketplace) {
  if (warmupInProgress.has(marketplace)) return;
  const promise = bootstrap(marketplace)
    .then((fresh) => {
      warmSessions.set(marketplace, fresh);
    })
    .catch((err) => {
      logger.warn({ marketplace, err: err.message }, 'Warmup bootstrap failed — next request will retry');
    })
    .finally(() => {
      warmupInProgress.delete(marketplace);
    });
  warmupInProgress.set(marketplace, promise);
}

/**
 * Get a Malta-context axios client for the given marketplace.
 * Lazily bootstraps and caches. When a session is 75% through its TTL,
 * proactively bootstraps the next session in the background so requests
 * hit warm cache 95% of the time.
 */
export async function getMaltaClient(marketplace) {
  const now = Date.now();
  const cached = sessions.get(marketplace);

  if (cached && now - cached.createdAt < SESSION_TTL_MS) {
    // Session still valid. If we're in the last 25% of TTL, schedule next warmup.
    const age = now - cached.createdAt;
    const agePercent = age / SESSION_TTL_MS;
    if (agePercent > 0.75 && !warmupInProgress.has(marketplace)) {
      scheduleWarmup(marketplace);
    }
    return { client: cached.client, maltaContextConfirmed: cached.maltaContextConfirmed ?? false };
  }

  // Current session expired. If a warmed session is ready, use it.
  const warmed = warmSessions.get(marketplace);
  if (warmed && now - warmed.createdAt < SESSION_TTL_MS) {
    sessions.set(marketplace, warmed);
    warmSessions.delete(marketplace);
    // Schedule the next warmup since we just swapped in the warmed session.
    scheduleWarmup(marketplace);
    return { client: warmed.client, maltaContextConfirmed: warmed.maltaContextConfirmed ?? false };
  }

  // No cached or warmed session. Bootstrap fresh (first request, or warmup never completed).
  if (!bootstrapLocks.has(marketplace)) {
    const bootstrapPromise = bootstrap(marketplace)
      .then((fresh) => {
        sessions.set(marketplace, fresh);
        warmSessions.delete(marketplace);
        return fresh;
      })
      .finally(() => {
        bootstrapLocks.delete(marketplace);
      });
    bootstrapLocks.set(marketplace, bootstrapPromise);
  }

  const fresh = await bootstrapLocks.get(marketplace);
  return { client: fresh.client, maltaContextConfirmed: fresh.maltaContextConfirmed ?? false };
}

/**
 * Pre-warm all Amazon Malta sessions on startup. Bootstraps sessions for all
 * 4 marketplaces with a 5-second stagger between each marketplace.
 *
 * Staggering is intentional: bootstrapping all 4 in parallel on startup means
 * 8 simultaneous outbound requests (homepage + address-change × 4). If the
 * container just restarted after an OOM kill or a burst, those 8 concurrent
 * requests can immediately trip circuit breakers. The 5s stagger limits burst
 * to 2 concurrent requests per window at the cost of ~15s total startup time
 * vs. ~4s for parallel — an acceptable trade for unattended operation.
 */
export async function warmAllSessions() {
  const marketplaces = Object.keys(MARKETPLACE_DOMAINS);
  for (let i = 0; i < marketplaces.length; i++) {
    if (i > 0) await humanSleep(5000);
    try {
      await getMaltaClient(marketplaces[i]);
    } catch (err) {
      logger.warn({ marketplace: marketplaces[i], err: err.message }, 'Initial session warmup failed');
    }
  }
  logger.info('✓ All Amazon Malta sessions warmed on startup');
}

export function resetSession(marketplace) {
  sessions.delete(marketplace);
  bootstrapLocks.delete(marketplace);
  warmSessions.delete(marketplace);
  warmupInProgress.delete(marketplace);
}

export function resetAllSessions() {
  sessions.clear();
  bootstrapLocks.clear();
  warmSessions.clear();
  warmupInProgress.clear();
}
