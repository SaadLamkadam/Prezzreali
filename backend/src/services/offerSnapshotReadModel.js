/**
 * OfferSnapshotReadModel — Phase 6 display-state derivation.
 *
 * Pure read path over offer_snapshots. Decides what the UI should show for
 * each (asin, marketplace) without ever mutating data and without ever
 * collapsing distinct failure modes into the same user message.
 *
 * Display states:
 *   CONFIRMED_TODAY                       — fresh confirmed snapshot
 *   LAST_CONFIRMED_WITH_RECENT_FAILURE    — today failed, prior confirmed still in window
 *   LAST_CONFIRMED_STALE                  — confirmed exists but older than stale window
 *   NEVER_CHECKED                         — no snapshot at all
 *   UNAVAILABLE                           — latest is DELIVERY_NOT_AVAILABLE_TO_MALTA
 *   FAILED_NO_PRIOR_CONFIRMED             — latest failed, no prior confirmed
 */

import {
  VALID_MARKETPLACES,
  getMarketplaceSnapshotsForProduct,
} from './offerSnapshotStore.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Configurable but with safe defaults. Tests pass overrides directly so
// they're not coupled to env mutation.
export const DEFAULT_FRESH_WINDOW_MS = 24 * 60 * 60 * 1000; // 1 day
export const DEFAULT_STALE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function envWindow(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

export function getFreshWindowMs() {
  return envWindow('OFFER_SNAPSHOT_FRESH_WINDOW_MS', DEFAULT_FRESH_WINDOW_MS);
}

export function getStaleWindowMs() {
  return envWindow('OFFER_SNAPSHOT_STALE_WINDOW_MS', DEFAULT_STALE_WINDOW_MS);
}

function ageMs(iso, nowMs) {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return Infinity;
  return nowMs - t;
}

function isLatestConfirmed(snapshot) {
  if (!snapshot) return false;
  return (
    snapshot.confidence === 'CONFIRMED_TOTAL' ||
    snapshot.confidence === 'CONFIRMED_FREE_SHIPPING' ||
    snapshot.confidence === 'SHIPPING_PRICE_STATED'
  );
}

function isLatestUnavailable(snapshot) {
  return snapshot?.confidence === 'DELIVERY_NOT_AVAILABLE_TO_MALTA';
}

/**
 * Pure derivation: given the per-marketplace pair, return the display row.
 *
 * @param {object} args
 * @param {string} args.marketplace
 * @param {object|null} args.latestAttempt
 * @param {object|null} args.lastConfirmed
 * @param {number} [args.nowMs]
 * @param {number} [args.freshWindowMs]
 * @param {number} [args.staleWindowMs]
 */
export function deriveDisplayRow({
  marketplace,
  latestAttempt,
  lastConfirmed,
  nowMs = Date.now(),
  freshWindowMs = getFreshWindowMs(),
  staleWindowMs = getStaleWindowMs(),
}) {
  const base = {
    marketplace,
    latestAttempt: latestAttempt || null,
    lastConfirmed: lastConfirmed || null,
    displayState: 'NEVER_CHECKED',
    displayTotal: null,
    displayShipping: null,
    displayCurrency: null,
    displayCheckedAt: null,
    displayFailureReason: null,
    userMessage: 'Not checked yet — queued for next daily refresh.',
  };

  // No data at all
  if (!latestAttempt && !lastConfirmed) {
    return base;
  }

  // Latest is confirmed AND fresh
  if (latestAttempt && isLatestConfirmed(latestAttempt)) {
    const age = ageMs(latestAttempt.checkedAt, nowMs);
    if (age <= freshWindowMs) {
      return {
        ...base,
        displayState: 'CONFIRMED_TODAY',
        displayTotal: latestAttempt.totalDeliveredPrice,
        displayShipping: latestAttempt.shippingPrice,
        displayCurrency: latestAttempt.currency,
        displayCheckedAt: latestAttempt.checkedAt,
        displayFailureReason: null,
        userMessage: 'Confirmed today.',
      };
    }
    // Confirmed but past the fresh window — treat as last confirmed
    if (age <= staleWindowMs) {
      return {
        ...base,
        displayState: 'LAST_CONFIRMED_WITH_RECENT_FAILURE',
        displayTotal: latestAttempt.totalDeliveredPrice,
        displayShipping: latestAttempt.shippingPrice,
        displayCurrency: latestAttempt.currency,
        displayCheckedAt: latestAttempt.checkedAt,
        displayFailureReason: null,
        userMessage: `Last confirmed on ${latestAttempt.checkedAt}.`,
      };
    }
    return {
      ...base,
      displayState: 'LAST_CONFIRMED_STALE',
      displayTotal: latestAttempt.totalDeliveredPrice,
      displayShipping: latestAttempt.shippingPrice,
      displayCurrency: latestAttempt.currency,
      displayCheckedAt: latestAttempt.checkedAt,
      displayFailureReason: null,
      userMessage: 'Last confirmed price is stale — refresh recommended.',
    };
  }

  // Latest is UNAVAILABLE (delivery to Malta refused) — distinct from "shipping not stated"
  if (latestAttempt && isLatestUnavailable(latestAttempt)) {
    return {
      ...base,
      displayState: 'UNAVAILABLE',
      displayTotal: null,
      displayShipping: null,
      displayCurrency: latestAttempt.currency,
      displayCheckedAt: latestAttempt.checkedAt,
      displayFailureReason: latestAttempt.failureReason || 'No delivery to Malta.',
      userMessage: 'Marketplace does not deliver this item to Malta.',
    };
  }

  // Latest failed in some way. If we have a prior confirmed, preserve it.
  if (lastConfirmed) {
    const confirmedAge = ageMs(lastConfirmed.checkedAt, nowMs);
    const state =
      confirmedAge <= staleWindowMs ? 'LAST_CONFIRMED_WITH_RECENT_FAILURE' : 'LAST_CONFIRMED_STALE';
    const failureReason = latestAttempt?.failureReason || latestAttempt?.confidence || null;
    return {
      ...base,
      displayState: state,
      displayTotal: lastConfirmed.totalDeliveredPrice,
      displayShipping: lastConfirmed.shippingPrice,
      displayCurrency: lastConfirmed.currency,
      displayCheckedAt: lastConfirmed.checkedAt,
      displayFailureReason: failureReason,
      userMessage:
        state === 'LAST_CONFIRMED_WITH_RECENT_FAILURE'
          ? `Last confirmed on ${lastConfirmed.checkedAt}. Today's refresh: ${failureReason || 'failed'}.`
          : `Last confirmed price is stale (${lastConfirmed.checkedAt}).`,
    };
  }

  // Latest failed and no prior confirmed
  const reason = latestAttempt?.failureReason || latestAttempt?.confidence || 'unknown';
  return {
    ...base,
    displayState: 'FAILED_NO_PRIOR_CONFIRMED',
    displayTotal: null,
    displayShipping: null,
    displayCurrency: latestAttempt?.currency || null,
    displayCheckedAt: latestAttempt?.checkedAt || null,
    displayFailureReason: reason,
    userMessage: `Last refresh failed: ${reason}. No prior confirmed price.`,
  };
}

/**
 * Build the full marketplace display map for a product.
 */
export async function getMarketplaceDisplay(db, asin, opts = {}) {
  const grouped = await getMarketplaceSnapshotsForProduct(db, asin);
  const nowMs = opts.nowMs ?? Date.now();
  const freshWindowMs = opts.freshWindowMs ?? getFreshWindowMs();
  const staleWindowMs = opts.staleWindowMs ?? getStaleWindowMs();
  return VALID_MARKETPLACES.map((marketplace) => {
    const pair = grouped[marketplace] || { latestAttempt: null, lastConfirmed: null };
    return deriveDisplayRow({
      marketplace,
      latestAttempt: pair.latestAttempt,
      lastConfirmed: pair.lastConfirmed,
      nowMs,
      freshWindowMs,
      staleWindowMs,
    });
  });
}

export const __internals = { ageMs, isLatestConfirmed, isLatestUnavailable, DAY_MS };
