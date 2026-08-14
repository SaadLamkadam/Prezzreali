import { useCallback, useRef, useState } from 'react';
import { searchApi } from '@/lib/api';
import { wrapProductsAsResults, type SearchResultLike } from '@/lib/compare/wrapResults';
import { logger } from '@/lib/logger';
import type { Marketplace } from '@/types/product';

const LOAD_MORE_LIMIT = 4;

interface UseCompareLoadMoreOptions {
  query: string;
  marketplaces?: Marketplace[];
  /** Append unique-by-ASIN results into the page-level results state. */
  appendResults: (incoming: SearchResultLike[]) => void;
}

interface UseCompareLoadMoreResult {
  hasMoreCandidates: boolean;
  setHasMoreCandidates: (v: boolean) => void;
  nextCursor: string | undefined;
  setNextCursor: (v: string | undefined) => void;
  isLoadingMore: boolean;
  /** Imperative trigger for the "Load more" button. Idempotent on the
   *  current cursor — multiple clicks during an in-flight fetch no-op. */
  loadMore: () => void;
  reset: () => void;
}

/**
 * Owns the load-more cursor and exposes `loadMore` for an explicit
 * "Load more" button.
 *
 * Why a button (not auto-prefetch):
 *   - Users want predictable control over when the list grows.
 *   - Auto-prefetch via IntersectionObserver was firing extra `/expand`
 *     calls during fast scrolls and on small viewports.
 *
 * Concurrency guard:
 *   - inFlightCursorRef de-dupes by cursor (not just "are we busy"), so a
 *     double-clicked button or a re-rendered handler can't fire two
 *     requests for the same page.
 *   - Dedup-by-ASIN inside the append step (in wrapResults) prevents the
 *     backend from inserting duplicates if it re-surfaces an existing ASIN.
 */
export function useCompareLoadMore({
  query,
  marketplaces,
  appendResults,
}: UseCompareLoadMoreOptions): UseCompareLoadMoreResult {
  const [hasMoreCandidates, setHasMoreCandidates] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // The cursor currently being fetched, or null if idle. Distinct from
  // `isLoadingMore` because the boolean lags by one React render — by the
  // time it flips back to false, a second click may have already fired.
  const inFlightCursorRef = useRef<string | null>(null);

  const handleLoadMore = useCallback(async () => {
    if (!query || !nextCursor) return;
    if (inFlightCursorRef.current === nextCursor) return;
    inFlightCursorRef.current = nextCursor;
    setIsLoadingMore(true);
    try {
      const moreData = await searchApi.expandCandidates(query, nextCursor, LOAD_MORE_LIMIT, marketplaces);
      if (moreData?.products) {
        const wrapped = wrapProductsAsResults(query, moreData.products, 75);
        appendResults(wrapped);

        const pagination = moreData?.pagination;
        setHasMoreCandidates(pagination?.hasMore ?? false);
        setNextCursor(pagination?.nextCursor);
      }
    } catch (error) {
      logger.error('Failed to load more candidates:', error);
    } finally {
      inFlightCursorRef.current = null;
      setIsLoadingMore(false);
    }
  }, [query, nextCursor, marketplaces, appendResults]);

  const loadMore = useCallback(() => {
    void handleLoadMore();
  }, [handleLoadMore]);

  const reset = useCallback(() => {
    setHasMoreCandidates(false);
    setNextCursor(undefined);
    inFlightCursorRef.current = null;
  }, []);

  return {
    hasMoreCandidates,
    setHasMoreCandidates,
    nextCursor,
    setNextCursor,
    isLoadingMore,
    loadMore,
    reset,
  };
}
