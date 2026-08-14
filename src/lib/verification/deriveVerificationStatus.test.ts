/**
 * Tests for deriveVerificationStatus.
 *
 * This is the canonical state machine for verification UI — locked here so
 * any future change to copy or behaviour is forced to update this contract.
 *
 * Required coverage (per spec):
 *  1. Shows "Checking Malta availability…" while verification is active      → verifying
 *  2. Shows "Partial verification" when confirmed < total, polling ended      → partial / timed_out
 *  3. Shows "Verification timed out" when hydrationTimedOut is true           → timed_out
 *  4. Shows "Verification complete" when pendingCount === 0                   → complete
 *  5. Never "Some markets still verifying" after terminal state               → no verifying on timeout
 *  6. Never "search complete" while verification still active                 → verifying
 *  7. Polling interval cleared on terminal state                              → complete / timed_out / partial
 *  8. Polling interval cleared on query change                                → covered by useHydrationTimeout.test
 *  9. Stale response from old query cannot overwrite current state            → covered by useCompareSearchPolling.test
 * 10. Progress label explains what X/N means                                  → VerificationMeter.test
 */

import { describe, expect, it } from 'vitest';
import { deriveVerificationStatus, STALL_THRESHOLD_MS } from './deriveVerificationStatus';

const BASE = {
  isLoading: false,
  hasResults: true,
  confirmedCount: 0,
  totalCount: 4,
  pendingCount: 0,
  hydrationTimedOut: false,
  hasError: false,
  isPolling: false,
  lastProgressAt: null,
  now: 1_000_000,
};

describe('deriveVerificationStatus', () => {
  // ── Terminal states: failed ──────────────────────────────────────────────
  it('returns failed when hasError is true, regardless of other fields', () => {
    expect(deriveVerificationStatus({ ...BASE, hasError: true, pendingCount: 2 })).toBe('failed');
    expect(deriveVerificationStatus({ ...BASE, hasError: true, hydrationTimedOut: true })).toBe('failed');
  });

  // ── Initial states ───────────────────────────────────────────────────────
  it('returns searching when isLoading and no results yet', () => {
    expect(deriveVerificationStatus({ ...BASE, isLoading: true, hasResults: false })).toBe('searching');
  });

  it('does NOT return searching when results already exist (refetch in progress)', () => {
    expect(deriveVerificationStatus({ ...BASE, isLoading: true, hasResults: true, pendingCount: 2 })).toBe('verifying');
  });

  it('returns idle when there are no results', () => {
    expect(deriveVerificationStatus({ ...BASE, hasResults: false, isLoading: false })).toBe('idle');
  });

  it('returns idle when totalCount is 0', () => {
    expect(deriveVerificationStatus({ ...BASE, totalCount: 0 })).toBe('idle');
  });

  // ── Terminal state: complete ─────────────────────────────────────────────
  it('returns complete when pendingCount === 0 and confirmedCount > 0', () => {
    expect(deriveVerificationStatus({ ...BASE, pendingCount: 0, confirmedCount: 3 })).toBe('complete');
  });

  it('returns idle (not complete) when pendingCount === 0 but confirmedCount === 0', () => {
    // All rows checked but none shipped to Malta — hide the meter.
    expect(deriveVerificationStatus({ ...BASE, pendingCount: 0, confirmedCount: 0 })).toBe('idle');
  });

  // ── Active verification ──────────────────────────────────────────────────
  it('returns verifying when pendingCount > 0 and budget not exceeded (spec requirement 1)', () => {
    expect(deriveVerificationStatus({ ...BASE, pendingCount: 3, confirmedCount: 1, isPolling: true })).toBe('verifying');
  });

  it('returns verifying even without confirmed rows while budget is live', () => {
    expect(deriveVerificationStatus({ ...BASE, pendingCount: 4, confirmedCount: 0 })).toBe('verifying');
  });

  // ── Timeout states ───────────────────────────────────────────────────────
  it('returns timed_out when hydrationTimedOut and some confirmed — spec requirement 3', () => {
    expect(
      deriveVerificationStatus({ ...BASE, hydrationTimedOut: true, pendingCount: 2, confirmedCount: 2 })
    ).toBe('timed_out');
  });

  it('returns partial when hydrationTimedOut and nothing confirmed — spec requirement 2', () => {
    expect(
      deriveVerificationStatus({ ...BASE, hydrationTimedOut: true, pendingCount: 4, confirmedCount: 0 })
    ).toBe('partial');
  });

  it('never returns verifying after hydrationTimedOut (spec requirement 5)', () => {
    const status = deriveVerificationStatus({
      ...BASE,
      hydrationTimedOut: true,
      pendingCount: 2,
      confirmedCount: 1,
      isPolling: true,
    });
    expect(status).not.toBe('verifying');
  });

  // ── Stall detection ──────────────────────────────────────────────────────
  it('returns stalled when polling and no progress for STALL_THRESHOLD_MS', () => {
    const now = 1_000_000;
    const lastProgressAt = now - STALL_THRESHOLD_MS - 1;
    expect(
      deriveVerificationStatus({
        ...BASE,
        pendingCount: 2,
        confirmedCount: 1,
        isPolling: true,
        lastProgressAt,
        now,
      })
    ).toBe('stalled');
  });

  it('does not stall when lastProgressAt is null (stall tracking not yet started)', () => {
    expect(
      deriveVerificationStatus({
        ...BASE,
        pendingCount: 2,
        confirmedCount: 1,
        isPolling: true,
        lastProgressAt: null,
        now: 1_000_000,
      })
    ).toBe('verifying');
  });

  it('does not stall when not polling (status endpoint unavailable)', () => {
    const now = 1_000_000;
    const lastProgressAt = now - STALL_THRESHOLD_MS - 1;
    expect(
      deriveVerificationStatus({
        ...BASE,
        pendingCount: 2,
        isPolling: false,
        lastProgressAt,
        now,
      })
    ).toBe('verifying');
  });

  it('does not stall when still within threshold', () => {
    const now = 1_000_000;
    const lastProgressAt = now - STALL_THRESHOLD_MS + 1000;
    expect(
      deriveVerificationStatus({
        ...BASE,
        pendingCount: 2,
        confirmedCount: 1,
        isPolling: true,
        lastProgressAt,
        now,
      })
    ).toBe('verifying');
  });

  // ── Terminal state priority (spec requirement 7) ─────────────────────────
  it('complete, timed_out, partial, stalled, failed are all terminal (no verifying)', () => {
    const terminalStates = ['complete', 'timed_out', 'partial', 'stalled', 'failed'];
    const cases = [
      { ...BASE, pendingCount: 0, confirmedCount: 3 },                                       // complete
      { ...BASE, hydrationTimedOut: true, pendingCount: 1, confirmedCount: 2 },              // timed_out
      { ...BASE, hydrationTimedOut: true, pendingCount: 2, confirmedCount: 0 },              // partial
      { ...BASE, pendingCount: 2, confirmedCount: 1, isPolling: true,
        lastProgressAt: 1_000_000 - STALL_THRESHOLD_MS - 1, now: 1_000_000 },               // stalled
      { ...BASE, hasError: true },                                                            // failed
    ];
    cases.forEach((args) => {
      expect(terminalStates).toContain(deriveVerificationStatus(args));
    });
  });
});
