import { request } from './client';

export interface DataQualitySummary {
  days: number;
  sinceDay: string;
  totalClicks: number;
  inferredFreeRate: number | null;
  matchRate: number | null;
  /**
   * Aggregated survey response counts across the window. `decisive` is
   * matched + different — the denominator the matchRate is computed
   * against (not_sure is excluded).
   */
  surveyResponses: {
    matched: number;
    different: number;
    not_sure: number;
    decisive: number;
  };
  byMarketplace: Record<'DE' | 'IT' | 'FR' | 'ES', number>;
  cacheAgeAtClick: {
    under_1m: number;
    under_5m: number;
    under_15m: number;
    under_30m: number;
    under_1h: number;
    over_1h: number;
  };
  series: Array<{
    day: string;
    total: number;
    inferredFreeRate: number | null;
    matchRate: number | null;
  }>;
  generatedAt: string;
  cached?: boolean;
}

export interface SurveyResponse {
  ok: boolean;
  recorded: boolean;
}

export type SurveyAnswer = 'matched' | 'different' | 'not_sure';

export interface CatalogStats {
  products: {
    total: number;
    purchasable: number;
    purchasableRate: number | null;
  };
  freshness: {
    newestPriceAt: string | null;
    oldestPriceAt: string | null;
  };
  cron: {
    dailyDeliveryRefreshLastSuccessAt: string | null;
    dailyDeliveryRefreshLastEnqueued: number | null;
    dailyDeliveryRefreshStale: boolean;
  };
  generatedAt: string;
  cached?: boolean;
}

export const dataQualityApi = {
  last30Days(days = 30): Promise<DataQualitySummary> {
    return request<DataQualitySummary>(`/data-quality/last-30-days?days=${days}`);
  },
  catalogStats(): Promise<CatalogStats> {
    return request<CatalogStats>('/data-quality/catalog-stats');
  },
  submitSurvey(clickId: string, response: SurveyAnswer): Promise<SurveyResponse> {
    return request<SurveyResponse>('/data-quality/survey', {
      method: 'POST',
      body: JSON.stringify({ clickId, response }),
    });
  },
};
