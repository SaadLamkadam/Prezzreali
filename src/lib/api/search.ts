import { request } from './client';
import type { Product, Marketplace } from '@/types/product';

export interface MarketplaceSearchLink {
  marketplace: Marketplace;
  url: string;
  hasAffiliateTag: boolean;
}

export interface SearchResponse {
  mode: 'catalog' | 'scraped-live' | 'scraped-cached' | 'amazon-search';
  query: string;
  products: Product[];
  marketplaceLinks?: MarketplaceSearchLink[];
  blockedMarketplaces?: Marketplace[];
  failedMarketplaces?: Marketplace[];
  scrapedMarketplaces?: Marketplace[];
  fallbackReason?: string;
  /** ISO timestamp of when the cache entry was written. Only present on `scraped-cached`. */
  cachedAt?: string;
  /** Wall-clock age of the cache entry in seconds. Only present on `scraped-cached`. */
  cacheAgeSeconds?: number;
  /**
   * True when the live scrape failed and we're serving a stale cache
   * envelope as a fallback (S11.3). The frontend should render the
   * "Amazon may be slow" banner alongside the freshness chip.
   */
  degraded?: boolean;
  pagination?: {
    hasMore: boolean;
    nextCursor?: string;
    totalCandidates?: number;
    hydratedCount: number;
    pendingCount?: number;
    totalMarketplaceSlots?: number;
  };
}

export interface SearchStatusResponse {
  cached: boolean;
  query?: string;
  pendingCount?: number;
  hydratedCount?: number;
  totalMarketplaceSlots?: number;
  lastUpdated?: string | null;
}

// Show enough results on first load that comparison feels like a product,
// while still keeping the initial scrape bounded.
// Passed explicitly to the API so behavior doesn't drift when the
// backend default changes.
const DEFAULT_PAGE_LIMIT = 12;

function appendMarketplaces(params: URLSearchParams, marketplaces?: Marketplace[]) {
  if (marketplaces && marketplaces.length > 0) {
    params.set('marketplace', marketplaces.join(','));
  }
}

export const searchApi = {
  query(
    q: string,
    cursor?: string,
    limit: number = DEFAULT_PAGE_LIMIT,
    marketplaces?: Marketplace[],
  ): Promise<SearchResponse> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    appendMarketplaces(params, marketplaces);
    return request<SearchResponse>(`/api/search?${params}`);
  },

  /**
   * Lightweight polling endpoint. Returns just hydration metrics; the
   * client should compare `lastUpdated` against its last seen value and
   * only refetch the full /api/search payload when something advanced.
   */
  status(
    q: string,
    cursor?: string,
    limit: number = DEFAULT_PAGE_LIMIT,
    marketplaces?: Marketplace[],
  ): Promise<SearchStatusResponse> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    appendMarketplaces(params, marketplaces);
    return request<SearchStatusResponse>(`/api/search/status?${params}`);
  },

  expandCandidates(
    q: string,
    cursor?: string,
    limit: number = DEFAULT_PAGE_LIMIT,
    marketplaces?: Marketplace[],
  ): Promise<SearchResponse> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    appendMarketplaces(params, marketplaces);
    return request<SearchResponse>(`/api/search/expand?${params}`);
  },
};
