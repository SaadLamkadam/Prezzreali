/**
 * Pure function: derives the canonical verification status from snapshot inputs.
 *
 * This is the single source of truth for what state the verification flow is in.
 * All UI copy, progress-bar behavior, and timer decisions derive from this value.
 *
 * Status map:
 *   idle       — nothing to verify (no results or no price entries)
 *   searching  — initial search request in flight, no results yet
 *   verifying  — pending hydration rows exist, budget not exceeded
 *   timed_out  — budget exceeded, some rows confirmed
 *   partial    — budget exceeded, no rows confirmed
 *   stalled    — polling expected but no progress for STALL_THRESHOLD_MS
 *   complete   — all pending rows resolved, at least one confirmed
 *   failed     — the search or verification request errored
 */

export type VerificationStatus =
  | 'idle'
  | 'searching'
  | 'verifying'
  | 'partial'
  | 'complete'
  | 'timed_out'
  | 'stalled'
  | 'failed';

export interface DeriveVerificationStatusArgs {
  /** Initial search fetch is in flight. */
  isLoading: boolean;
  /** At least one product is present in the results list. */
  hasResults: boolean;
  /** Price entries where needsHydration === false && shippingPrice !== null. */
  confirmedCount: number;
  /** Total price entries across all products. */
  totalCount: number;
  /** Price entries where needsHydration === true (active verification work). */
  pendingCount: number;
  /** The hydration safety-net timer has fired. */
  hydrationTimedOut: boolean;
  /** The search or stream request returned an error. */
  hasError: boolean;
  /** The polling/stream connection is currently active. */
  isPolling: boolean;
  /** Date.now() when confirmedCount last increased. Null if not yet tracked. */
  lastProgressAt: number | null;
  /** Date.now() at evaluation time. Used for stall detection. */
  now: number;
}

/**
 * Polling active but confirmedCount unchanged for this long → stalled.
 * 20 s chosen to distinguish "worker is slow" (normal, 5-15s) from
 * "worker is stuck" (dead ASIN, scraper ban, network blip).
 */
export const STALL_THRESHOLD_MS = 20_000;

export function deriveVerificationStatus({
  isLoading,
  hasResults,
  confirmedCount,
  totalCount,
  pendingCount,
  hydrationTimedOut,
  hasError,
  isPolling,
  lastProgressAt,
  now,
}: DeriveVerificationStatusArgs): VerificationStatus {
  if (hasError) return 'failed';
  if (isLoading && !hasResults) return 'searching';
  if (!hasResults || totalCount === 0) return 'idle';

  // All pending rows resolved: verification has concluded naturally.
  if (pendingCount === 0) {
    return confirmedCount > 0 ? 'complete' : 'idle';
  }

  // Pending rows remain — what stopped or where is it?
  if (hydrationTimedOut) {
    // Budget exceeded while rows still pending.
    return confirmedCount > 0 ? 'timed_out' : 'partial';
  }

  // Stall: polling expected but confirmedCount hasn't moved in a while.
  if (
    isPolling &&
    lastProgressAt !== null &&
    now - lastProgressAt > STALL_THRESHOLD_MS
  ) {
    return 'stalled';
  }

  return 'verifying';
}
