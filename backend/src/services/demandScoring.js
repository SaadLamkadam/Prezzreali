import { OFFER_FRESH_MS, OFFER_STALE_MS } from './freshnessPolicy.js';
import { logger } from '../utils/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNAL_WINDOW_MS = 30 * DAY_MS;
const INTENT_WINDOW_MS = 7 * DAY_MS;
const MARKETPLACE_ORDER = new Map(['DE', 'IT', 'FR', 'ES'].map((marketplace, index) => [marketplace, index]));
const UNRESOLVED_AVAILABILITY = new Set(['pending', 'pending_hydration', 'unknown']);

function clamp01(value) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export function demandSignalKey(asin, marketplace) {
  return `${String(asin).toUpperCase()}:${marketplace}`;
}

export function needsDemandRefresh(price, now = Date.now()) {
  if (!price) return true;
  if (price.source === 'search-scrape') return true;
  if (price.needsHydration === true || UNRESOLVED_AVAILABILITY.has(price.availabilityStatus)) {
    return true;
  }
  const checkedAt = price.lastChecked ? new Date(price.lastChecked).getTime() : 0;
  return !checkedAt || now - checkedAt >= OFFER_FRESH_MS;
}

export function scoreRefreshCandidate(candidate, signals = {}, now = Date.now()) {
  const checkedAt = candidate.price?.lastChecked
    ? new Date(candidate.price.lastChecked).getTime()
    : 0;
  const ageMs = checkedAt > 0 ? Math.max(0, now - checkedAt) : OFFER_STALE_MS;
  const recency = clamp01(ageMs / OFFER_STALE_MS);
  const traffic = clamp01(candidate.trafficScore);
  const volatility = clamp01(signals.volatility);
  const checkoutIntent = clamp01(
    Math.log1p((signals.clickCount || 0) + (signals.maltaCheckCount || 0) * 2)
      / Math.log(6)
  );

  const components = { recency, traffic, volatility, checkoutIntent };
  const score = Object.values(components).reduce((sum, value) => sum + value, 0);
  return { score, components };
}

export function rankRefreshCandidates(candidates, signalMap = new Map(), {
  now = Date.now(),
  limit = 8,
} = {}) {
  const boundedLimit = Math.max(0, Math.floor(Number(limit) || 0));
  return candidates
    .filter((candidate) => needsDemandRefresh(candidate.price, now))
    .map((candidate) => ({
      ...candidate,
      demand: scoreRefreshCandidate(
        candidate,
        signalMap.get(demandSignalKey(candidate.asin, candidate.marketplace)),
        now
      ),
    }))
    .sort((a, b) => (
      b.demand.score - a.demand.score
      || a.productIndex - b.productIndex
      || (MARKETPLACE_ORDER.get(a.marketplace) ?? 99) - (MARKETPLACE_ORDER.get(b.marketplace) ?? 99)
    ))
    .slice(0, boundedLimit);
}

export async function loadDemandSignals(db, candidates, now = new Date()) {
  const signalMap = new Map();
  if (!db || candidates.length === 0) return signalMap;

  const keys = candidates.map(({ asin, marketplace }) => ({
    asin: String(asin).toUpperCase(),
    marketplace,
  }));
  const keyMatch = { $or: keys };
  const priceCutoff = new Date(now.getTime() - SIGNAL_WINDOW_MS);
  const intentCutoff = new Date(now.getTime() - INTENT_WINDOW_MS);

  const [priceResult, clickResult, checkResult] = await Promise.allSettled([
    db.collection('price_history').aggregate([
      {
        $match: {
          ...keyMatch,
          timestamp: { $gte: priceCutoff },
          basePrice: { $type: 'number' },
        },
      },
      {
        $group: {
          _id: { asin: '$asin', marketplace: '$marketplace' },
          averagePrice: { $avg: '$basePrice' },
          standardDeviation: { $stdDevPop: '$basePrice' },
          sampleCount: { $sum: 1 },
        },
      },
    ]).toArray(),
    db.collection('clickthrough_observations').aggregate([
      { $match: { ...keyMatch, clickedAt: { $gte: intentCutoff } } },
      {
        $group: {
          _id: { asin: '$asin', marketplace: '$marketplace' },
          count: { $sum: 1 },
        },
      },
    ]).toArray(),
    db.collection('refresh_intent_events').aggregate([
      {
        $match: {
          ...keyMatch,
          type: 'malta_delivery_check',
          occurredAt: { $gte: intentCutoff },
        },
      },
      {
        $group: {
          _id: { asin: '$asin', marketplace: '$marketplace' },
          count: { $sum: 1 },
        },
      },
    ]).toArray(),
  ]);
  for (const [index, result] of [priceResult, clickResult, checkResult].entries()) {
    if (result.status === 'rejected') {
      logger.warn(
        { err: result.reason?.message, signal: ['price_volatility', 'affiliate_click', 'malta_check'][index] },
        'Demand signal aggregation failed; continuing with partial signals'
      );
    }
  }

  const getSignal = (asin, marketplace) => {
    const key = demandSignalKey(asin, marketplace);
    const current = signalMap.get(key) || {
      volatility: 0,
      clickCount: 0,
      maltaCheckCount: 0,
    };
    signalMap.set(key, current);
    return current;
  };

  if (priceResult.status === 'fulfilled') {
    for (const row of priceResult.value) {
      const signal = getSignal(row._id.asin, row._id.marketplace);
      signal.volatility = row.sampleCount >= 2 && row.averagePrice > 0
        ? clamp01((row.standardDeviation / row.averagePrice) / 0.25)
        : 0;
    }
  }
  if (clickResult.status === 'fulfilled') {
    for (const row of clickResult.value) {
      getSignal(row._id.asin, row._id.marketplace).clickCount = row.count;
    }
  }
  if (checkResult.status === 'fulfilled') {
    for (const row of checkResult.value) {
      getSignal(row._id.asin, row._id.marketplace).maltaCheckCount = row.count;
    }
  }

  return signalMap;
}

export async function recordMaltaCheckIntent(db, asin, marketplaces) {
  if (!db || !asin || !Array.isArray(marketplaces) || marketplaces.length === 0) return;
  const occurredAt = new Date();
  await db.collection('refresh_intent_events').insertMany(
    marketplaces.map((marketplace) => ({
      asin: String(asin).toUpperCase(),
      marketplace,
      type: 'malta_delivery_check',
      occurredAt,
    }))
  );
}
