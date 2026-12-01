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

export interface ForecastPredictionPoint {
  month: string;
  actual?: number | string;
  seasonal_naive?: number | string;
  moving_average_3?: number | string;
  holt_winters?: number | string;
}

export interface SkuForecastPrediction {
  sku_id: number | string;
  month: string;
  actual?: number | string;
  seasonal_naive?: number | string;
  holt_winters?: number | string;
}

export interface MonthlyDemandPoint {
  month: string;
  total_demand: number | string;
}

export interface ForecastAnalytics {
  forecast_metrics: ForecastMetric[];
  forecast_predictions?: ForecastPredictionPoint[];
  sku_forecast_metrics: SkuForecastMetric[];
  sku_forecast_predictions?: SkuForecastPrediction[];
  monthly_demand?: MonthlyDemandPoint[];
  historical_period: string;
  data_type: string;
  forecast_window?: {
    train_period: string;
    train_months: number;
    holdout_period: string;
    holdout_months: number;
    origin_month: string;
    evaluated_skus: number;
  };
  meta?: {
    synthetic: boolean;
    provenance: string;
    disclaimer: string;
    sku_count: number;
  };
}

export const forecastService = {
  getForecastAnalytics: async (
    signal?: AbortSignal
  ): Promise<ForecastAnalytics> => {
    return apiClient.get<ForecastAnalytics>(
      '/api/v1/procurement/overview',
      { signal, timeoutMs: 30000 }
    );
  },

  getSkuForecast: async (
    skuId: string,
    signal?: AbortSignal
  ): Promise<{ sku_id: string; metrics: SkuForecastMetric[]; predictions: SkuForecastPrediction[] }> => {
    return apiClient.get<{ sku_id: string; metrics: SkuForecastMetric[]; predictions: SkuForecastPrediction[] }>(
      `/api/v1/procurement/sku-forecast/${encodeURIComponent(skuId)}`,
      { signal, timeoutMs: 30000 }
    );
  },

  getForecastPredictions: async (
    signal?: AbortSignal
  ): Promise<{ report: string; rows: ForecastPredictionPoint[] }> => {
    return apiClient.get<{ report: string; rows: ForecastPredictionPoint[] }>(
      '/api/v1/procurement/reports/demand_forecast_predictions?limit=50',
      { signal }
    );
  },

  getMonthlyDemand: async (
    signal?: AbortSignal
  ): Promise<{ report: string; rows: MonthlyDemandPoint[] }> => {
    return apiClient.get<{ report: string; rows: MonthlyDemandPoint[] }>(
      '/api/v1/procurement/reports/monthly_demand?limit=120',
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
