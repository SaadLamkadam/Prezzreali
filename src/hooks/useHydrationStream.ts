import { useEffect, useState } from 'react';
import type { SearchStatusResponse } from '@/lib/api';
import type { Marketplace } from '@/types/product';

interface UseHydrationStreamOptions {
  query: string;
  enabled?: boolean;
  cursor?: string;
  limit?: number;
  marketplaces?: Marketplace[];
  onUpdate?: (status: SearchStatusResponse) => void;
}

interface HydrationStreamState extends SearchStatusResponse {
  connected: boolean;
  requestKey: string;
}

export function useHydrationStream(input: string | UseHydrationStreamOptions) {
  const options = typeof input === 'string' ? { query: input } : input;
  const {
    query,
    enabled = true,
    cursor,
    limit,
    marketplaces,
    onUpdate,
  } = options;
  const marketplaceKey = marketplaces?.join(',') ?? '';
  const requestKey = `${query}|${cursor ?? ''}|${limit ?? ''}|${marketplaceKey}`;

  const [state, setState] = useState<HydrationStreamState>({
    cached: false,
    connected: false,
    pendingCount: 0,
    hydratedCount: 0,
    totalMarketplaceSlots: 0,
    lastUpdated: null,
    requestKey,
  });
  const visibleState = state.requestKey === requestKey
    ? state
    : {
        cached: false,
        connected: false,
        pendingCount: 0,
        hydratedCount: 0,
        totalMarketplaceSlots: 0,
        lastUpdated: null,
        requestKey,
      };

  useEffect(() => {
    if (!enabled || !query || query.trim().length < 2 || typeof EventSource === 'undefined') {
      return undefined;
    }

    const params = new URLSearchParams({ q: query });
    if (cursor) params.set('cursor', cursor);
    if (limit !== undefined) params.set('limit', String(limit));
    if (marketplaceKey) params.set('marketplace', marketplaceKey);

    const source = new EventSource(`/api/search/stream?${params}`);

    const openTimeout = setTimeout(() => {
      setState((current) =>
        current.requestKey === requestKey
          ? { ...current, connected: false }
          : current
      );
    }, 2000);

    source.onopen = () => {
      clearTimeout(openTimeout);
      setState((current) =>
        current.requestKey === requestKey
          ? { ...current, connected: true }
          : current
      );
    };
    source.onmessage = (event) => {
      const payload = JSON.parse(event.data) as SearchStatusResponse;
      setState({
        ...payload,
        connected: true,
        pendingCount: payload.pendingCount ?? 0,
        hydratedCount: payload.hydratedCount ?? 0,
        totalMarketplaceSlots: payload.totalMarketplaceSlots ?? 0,
        lastUpdated: payload.lastUpdated ?? null,
        requestKey,
      });
      onUpdate?.(payload);
    };
    source.onerror = () => {
      clearTimeout(openTimeout);
      setState((current) =>
        current.requestKey === requestKey
          ? { ...current, connected: false }
          : current
      );
    };
    source.addEventListener('complete', () => {
      setState((current) =>
        current.requestKey === requestKey
          ? { ...current, connected: false, pendingCount: 0 }
          : current
      );
      source.close();
    });
    source.addEventListener('timeout', () => {
      setState((current) =>
        current.requestKey === requestKey
          ? { ...current, connected: false }
          : current
      );
      source.close();
    });

    return () => { clearTimeout(openTimeout); source.close(); };
  }, [cursor, enabled, limit, marketplaceKey, onUpdate, query, requestKey]);

  return {
    cached: visibleState.cached,
    query: visibleState.query,
    connected: visibleState.connected,
    pendingCount: visibleState.pendingCount,
    hydratedCount: visibleState.hydratedCount,
    totalMarketplaceSlots: visibleState.totalMarketplaceSlots,
    lastUpdated: visibleState.lastUpdated,
  };
}
