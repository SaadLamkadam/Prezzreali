import { useEffect, useRef, useState } from 'react';
import { VERIFICATION_BUDGET_MS } from '@/lib/verification/budget';

/**
 * Hydration safety net.
 *
 * The hydration polling on `/api/search` keeps firing while any product row
 * still has `needsHydration: true`. If the worker never resolves a row (Amazon
 * 503, dead ASIN, network blip), we don't want the progress strip to spin
 * forever. After {timeoutMs} from the most recent query change we force
 * `hydrationTimedOut` to `true`, which the UI reads as "stop showing active
 * verification chrome". Polling continues at a lower rate so late hydration
 * results can still replace the pending state with real data.
 *
 * Default timeout is the shared VERIFICATION_BUDGET_MS — see
 * src/lib/verification/budget.ts. Callers can override only when there's a
 * specific reason; keeping defaults in one place avoids drift between
 * Compare.tsx, the polling hook, and this hook.
 *
 * Resets on every new search and when the visible pending-row count changes.
 */
export function useHydrationTimeout(
  query: string,
  searchRun: number,
  timeoutMs = VERIFICATION_BUDGET_MS,
  pendingCount = 0,
) {
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);
  const searchStartedAtRef = useRef<number>(Date.now());
  const lastPendingRef = useRef<number>(pendingCount);

  // resetKey is the single signal that re-arms the timer. It changes on
  //  - new query / searchRun
  //  - timeoutMs change
  //  - pendingCount strictly increases (new load-more page introduces
  //    fresh pending rows that deserve their own budget)
  // A *decrease* in pendingCount must NOT reset — that's healthy worker
  // progress and we want the safety net to still fire if the rest stay stuck.
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    const grew = pendingCount > lastPendingRef.current;
    lastPendingRef.current = pendingCount;
    if (grew) setResetKey((k) => k + 1);
  }, [pendingCount]);

  useEffect(() => {
    searchStartedAtRef.current = Date.now();
    setHydrationTimedOut(false);
    const handle = setTimeout(() => setHydrationTimedOut(true), timeoutMs);
    return () => clearTimeout(handle);
  }, [query, searchRun, timeoutMs, resetKey]);

  return { hydrationTimedOut, searchStartedAt: searchStartedAtRef };
}
