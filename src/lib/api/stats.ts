import { request } from './client';

export type StatsTruthSource = 'live' | 'cached' | 'seed' | 'partial' | 'unknown';
export type StatsDeliveryMeaning =
  | 'confirmed_malta_delivery'
  | 'marked_deliverable'
  | 'estimated_delivery'
  | 'mixed'
  | 'unknown';
export type StatsRefreshStatus = 'fresh' | 'stale' | 'unknown';

export interface StatsTruth {
  asinCountSource: StatsTruthSource;
  offerCountSource: StatsTruthSource;
  deliveryCountMeaning: StatsDeliveryMeaning;
  lastRefreshStatus: StatsRefreshStatus;
  lastRefreshAgeSeconds: number | null;
}

export interface StatsResponse {
  asinCount: number;
  cachedQueriesCount: number;
  maltaDeliverableOfferCount: number;
  productsWithDeliverableOffer: number;
  pricesByMarketplace?: Record<string, number>;
  lastRefresh: string | null;
  lastRefreshAgeSeconds: number | null;
  generatedAt: string;
  cached?: boolean;
  statsTruth?: StatsTruth;
  isGrowing?: boolean;
  growthRate?: number;
}

export const statsApi = {
  get(): Promise<StatsResponse> {
    return request<StatsResponse>('/api/stats');
  },
};
