import { useQuery } from '@tanstack/react-query';
import { productsApi } from '@/lib/api';
import type { Product, ProductCategory } from '@/types/product';
import type { MarketplaceDisplayResponse } from '@/types/marketplaceDisplay';
import type { RelatedProductsResponse } from '@/lib/api/products';

interface UseProductsOptions {
  featured?: boolean;
  deals?: boolean;
  deliverable?: boolean;
  category?: ProductCategory;
  limit?: number;
}

function isApiReachable(): boolean {
  if (typeof window === 'undefined') return true;
  const apiUrl = (import.meta.env.VITE_API_URL as string | undefined) || '';
  const onHttps = window.location.protocol === 'https:';
  const apiIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(apiUrl);
  return !(onHttps && apiIsLocal);
}

export function useProducts(options: UseProductsOptions = {}) {
  return useQuery<Product[]>({
    queryKey: ['products', options],
    queryFn: () => productsApi.list(options),
    staleTime: 60_000,
    retry: 1,
    enabled: isApiReachable(),
  });
}

export function useProduct(asin: string | undefined) {
  return useQuery<Product>({
    queryKey: ['product', asin],
    queryFn: () => productsApi.get(asin!),
    enabled: !!asin,
    staleTime: 60_000,
  });
}

/**
 * Fetches the marketplace-display read model for one product. Consumed by
 * `<MarketplaceSnapshotBadge>` on the Product page. Same staleness contract
 * as `useProduct` (60s) — the read model is regenerated server-side on
 * write so a cached client read for up to a minute is safe.
 */
export function useMarketplaceDisplay(asin: string | undefined) {
  return useQuery<MarketplaceDisplayResponse>({
    queryKey: ['marketplace-display', asin],
    queryFn: () => productsApi.marketplaceDisplay(asin!),
    enabled: !!asin && isApiReachable(),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useRelatedProducts(asin: string | undefined) {
  return useQuery<RelatedProductsResponse>({
    queryKey: ['related-products', asin],
    queryFn: () => productsApi.related(asin!),
    enabled: !!asin && isApiReachable(),
    staleTime: 300_000,
    retry: 0,
  });
}
