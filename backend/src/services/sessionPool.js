/**
 * Disposable session pool — particle-swarm scraping.
 *
 * Each session is used for at most MAX_USES product fetches then discarded.
 * That makes our outbound traffic resemble a small group of independent
 * users each browsing 1-3 products instead of a single bot draining 200+
 * requests through a long-lived session.
 *
 * Behaviour:
 *   - Pool keeps up to POOL_SIZE warmed sessions per marketplace, ready
 *     to be claimed by the refresh worker.
 *   - `claimSession` removes a session from the pool, increments its use
 *     count, and triggers a background re-fill so the next claim is fast.
 *   - `releaseSession` returns the session to the pool if it has uses
 *     remaining AND is younger than MAX_AGE_MS — otherwise it's discarded.
 *   - Enforces MIN_BETWEEN_SESSIONS_MS between consecutive claims on the
 *     same marketplace so sessions don't open back-to-back.
 *
 * This module is `getMaltaClient`-backed: the bootstrap path delegates to
 * the same Malta-context flow `amazonSession.js` already provides. Adding
 * a pool on top doesn't change the per-session shape; it only changes how
 * many requests one session is allowed to make.
 *
 * Opt-in via env `USE_SESSION_POOL=true`. When off, refreshWorker keeps
 * the current long-lived session behaviour.
 */

import { humanSleep, humanDelayMs } from '../utils/timing.js';
import { logger } from '../utils/logger.js';

export const POOL_SIZE = Number(process.env.SESSION_POOL_SIZE) || 3;
export const MAX_USES = Number(process.env.SESSION_POOL_MAX_USES) || 3;
export const MAX_AGE_MS = Number(process.env.SESSION_POOL_MAX_AGE_MS) || 8 * 60 * 1000;
export const MIN_BETWEEN_SESSIONS_MS = Number(process.env.SESSION_POOL_MIN_GAP_MS) || 12_000;

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

// Pool: marketplace -> [{ id, client, maltaContextConfirmed, createdAt, uses }]
const pool = new Map();
const lastUsed = new Map();   // marketplace -> ts of last claim
const filling = new Map();    // marketplace -> Promise (in-flight background fill) or false

function isAlive(session, now = Date.now()) {
  return session.uses < MAX_USES && now - session.createdAt < MAX_AGE_MS;
}

/**
 * Default bootstrapper. Resets any cached session for the marketplace,
 * then calls `getMaltaClient` to mint a fresh one. Pulled out so tests
 * can inject a fake bootstrapper without touching the real network.
 */
async function defaultBootstrap(marketplace) {
  const { getMaltaClient, resetSession } = await import('./amazonSession.js');
  resetSession(marketplace);
  const { client, maltaContextConfirmed } = await getMaltaClient(marketplace);
  const session = {
    id: Math.random().toString(36).slice(2),
    client,
    maltaContextConfirmed,
    createdAt: Date.now(),
    uses: 0,
    marketplace,
  };
  // Browse-chain priming: visit one search-results page before the first
  // /dp/ fetch so the Referer chain looks like organic navigation, not a
  // direct deep link. Swallows errors — a failed prime never blocks the
  // session from being used. Skipped when SKIP_BROWSE_PRIMING=true.
  if (process.env.SKIP_BROWSE_PRIMING !== 'true') {
    try {
      await primeSession(session);
    } catch (err) {
      logger.warn({ marketplace, err: err?.message || String(err) }, 'Session prime failed (non-fatal)');
    }
  }
  return session;
}

/**
 * Marketplace-specific top-of-mind search terms used to prime a session's
 * Referer chain. One term per market keeps the burst small. Env-tunable
 * so ops can rotate terms without redeploy.
 */
export const PRIME_QUERIES = {
  DE: process.env.PRIME_QUERY_DE || 'elektronik',
  IT: process.env.PRIME_QUERY_IT || 'casa',
  FR: process.env.PRIME_QUERY_FR || 'maison',
  ES: process.env.PRIME_QUERY_ES || 'hogar',
};

const PRIME_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// Bestsellers category paths by marketplace — used as a second browse step
// in primeSession so the Referer chain looks like search → category → PDP.
const PRIME_BESTSELLER_PATHS = {
  DE: '/gp/bestsellers/electronics/',
  IT: '/gp/bestsellers/electronics/',
  FR: '/gp/bestsellers/electronics/',
  ES: '/gp/bestsellers/hogar/',
};

/**
 * Visit one search-results page per session to seed the Referer chain.
 * Pure transport — runs a single GET via the session's client. The HTTP
 * response is intentionally ignored; we only need Amazon's edge to log
 * a search hit before the first product fetch.
 *
 * Exported for unit tests.
 *
 * @param {{client: object, marketplace: string}} session
 * @param {object} [opts]
 * @param {(ms:number)=>Promise<void>} [opts.sleep] - injected delay (real `humanSleep` by default)
 * @returns {Promise<{primed: boolean, status: number|null, query: string}>}
 */
export async function primeSession(session, opts = {}) {
  if (!session || !session.client || !session.marketplace) {
    return { primed: false, status: null, query: '' };
  }
  const sleep = opts.sleep || humanSleep;
  const query = PRIME_QUERIES[session.marketplace];
  const host = PRIME_DOMAINS[session.marketplace];
  if (!query || !host) {
    return { primed: false, status: null, query: query || '' };
  }
  const url = `https://${host}/s?k=${encodeURIComponent(query)}&rh=p_85%3A430580031`;
  let status = null;
  try {
    const res = await session.client.get(url, { validateStatus: () => true });
    status = res?.status ?? null;
  } catch (err) {
    logger.warn({ marketplace: session.marketplace, err: err?.message || String(err) }, 'Session prime fetch failed');
    return { primed: false, status: null, query };
  }
  // Short polite pause after the search page so the next request doesn't
  // fire in the same TCP tick — real users take >1s between page loads.
  try {
    await sleep(humanDelayMs(2500), { variancePct: 0.4 });
  } catch {
    // sleep failures are non-fatal
  }

  // Second browse step: visit a bestsellers category page so the Referer chain
  // looks like search → category → PDP, not search → PDP.
  const bsPath = PRIME_BESTSELLER_PATHS[session.marketplace];
  if (bsPath && status === 200) {
    try {
      await session.client.get(`https://${host}${bsPath}`, { validateStatus: () => true });
      await sleep(humanDelayMs(1800), { variancePct: 0.3 });
    } catch {
      // Non-fatal — bestseller step is best-effort
    }
  }

  return { primed: status === 200, status, query };
}

/**
 * Claim a session for one outbound scrape. Caller MUST call `releaseSession`
 * when done so the pool can decide whether to recycle it.
 *
 * Returns `{ id, client, maltaContextConfirmed, createdAt, uses, marketplace }`.
 */
export async function claimSession(marketplace, opts = {}) {
  const bootstrap = opts.bootstrap || defaultBootstrap;
  const sleep = opts.sleep || humanSleep;
  const now = () => (opts.now ? opts.now() : Date.now());

  const last = lastUsed.get(marketplace) || 0;
  const gap = now() - last;
  if (gap < MIN_BETWEEN_SESSIONS_MS) {
    await sleep(MIN_BETWEEN_SESSIONS_MS - gap, { variancePct: 0.2 });
  }

  const sessions = pool.get(marketplace) || [];
  const valid = sessions.filter((s) => isAlive(s, now()));
  let session;
  if (valid.length > 0) {
    session = valid[0];
    // Store back ONLY the other still-alive sessions. Filtering from `valid`
    // (not `sessions`) also purges dead/exhausted sessions — otherwise they
    // linger in the array forever, each retaining a got client + cookie jar.
    // That was the dominant heap leak (live sessions accumulate to ~700MB,
    // 2026-06-11).
    pool.set(marketplace, valid.filter((s) => s.id !== session.id));
  } else {
    // No live session — drop any dead ones we were holding, then mint fresh.
    if (sessions.length > 0) pool.set(marketplace, []);
    session = await bootstrap(marketplace);
  }
  session.uses += 1;
  lastUsed.set(marketplace, now());
  fillPoolBackground(marketplace, { bootstrap, sleep, now });
  return session;
}

/**
 * Return a session to the pool. If it's exhausted (uses >= MAX_USES) or
 * past its TTL, it's discarded so future claims always start fresh.
 */
export function releaseSession(marketplace, session, opts = {}) {
  if (!session) return;
  const now = opts.now ? opts.now() : Date.now();
  if (!isAlive(session, now)) return;
  const sessions = pool.get(marketplace) || [];
  pool.set(marketplace, [...sessions, session]);
}

/**
 * Top up the pool for a marketplace in the background. Idempotent — if a
 * fill is already running for that marketplace, the call is a no-op so we
 * don't bootstrap N parallel sessions and trip the WAF.
 */
export function fillPoolBackground(marketplace, opts = {}) {
  if (filling.get(marketplace)) return filling.get(marketplace);
  const bootstrap = opts.bootstrap || defaultBootstrap;
  const sleep = opts.sleep || humanSleep;
  const now = opts.now ? opts.now() : Date.now();

  const sessions = pool.get(marketplace) || [];
  const valid = sessions.filter((s) => isAlive(s, now));
  // Purge dead sessions on every fill check, even when no top-up is needed —
  // this is what keeps the pool bounded at POOL_SIZE and stops the heap leak.
  if (valid.length !== sessions.length) pool.set(marketplace, valid);
  const needed = POOL_SIZE - valid.length;
  if (needed <= 0) return Promise.resolve();

  const job = (async () => {
    for (let i = 0; i < needed; i++) {
      try {
        if (i > 0) await sleep(humanDelayMs(8000), { variancePct: 0.4 });
        const session = await bootstrap(marketplace);
        // Prune dead sessions before appending so the array can't grow past
        // POOL_SIZE live entries.
        const current = (pool.get(marketplace) || []).filter((s) => isAlive(s, now));
        pool.set(marketplace, [...current, session]);
      } catch (err) {
        logger.warn({ marketplace, err: err?.message || String(err) }, 'Session pool fill failed');
        break;
      }
    }
    filling.set(marketplace, false);
  })();
  filling.set(marketplace, job);
  return job;
}

/**
 * Pre-warm pools for all four marketplaces. Run at startup so the first
 * worker claim is fast.
 */
export async function warmPool(opts = {}) {
  for (let i = 0; i < MARKETPLACES.length; i++) {
    fillPoolBackground(MARKETPLACES[i], opts);
    if (i < MARKETPLACES.length - 1) {
      const sleep = opts.sleep || humanSleep;
      await sleep(humanDelayMs(3000), { variancePct: 0.4 });
    }
  }
}

/**
 * Snapshot of pool state for /api/health/workers. Cheap — pure read.
 */
export function getPoolStats() {
  const now = Date.now();
  const stats = {};
  for (const mp of MARKETPLACES) {
    const sessions = pool.get(mp) || [];
    const valid = sessions.filter((s) => isAlive(s, now));
    stats[mp] = {
      poolSize: valid.length,
      totalSessions: sessions.length,
      filling: Boolean(filling.get(mp)),
      lastClaimAt: lastUsed.get(mp) ? new Date(lastUsed.get(mp)).toISOString() : null,
    };
  }
  return stats;
}

/**
 * Test-only — drop all pool state so a test can start from zero.
 */
export function _resetForTests() {
  pool.clear();
  lastUsed.clear();
  filling.clear();
}
