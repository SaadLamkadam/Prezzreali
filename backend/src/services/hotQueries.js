/**
 * Hot-queries service — manages the curated list of queries the background
 * refresh worker keeps warm in search_cache.
 *
 * Trust-first contract: stale comparison data damages trust faster than no
 * data, because the user sees one number on us and a different number on
 * Amazon. So this service is conservative about what counts as "hot":
 *   - Queries are validated through validateQuery before they're stored.
 *   - Source is recorded (`derived` from analytics, `seed` from manual list).
 *   - `priority` lets the worker bias toward seeds and high-traffic queries.
 *   - `lastRefreshedAt` is what the worker picks off — oldest first.
 */

import { getDatabase } from '../db/connection.js';
import { validateQuery } from '../routes/search.js';
import { logger } from '../utils/logger.js';

const COLLECTION = 'hot_queries';

// Marketplace tiers — Malta-targeted policy.
//
// 'broad' (DE+IT+FR+ES): used for the curated seed list. FR/ES rarely beat
//   DE/IT for Malta delivery, but we keep them warm on seeds because users
//   sometimes search those even when the result is "no FR/ES offer" — which
//   IS a useful piece of comparison data.
// 'narrow' (DE+IT): used for derived queries from analytics. Saves ~50% of
//   scrape budget on long-tail searches where FR/ES are statistically
//   noise. The user's own data drives this — see the trust note above.
export const MARKETPLACE_TIERS = Object.freeze({
  broad: Object.freeze(['DE', 'IT', 'FR', 'ES']),
  narrow: Object.freeze(['DE', 'IT']),
});

// Per-tier refresh cadence. Seeds get the fast lane because they're the
// queries users hit on a cold-start; derived queries refresh half as often
// to absorb the long tail without burning budget.
export const REFRESH_INTERVALS_MS = Object.freeze({
  broad: 30 * 60 * 1000, // 30 min
  narrow: 60 * 60 * 1000, // 60 min
});

const VALID_MARKETPLACES = new Set(['DE', 'IT', 'FR', 'ES']);

function sanitiseMarketplaces(raw) {
  if (!Array.isArray(raw)) return [...MARKETPLACE_TIERS.broad];
  const cleaned = raw.filter((m) => VALID_MARKETPLACES.has(m));
  // Empty after filtering → fall back to broad rather than refreshing zero
  // marketplaces (which would be a silent no-op).
  return cleaned.length === 0 ? [...MARKETPLACE_TIERS.broad] : cleaned;
}

/**
 * Upsert a hot-query entry. Returns true on success, false if the input
 * fails validation (so we never poison the queue with junk).
 */
export async function upsertHotQuery({
  query,
  source,
  priority = 0,
  marketplaces,
  refreshIntervalMs,
}) {
  const v = validateQuery(query);
  if (!v.ok) {
    logger.debug({ query, error: v.error }, 'Rejected hot-query upsert (invalid query)');
    return false;
  }
  const normalized = v.q.toLowerCase();
  const cleanedMarketplaces = sanitiseMarketplaces(marketplaces);
  const cleanedInterval =
    Number.isFinite(refreshIntervalMs) && refreshIntervalMs > 0
      ? refreshIntervalMs
      : REFRESH_INTERVALS_MS.broad;

  const db = getDatabase();
  const now = new Date();
  await db.collection(COLLECTION).updateOne(
    { query: normalized },
    {
      $set: {
        query: normalized,
        source,
        priority,
        marketplaces: cleanedMarketplaces,
        refreshIntervalMs: cleanedInterval,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
        // Set to epoch so a freshly added query is immediately picked up by
        // the refresh worker. The worker overwrites this on every refresh.
        lastRefreshedAt: new Date(0),
      },
    },
    { upsert: true }
  );
  return true;
}

/**
 * Pick the next query the refresh worker should warm. Ordered by descending
 * priority then ascending lastRefreshedAt — high-priority seeds are always
 * at the front, then within each priority the worker rotates through
 * round-robin so no entry starves.
 *
 * Staleness is per-row: prefers each entry's stored `refreshIntervalMs`
 * over the passed-in `defaultStaleAfterMs`. So a derived query (60-min
 * interval) and a seed (30-min interval) compete fairly without a
 * one-size-fits-all cutoff blocking either of them.
 */
export async function pickNextStale(defaultStaleAfterMs) {
  const db = getDatabase();
  const now = new Date();
  const docs = await db
    .collection(COLLECTION)
    .aggregate([
      {
        $addFields: {
          _interval: {
            $ifNull: ['$refreshIntervalMs', defaultStaleAfterMs],
          },
          _ageMs: {
            $subtract: [now, { $ifNull: ['$lastRefreshedAt', new Date(0)] }],
          },
        },
      },
      {
        $match: {
          $expr: { $gte: ['$_ageMs', '$_interval'] },
        },
      },
      { $sort: { priority: -1, lastRefreshedAt: 1 } },
      { $limit: 1 },
      { $project: { _interval: 0, _ageMs: 0 } },
    ])
    .toArray();
  return docs[0] || null;
}

/**
 * Mark a query as just-refreshed. Worker calls this after a successful
 * cache write so the same entry doesn't get picked again immediately.
 */
export async function markRefreshed(query) {
  const db = getDatabase();
  const result = await db.collection(COLLECTION).updateOne(
    { query: query.toLowerCase() },
    { $set: { lastRefreshedAt: new Date() } }
  );
  return result.modifiedCount === 1;
}

/**
 * Read the current hot-queries list (admin/debug). Caps at 500 to avoid
 * runaway result sets.
 */
export async function listHotQueries({ limit = 200 } = {}) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(1, limit | 0), 500);
  return db
    .collection(COLLECTION)
    .find({})
    .sort({ priority: -1, lastRefreshedAt: 1 })
    .limit(safeLimit)
    .toArray();
}

/**
 * Derive hot queries from real user analytics. Returns the candidate list
 * (does NOT write — caller decides whether to upsert). Pure-ish: only reads
 * analytics_events, no side-effects on hot_queries.
 *
 * Filters out:
 *   - Queries that fail validateQuery (junk, scripts, single-char).
 *   - Queries with fewer than `minCount` impressions (long-tail noise).
 *
 * @returns Array<{ query: string, count: number, source: 'derived' }>
 */
export async function deriveCandidatesFromAnalytics({
  windowDays = 30,
  topN = 200,
  minCount = 3,
} = {}) {
  const db = getDatabase();
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  const rows = await db
    .collection('analytics_events')
    .aggregate([
      {
        $match: {
          type: 'discovery_search',
          $or: [
            { receivedAt: { $gte: since } },
            { timestamp: { $gte: since.getTime() } },
          ],
        },
      },
      {
        $group: {
          _id: { $toLower: '$data.query' },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gte: minCount } } },
      { $sort: { count: -1 } },
      { $limit: Math.min(Math.max(1, topN | 0), 1000) },
    ])
    .toArray();

  const candidates = [];
  for (const row of rows) {
    const v = validateQuery(row._id);
    if (!v.ok) continue;
    candidates.push({ query: v.q.toLowerCase(), count: row.count, source: 'derived' });
  }
  return candidates;
}

/**
 * Manual seed list — Malta-relevant evergreens that should always be warm,
 * regardless of recent traffic. Higher priority than derived queries so a
 * cold-start (no analytics history yet) still gives the user instant
 * answers on the obvious searches.
 *
 * Keep this small and focused. New entries are cheap; bad entries are
 * expensive (every entry costs scraper budget every 30 min).
 */
export const SEED_QUERIES = [
  // ── Phones ──────────────────────────────────────────────────────────────
  'iphone 16',
  'iphone 16 pro',
  'iphone 15',
  'iphone 15 pro',
  'samsung galaxy s25',
  'samsung galaxy s24',
  'samsung galaxy a55',
  'samsung galaxy a35',
  'google pixel 9',
  'google pixel 9 pro',
  'oneplus 13',
  'xiaomi 14',

  // ── Tablets ──────────────────────────────────────────────────────────────
  'ipad pro m4',
  'ipad air m2',
  'ipad mini',
  'samsung galaxy tab s10',
  'kindle paperwhite',
  'kindle scribe',

  // ── Laptops ──────────────────────────────────────────────────────────────
  'macbook air m4',
  'macbook air',
  'macbook pro m4',
  'dell xps 13',
  'lenovo thinkpad x1',
  'asus zenbook 14',
  'hp spectre x360',
  'microsoft surface pro',

  // ── Wearables ────────────────────────────────────────────────────────────
  'apple watch series 10',
  'apple watch ultra',
  'samsung galaxy watch 7',
  'garmin forerunner 265',
  'garmin fenix 7',
  'fitbit charge 6',

  // ── Audio ─────────────────────────────────────────────────────────────────
  'airpods pro',
  'airpods 4',
  'sony wh-1000xm5',
  'sony wf-1000xm5',
  'bose quietcomfort 45',
  'bose quietcomfort ultra',
  'jabra evolve2',
  'sennheiser momentum 4',
  'jbl charge 5',
  'marshall stanmore',
  'sonos era 300',
  'sonos beam',

  // ── Gaming ────────────────────────────────────────────────────────────────
  'playstation 5',
  'ps5 slim',
  'xbox series x',
  'xbox series s',
  'nintendo switch oled',
  'nintendo switch 2',
  'meta quest 3',
  'steam deck',
  'ps5 controller',
  'xbox controller',

  // ── TV & Home Cinema ─────────────────────────────────────────────────────
  'samsung 55 inch qled',
  'lg oled 55',
  'sony bravia 55',
  'samsung 65 inch tv',
  'lg oled 65',
  'apple tv 4k',
  'nvidia shield tv',
  'fire tv stick 4k',

  // ── Smart Home ────────────────────────────────────────────────────────────
  'philips hue starter kit',
  'amazon echo dot',
  'amazon echo show',
  'google nest hub',
  'ring video doorbell',
  'arlo pro 5',
  'tp-link deco mesh',
  'tp-link router',

  // ── Cameras ───────────────────────────────────────────────────────────────
  'sony a7 iv',
  'sony zv-e10',
  'canon eos r50',
  'canon eos r8',
  'fujifilm x100vi',
  'fujifilm xt5',
  'gopro hero 13',
  'dji osmo action 5',
  'dji mini 4 pro',

  // ── Home Appliances ───────────────────────────────────────────────────────
  'dyson v15',
  'dyson v12',
  'dyson airwrap',
  'dyson supersonic',
  'roborock q7 max',
  'roomba j9',
  'irobot roomba',
  'bosch tassimo',
  'nespresso vertuo',
  'nespresso essenza',
  'delonghi magnifica',
  'ninja air fryer',
  'instant pot',
  'kitchenaid mixer',
  'kenwood chef',

  // ── PC & Peripherals ─────────────────────────────────────────────────────
  'logitech mx master 3',
  'logitech g pro x',
  'samsung 27 monitor',
  'dell 27 monitor',
  'lg ultrafine 27',
  'usb c hub',
  'anker powerbank',
  'anker 737',
  'baseus powerbank',
  'razer blackwidow',
  'corsair k100',

  // ── Lego ──────────────────────────────────────────────────────────────────
  'lego star wars',
  'lego technic',
  'lego icons',
  'lego creator',
  'lego harry potter',

  // ── Baby & Kids ───────────────────────────────────────────────────────────
  'baby monitor',
  'chicco next2me',
  'maxi cosi cabriofix',
  'uppababy vista',

  // ── Sports & Fitness ─────────────────────────────────────────────────────
  'yoga mat',
  'resistance bands set',
  'kettlebell',
  'foam roller',
  'whoop 4',

  // ── Beauty & Personal Care ────────────────────────────────────────────────
  'oral-b io series 9',
  'philips oneblade pro',
  'braun series 9',
  'foreo luna 4',
  'ghd platinum plus',

  // ── Books & Education ─────────────────────────────────────────────────────
  'kindle',
  'remarkable 2',
];
