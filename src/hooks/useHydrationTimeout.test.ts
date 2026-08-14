/**
 * Hydration timeout safety net.
 *
 * Bug it guards: if `/api/search` keeps returning rows with
 * `needsHydration: true`, the UI used to spin "Verifying delivery…" forever.
 * This hook is the last line of defence — after a fixed time, it flips
 * `hydrationTimedOut` so the table and progress strip can stop showing active
 * verification chrome while background polling continues.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useHydrationTimeout } from './useHydrationTimeout';
import { VERIFICATION_BUDGET_MS } from '@/lib/verification/budget';

describe('useHydrationTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with hydrationTimedOut=false', () => {
    const { result } = renderHook(() => useHydrationTimeout('iphone', 0, 1000));
    expect(result.current.hydrationTimedOut).toBe(false);
  });

  it('flips to true after the configured timeout', () => {
    const { result } = renderHook(() => useHydrationTimeout('iphone', 0, 1000));

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.hydrationTimedOut).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.hydrationTimedOut).toBe(true);
  });

  it('resets when the query changes (new search starts a fresh window)', () => {
    const { result, rerender } = renderHook(
      ({ q, run }) => useHydrationTimeout(q, run, 1000),
      { initialProps: { q: 'iphone', run: 0 } }
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.hydrationTimedOut).toBe(true);

    rerender({ q: 'macbook', run: 0 });
    expect(result.current.hydrationTimedOut).toBe(false);

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.hydrationTimedOut).toBe(false);
  });

  it('resets when searchRun changes (re-issuing the same query)', () => {
    const { result, rerender } = renderHook(
      ({ q, run }) => useHydrationTimeout(q, run, 1000),
      { initialProps: { q: 'iphone', run: 0 } }
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.hydrationTimedOut).toBe(true);

    rerender({ q: 'iphone', run: 1 });
    expect(result.current.hydrationTimedOut).toBe(false);
  });

  it('resets when the visible pending row count changes', () => {
    const { result, rerender } = renderHook(
      ({ pending }) => useHydrationTimeout('iphone', 0, 1000, pending),
      { initialProps: { pending: 1 } }
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.hydrationTimedOut).toBe(true);

    rerender({ pending: 3 });
    expect(result.current.hydrationTimedOut).toBe(false);
  });

  it('uses VERIFICATION_BUDGET_MS as the production default', () => {
    // Single source of truth lives in src/lib/verification/budget.ts; tests
    // assert *against* the imported constant rather than a hard-coded value
    // so a future bump (15s → 90s, etc.) doesn't flip this red.
    const { result } = renderHook(() => useHydrationTimeout('iphone', 0));

    act(() => {
      vi.advanceTimersByTime(VERIFICATION_BUDGET_MS - 1);
    });
    expect(result.current.hydrationTimedOut).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.hydrationTimedOut).toBe(true);
  });
});
