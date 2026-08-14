/**
 * Tests for useVerificationEta — locks the projection rules so a
 * future refactor can't accidentally start showing scary numbers.
 *
 * The hook itself uses an internal interval; we don't need to drive
 * the timer here because every assertion is about the *math* given
 * the current `now`, not about ticking. We use vi.useFakeTimers + a
 * single render to verify the initial computation, which is what the
 * user sees on first paint.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useVerificationEta } from './useVerificationEta';

afterEach(() => {
  vi.useRealTimers();
});

describe('useVerificationEta', () => {
  it('returns isWarmingUp + null ETA in the first 800ms', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start + 200);
    const { result } = renderHook(() =>
      useVerificationEta(0, 12, start)
    );
    expect(result.current.isWarmingUp).toBe(true);
    expect(result.current.etaSeconds).toBeNull();
  });

  it('returns null ETA when nothing has been confirmed yet', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start + 5_000);
    const { result } = renderHook(() =>
      useVerificationEta(0, 12, start)
    );
    expect(result.current.etaSeconds).toBeNull();
  });

  it('projects ETA linearly: confirmed 4/12 after 4s ⇒ ~8s remaining', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start + 4_000);
    const { result } = renderHook(() =>
      useVerificationEta(4, 12, start)
    );
    // (12 - 4) * 4000 / 4 = 8000 ms
    expect(result.current.etaSeconds).toBe(8);
  });

  it('caps ETA at 60s — never scares the user with a runaway projection', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    // 1 confirmed, 100 still pending, after 60s elapsed → naive
    // projection is 99 × 60 / 1 = 5940s. Should cap at 60.
    vi.setSystemTime(start + 60_000);
    const { result } = renderHook(() =>
      useVerificationEta(1, 100, start)
    );
    expect(result.current.etaSeconds).toBe(60);
  });

  it('returns null ETA when everything is confirmed (caller hides the meter)', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start + 5_000);
    const { result } = renderHook(() =>
      useVerificationEta(12, 12, start)
    );
    expect(result.current.etaSeconds).toBeNull();
  });

  it('reports elapsed time accurately', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start + 3_500);
    const { result } = renderHook(() =>
      useVerificationEta(3, 12, start)
    );
    expect(result.current.elapsedMs).toBe(3_500);
  });
});
