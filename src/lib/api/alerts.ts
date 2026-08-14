import { request } from './client';

interface CreateAlertInput {
  email: string;
  canonical_product_id?: string;
  search_query?: string;
  query_dimensions?: Record<string, unknown>;
  /**
   * Optional price threshold in EUR. When present, the alert is a
   * price-watch ("tell me when total ≤ N"). When omitted, it's a
   * back-in-stock alert.
   */
  priceThreshold?: number;
}

interface CreateAlertResponse {
  success: boolean;
  alertId?: string;
  unsubscribeToken?: string;
}

export const alertsApi = {
  create(data: CreateAlertInput): Promise<CreateAlertResponse> {
    return request<CreateAlertResponse>('/api/alerts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};
