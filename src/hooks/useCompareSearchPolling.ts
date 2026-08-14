import { useCallback, useEffect, useRef } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { searchApi, type SearchResponse } from '@/lib/api';
import type { Marketplace } from '@/types/product';
import { useHydrationStream } from '@/hooks/useHydrationStream';
import {
  ACTIVE_STATUS_POLL_MS,
  TIMED_OUT_STATUS_POLL_MS,
  VERIFICATION_BUDGET_MS,
} from '@/lib/verification/budget';

interface UseCompareSearchPollingOptions {
  query: string;
  isAsinQuery: boolean;
  hydrationTimedOut: boolean;
  marketplaces?: Marketplace[];
}

export interface HydrationSummary {
  pendingCount: number;
  hydratedCount: number;
  totalSlots: number;
  connected: boolean;
}

export type CompareSearchResult = UseQueryResult<SearchResponse> & { hydration: HydrationSummary };

// Constants live in src/lib/verification/budget.ts so all parts of the
// hydration loop agree on cadence and budget.
const STALE_TIME_MS = VERIFICATION_BUDGET_MS;

// Cards animate for 220ms + up to 200ms stagger. Give them 400ms to settle
// before applying invalidation-triggered re-renders.
const ANIMATION_SETTLE_MS = 400;

/**
 * Live `/api/search` query backed by `/api/search/stream`, with lightweight
 * `/api/search/status` polling as the no-EventSource fallback.
 *
 * The pattern: the stream endpoint pushes just
 * `{ pendingCount, hydratedCount, lastUpdated }`. We refetch the full
 * /api/search payload only when `lastUpdated` advances — i.e. when a
 * hydration job actually landed. This collapses the per-2s full-refetch
 * cost (catalog regex, ranking, products join) into one small server-side
 * watch loop per active search.
 *
 * The fallback poll pauses when:
 *   - no rows have pending hydration, or
 *   - the tab is backgrounded.
 *
 * The hydration safety-net timeout is presentation-only. Once it fires, the
 * UI stops showing spinners, but this hook keeps listening for late worker
 * results so "Delivery unconfirmed" can still be replaced with real data.
 */
export function useCompareSearchPolling({
  query,
  isAsinQuery,
  hydrationTimedOut,
  marketplaces,
}: UseCompareSearchPollingOptions): CompareSearchResult {
  const queryClient = useQueryClient();
  const lastSeenUpdatedRef = useRef<string | null>(null);
  const firstResultAt = useRef<number | null>(null);
  const marketplaceKey = marketplaces?.join(',') ?? 'all';
  const streamSupported = typeof EventSource !== 'undefined';

  const main = useQuery({
    queryKey: ['live-search', query, marketplaceKey],
    queryFn: () => searchApi.query(query, undefined, undefined, marketplaces),
    enabled: !!query && !isAsinQuery && query.length >= 2,
    staleTime: STALE_TIME_MS,
    refetchIntervalInBackground: false,
  });

  // Reset the seen-cursor and animation guard whenever the query changes.
  useEffect(() => {
    lastSeenUpdatedRef.current = null;
    firstResultAt.current = null;
  }, [query, marketplaceKey]);

  const handleStatusUpdate = useCallback((status: { lastUpdated?: string | null }) => {
    const products = main.data?.products || [];
    const anyPending = products.some((p) => p.prices?.some((pr) => pr.needsHydration));

    // Capture the timestamp of the first result paint so we can gate
    // invalidation-triggered re-renders until card animations settle.
    if (firstResultAt.current === null && products.length > 0) {
      firstResultAt.current = Date.now();
    }

    // First update after the main query lands: capture the lastUpdated as
    // a baseline so we don't immediately refetch on a no-op.
    if (lastSeenUpdatedRef.current === null) {
      lastSeenUpdatedRef.current = status.lastUpdated ?? null;
      return;
    }
    if (status.lastUpdated && status.lastUpdated !== lastSeenUpdatedRef.current) {
      lastSeenUpdatedRef.current = status.lastUpdated;
      if (anyPending) {
        const animationDone = firstResultAt.current
          ? Date.now() - firstResultAt.current > ANIMATION_SETTLE_MS
          : true;
        if (animationDone) {
          queryClient.invalidateQueries({ queryKey: ['live-search', query, marketplaceKey] });
        } else {
          setTimeout(() => {
            queryClient.invalidateQueries({ queryKey: ['live-search', query, marketplaceKey] });
          }, ANIMATION_SETTLE_MS);
        }
      }
    }
  }, [main.data?.products, marketplaceKey, query, queryClient]);

  const hydrationStream = useHydrationStream({
    query,
    enabled: streamSupported && !!query && !isAsinQuery && query.length >= 2,
    marketplaces,
    onUpdate: handleStatusUpdate,
  });
  const shouldPollStatus = !streamSupported || !hydrationStream.connected;
  const responseHydration = main.data?.pagination;
  const hasStreamProgress = hydrationStream.totalMarketplaceSlots > 0;

  // Fallback for browsers/environments without EventSource. The status poll
  // runs while there are pending rows and only triggers a refetch when the
  // server says something advanced.
  useQuery({
    queryKey: ['live-search-status', query, marketplaceKey],
    queryFn: async () => {
      const status = await searchApi.status(query, undefined, undefined, marketplaces);
      handleStatusUpdate(status);
      return status;
    },
    enabled: shouldPollStatus && !!query && !isAsinQuery && query.length >= 2,
    staleTime: 0,
    refetchIntervalInBackground: false,
    refetchInterval: () => {
      // Mobile-aware pause (S11.4):
      //   - Pause entirely when the tab is hidden or the page isn't focused.
      //     iOS Safari throttles setInterval aggressively in this state
      //     anyway; explicitly pausing avoids the half-hydrated-on-return UX.
      //   - Pause when the device is on a save-data connection — the user
      //     has signalled they don't want background bandwidth.
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return false;
      }
      const conn = (typeof navigator !== 'undefined' && (navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }).connection) || undefined;
      if (conn?.saveData) return false;
      if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
        // Throttled-to-the-point-of-pointless cadence on 2g: poll only at
        // the slow lane regardless of pending state.
        return TIMED_OUT_STATUS_POLL_MS;
      }
      const products = main.data?.products || [];
      const anyPending = products.some((p) => p.prices?.some((pr) => pr.needsHydration));
      if (!anyPending) return false;
      return hydrationTimedOut ? TIMED_OUT_STATUS_POLL_MS : ACTIVE_STATUS_POLL_MS;
    },
  });

  return Object.assign(main, {
    hydration: {
      pendingCount: hasStreamProgress
        ? hydrationStream.pendingCount
        : responseHydration?.pendingCount ?? 0,
      hydratedCount: hasStreamProgress
        ? hydrationStream.hydratedCount
        : responseHydration?.hydratedCount ?? 0,
      totalSlots: hasStreamProgress
        ? hydrationStream.totalMarketplaceSlots
        : responseHydration?.totalMarketplaceSlots ?? 0,
      connected: hydrationStream.connected,
    },
  });
}
