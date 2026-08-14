import { request } from './client';
import type { Product, ProductCategory } from '@/types/product';
import type { MarketplaceDisplayResponse } from '@/types/marketplaceDisplay';

export interface RelatedProductsResponse {
  asin: string;
  related: Product[];
}

interface ListParams {
  featured?: boolean;
  deals?: boolean;
  deliverable?: boolean;
  category?: ProductCategory;
  limit?: number;
  q?: string;
}

interface IngestInput {
  url?: string;
  asin?: string;
  marketplace?: string;
}

interface RehydrateInput {
  marketplace?: string;
  mode?: 'auto' | 'offers';
  force?: boolean;
  reason?: string;
}

export const productsApi = {
  list(params: ListParams = {}): Promise<Product[]> {
    const qs = new URLSearchParams();
    if (params.featured) qs.set('featured', 'true');
    if (params.deals) qs.set('deals', 'true');
    if (params.deliverable) qs.set('deliverable', 'true');
    if (params.category) qs.set('category', params.category);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.q) qs.set('q', params.q);
    const query = qs.toString();
    return request<Product[]>(`/api/products${query ? `?${query}` : ''}`);
  },

  ingest(input: IngestInput): Promise<Product> {
    return request<Product>('/api/products/ingest', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  get(asin: string): Promise<Product> {
    return request<Product>(`/api/products/${asin}`);
  },

  marketplaceDisplay(asin: string): Promise<MarketplaceDisplayResponse> {
    return request<MarketplaceDisplayResponse>(`/api/products/${asin}/marketplace-display`);
  },

  related(asin: string, limit = 8): Promise<RelatedProductsResponse> {
    return request<RelatedProductsResponse>(`/api/products/${asin}/related?limit=${limit}`);
  },

  rehydrate(asin: string, input: RehydrateInput = {}): Promise<{
    asin: string;
    enqueued: string[];
    mode: string;
    force: boolean;
  }> {
    return request(`/api/products/${asin}/rehydrate`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  create(data: Partial<Product>): Promise<Product> {
    return request<Product>('/api/products', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  update(asin: string, data: Partial<Product>): Promise<Product> {
    return request<Product>(`/api/products/${asin}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  remove(asin: string): Promise<void> {
    return request(`/api/products/${asin}`, { method: 'DELETE' });
  },
};
