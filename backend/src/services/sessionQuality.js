/**
 * Session quality tracking — module-level state.
 *
 * canaryCheck.js calls recordCanaryPass(marketplace) on success and
 * recordCanaryFail(marketplace) on failure. processHydrationJob calls
 * getSessionConfidence(marketplace, hydratedAtIso) to tag the hydration
 * result.
 *
 * Semantics:
 *   - 'session_verified'   : hydration happened in a window where the
 *                            canary most recently passed (and any prior
 *                            failure was before the pass)
 *   - 'session_suspect'    : hydration happened after the canary most
 *                            recently failed (with no later pass yet)
 *   - 'session_unverified' : canary has passed but the gap between the
 *                            pass and the hydration exceeds
 *                            CONFIDENCE_WINDOW_MS
 *   - 'unknown'            : no canary signal recorded for this marketplace
 *
 * This state is in-memory only; canary runs every 6h, so a process
 * restart loses confidence for ~6h until the next canary tick. That is
 * acceptable — getSessionConfidence returns 'unknown' rather than
 * incorrectly claiming 'verified'.
 */

import { logger } from '../utils/logger.js';

// Sessions hydrated within this window after a canary pass inherit verified
// status. Beyond this, we mark unverified because the session could have
// degraded silently between canary ticks.
const CONFIDENCE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

const lastKnownGood = new Map();
const lastKnownBad = new Map();

export function recordCanaryPass(marketplace) {
  lastKnownGood.set(marketplace, new Date().toISOString());
  logger.debug({ marketplace }, 'sessionQuality: canary pass recorded');
}

export function recordCanaryFail(marketplace) {
  lastKnownBad.set(marketplace, new Date().toISOString());
  logger.debug({ marketplace }, 'sessionQuality: canary fail recorded');
}

export function getSessionConfidence(marketplace, hydratedAt) {
  const good = lastKnownGood.get(marketplace);
  const bad = lastKnownBad.get(marketplace);
  if (!good && !bad) return 'unknown';
  if (!hydratedAt) return 'unknown';

  const hydratedMs = new Date(hydratedAt).getTime();
  if (!Number.isFinite(hydratedMs)) return 'unknown';

  const goodMs = good ? new Date(good).getTime() : 0;
  const badMs = bad ? new Date(bad).getTime() : 0;

  // Most recent canary signal is a failure, and hydration is at/after it.
  if (badMs > goodMs && hydratedMs >= badMs) return 'session_suspect';

  // Hydration falls inside a clean window: at or before the most recent
  // good signal AND after any prior bad signal.
  if (goodMs >= badMs && hydratedMs <= goodMs && hydratedMs > badMs) {
    return 'session_verified';
  }

  // Hydration happened shortly after the canary pass — session likely still clean.
  if (goodMs >= badMs && hydratedMs > goodMs && hydratedMs - goodMs <= CONFIDENCE_WINDOW_MS) {
    return 'session_verified';
  }

  return 'session_unverified';
}

// Test-only helper
export function _resetForTests() {
  lastKnownGood.clear();
  lastKnownBad.clear();
}
