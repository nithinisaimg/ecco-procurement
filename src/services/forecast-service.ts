
import { apiClient } from './api-client';
import {
  API_ENDPOINTS,
  type Forecast,
  type PaginatedResponse,
} from '../types/api';

export interface ForecastMetric {
  model: string;
  MAE: number | string;
  RMSE: number | string;
  WAPE_pct: number | string;
}

export interface SkuForecastMetric extends ForecastMetric {
  sku_id: number | string;
}

export interface ForecastAnalytics {
  forecast_metrics: ForecastMetric[];
  sku_forecast_metrics: SkuForecastMetric[];
  historical_period: string;
  data_type: string;
}

export const forecastService = {
  getForecastAnalytics: async (
    signal?: AbortSignal
  ): Promise<ForecastAnalytics> => {
    return apiClient.get<ForecastAnalytics>(
      '/api/v1/procurement/overview',
      { signal }
    );
  },

  getForecasts: async (
    params?: {
      commodity_id?: string | number;
      sku_id?: string | number;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ): Promise<PaginatedResponse<Forecast> | Forecast[]> => {
    const query = new URLSearchParams();

    if (params?.commodity_id) {
      query.append('commodity_id', params.commodity_id.toString());
    }

    if (params?.sku_id) {
      query.append('sku_id', params.sku_id.toString());
    }

    if (params?.page) {
      query.append('page', params.page.toString());
    }

    if (params?.limit) {
      query.append('limit', params.limit.toString());
    }

    const queryString = query.toString()
      ? `?${query.toString()}`
      : '';

    return apiClient.get<PaginatedResponse<Forecast> | Forecast[]>(
      `${API_ENDPOINTS.FORECASTS}${queryString}`,
      { signal }
    );
  },

  getForecastById: async (
    id: string | number,
    signal?: AbortSignal
  ): Promise<Forecast> => {
    return apiClient.get<Forecast>(
      API_ENDPOINTS.FORECAST_BY_ID(id),
      { signal }
    );
  },
};
