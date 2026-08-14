import { request, API_URL } from './client';
import type { Marketplace } from '@/types/product';

export interface AffiliateConfigDto {
  _id?: string;
  marketplace: Marketplace;
  affiliate_tag: string;
  enabled: boolean;
}

export interface RedirectOptions {
  cacheAgeSeconds?: number;
  /** What the user actually saw when they clicked. Used by the trust loop. */
  seenBasePrice?: number | null;
  seenShippingPrice?: number | null;
  seenTotalPrice?: number | null;
  seenCurrency?: string | null;
  /**
   * Client-generated UUID-ish identifier for the survey loop. Passed
   * through the redirect into clickthrough_observations.clickId so the
   * post-click survey response can find this row. Validated server-side
   * against /^[a-z0-9-]{8,64}$/.
   */
  clickId?: string;
}

export const affiliateApi = {
  getRedirectUrl(
    asin: string,
    marketplace: string,
    options?: RedirectOptions
  ): string {
    const params = new URLSearchParams({ asin, marketplace });
    if (
      options?.cacheAgeSeconds !== undefined &&
      Number.isFinite(options.cacheAgeSeconds) &&
      options.cacheAgeSeconds >= 0
    ) {
      params.set('cacheAge', String(Math.floor(options.cacheAgeSeconds)));
    }
    // Trust-loop snapshot: encode the figures the user trusted at click
    // time. Backend writes this to clickthrough_observations and the
    // daily aggregator compares it against checkout-time prices.
    if (typeof options?.seenBasePrice === 'number') {
      params.set('seenBase', options.seenBasePrice.toFixed(2));
    }
    if (typeof options?.seenShippingPrice === 'number') {
      params.set('seenShip', options.seenShippingPrice.toFixed(2));
    }
    if (typeof options?.seenTotalPrice === 'number') {
      params.set('seenTotal', options.seenTotalPrice.toFixed(2));
    }
    if (options?.seenCurrency) {
      params.set('seenCcy', options.seenCurrency);
    }
    if (options?.clickId && /^[a-z0-9-]{8,64}$/i.test(options.clickId)) {
      params.set('clickId', options.clickId);
    }
    return `${API_URL}/api/affiliate/redirect?${params.toString()}`;
  },

  getConfigs(): Promise<AffiliateConfigDto[]> {
    return request<AffiliateConfigDto[]>('/api/affiliate/configs');
  },

  updateConfig(marketplace: string, data: { affiliate_tag: string; enabled: boolean }): Promise<void> {
    return request(`/api/affiliate/configs/${marketplace}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  invalidateCache(asin: string, marketplace?: string): Promise<void> {
    return request('/api/affiliate/configs/invalidate', {
      method: 'POST',
      body: JSON.stringify({ asin, marketplace }),
    });
  },
};
