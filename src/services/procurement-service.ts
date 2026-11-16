import { apiClient } from './api-client';

export interface AnnualProcurementSummary {
  year: string;
  total_demand: string;
  total_purchases: string;
  total_purchase_spend_eur: string;
  quantity_difference: string;
  purchase_to_demand_ratio_pct: string;
}

export interface MonthlyPurchaseSpend {
  month: string;
  total_spend: string;
  total_quantity: string;
  purchase_records: string;
}

export interface TopSupplier {
  supplier_id: string;
  supplier_name: string;
  total_spend: string;
  total_quantity: string;
  purchase_records: string;
}

export interface ForecastMetric {
  model: string;
  MAE: string;
  RMSE: string;
  WAPE_pct: string;
}

export interface ForecastPredictionPoint {
  month: string;
  actual?: string | number;
  seasonal_naive?: string | number;
  moving_average_3?: string | number;
  holt_winters?: string | number;
}

export interface MonthlyDemandPoint {
  month: string;
  total_demand: string | number;
}

export interface MonthlyDemandComparison {
  month: string;
  demand_quantity: string | number;
  purchase_quantity: string | number;
  purchase_spend?: string | number;
}

export interface ProcurementGapRisk {
  sku_id: string;
  year: string;
  demand_quantity: string;
  purchased_quantity: string;
  purchase_spend_eur: string;
  quantity_difference: string;
  purchase_to_demand_ratio_pct: string;
  gap_percentage: string;
  absolute_gap_percentage: string;
  gap_direction: string;
  review_priority: string;
}

export interface SupplierPerformance {
  supplier_id: string;
  supplier_name: string;
  avg_reliability: string;
  avg_lead_time_days: string;
  min_reliability: string;
  max_lead_time_days: string;
}

export interface ProcurementOverview {
  annual_summary: AnnualProcurementSummary[];
  monthly_spend: MonthlyPurchaseSpend[];
  top_suppliers: TopSupplier[];
  forecast_metrics: ForecastMetric[];
  forecast_predictions?: ForecastPredictionPoint[];
  sku_forecast_metrics: Array<Record<string, string>>;
  sku_forecast_predictions?: Array<Record<string, string>>;
  gap_risk: ProcurementGapRisk[];
  priority_monthly_summary: Array<Record<string, string>>;
  supplier_performance: SupplierPerformance[];
  monthly_demand?: MonthlyDemandPoint[];
  monthly_comparison?: MonthlyDemandComparison[];
  historical_period: string;
  data_type: string;
}

export const procurementService = {
  getOverview: (signal?: AbortSignal): Promise<ProcurementOverview> =>
    apiClient.get<ProcurementOverview>(
      '/api/v1/procurement/overview',
      { signal, timeoutMs: 15000 }
    ),
};
