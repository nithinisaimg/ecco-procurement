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
  vendor_country?: string;
  vendor_tier?: string;
  total_spend: string;
  total_quantity: string;
  total_gr_quantity?: string;
  purchase_records: string;
}

export interface MaterialGroupSpend {
  name: string;
  spend: number;
  percentage: number;
  color: string;
  count: string;
  sku_count: number;
}

export interface TopCatalogMaterialItem {
  materialId: string;
  skuCode: string;
  description: string;
  materialGroup: string;
  baseUom: string;
  totalSpend: number;
  minUnitPrice: number;
  maxUnitPrice: number;
  transactions: number;
}

export interface OverviewKpis {
  total_converted_spend_eur: number;
  eligible_spend_eur: number;
  compliance_pct: number;
  fulfillment_pct: number;
  pending_local_spend_eur: number;
  pending_sku_count: number;
  source_preserved_rows: number;
  dedup_rows: number;
  active_rows: number;
  yoy_spend_change_pct: number;
  total_months: number;
  plant_count: number;
}

export interface ForecastWindowInfo {
  train_period: string;
  train_months: number;
  holdout_period: string;
  holdout_months: number;
  origin_month: string;
  evaluated_skus: number;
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
  material_description?: string;
  material_group_name?: string;
  base_uom?: string;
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
  comparison_basis?: string;
  data_type: string;
  forecast_window?: ForecastWindowInfo;
  kpis?: OverviewKpis;
  material_groups?: MaterialGroupSpend[];
  top_materials?: TopCatalogMaterialItem[];
  top_commodity_volatility?: {
    commodity_name: string;
    index_unit: string;
    avg_price: number;
    std_dev: number;
    cv_pct: number;
  } | null;
  dq_summary?: {
    total_register_issues: number;
  };
  meta?: {
    synthetic: boolean;
    provenance: string;
    disclaimer: string;
    period_start: string;
    period_end: string;
    sku_count: number;
    vendor_count: number;
    commodity_count: number;
    plant_count: number;
  };
}

export type ProcurementOverviewSummary = Omit<
  ProcurementOverview,
  'sku_forecast_metrics' | 'sku_forecast_predictions' | 'gap_risk' | 'priority_monthly_summary' | 'supplier_performance' | 'monthly_demand' | 'monthly_comparison' | 'top_suppliers'
>;

export interface PurchaseComparisonResponse {
  annual_summary: AnnualProcurementSummary[];
  monthly_comparison?: MonthlyDemandComparison[];
  monthly_spend: MonthlyPurchaseSpend[];
}

export const procurementService = {
  getOverview: (signal?: AbortSignal): Promise<ProcurementOverview> =>
    apiClient.get<ProcurementOverview>(
      '/api/v1/procurement/overview',
      { signal, timeoutMs: 15000 }
    ),

  getOverviewSummary: (signal?: AbortSignal): Promise<ProcurementOverviewSummary> =>
    apiClient.get<ProcurementOverviewSummary>(
      '/api/v1/procurement/overview-summary',
      { signal, timeoutMs: 15000 }
    ),

  getGapRisk: (signal?: AbortSignal): Promise<{ gap_risk: ProcurementGapRisk[] }> =>
    apiClient.get<{ gap_risk: ProcurementGapRisk[] }>(
      '/api/v1/procurement/gap-risk',
      { signal, timeoutMs: 15000 }
    ),

  getSkuForecastMetrics: (
    signal?: AbortSignal
  ): Promise<{ sku_forecast_metrics: Array<Record<string, string>> }> =>
    apiClient.get<{ sku_forecast_metrics: Array<Record<string, string>> }>(
      '/api/v1/procurement/sku-forecast-metrics',
      { signal, timeoutMs: 15000 }
    ),

  getTopSuppliers: (signal?: AbortSignal): Promise<{ top_suppliers: TopSupplier[] }> =>
    apiClient.get<{ top_suppliers: TopSupplier[] }>(
      '/api/v1/procurement/top-suppliers',
      { signal, timeoutMs: 15000 }
    ),

  getPurchaseComparison: (signal?: AbortSignal): Promise<PurchaseComparisonResponse> =>
    apiClient.get<PurchaseComparisonResponse>(
      '/api/v1/procurement/purchase-comparison',
      { signal, timeoutMs: 15000 }
    ),
};
