import { apiClient } from './api-client';

export interface SyntheticMeta {
  synthetic: boolean;
  provenance: string;
  disclaimer: string;
  period_start: string;
  period_end: string;
  total_months: number;
  sku_count: number;
  vendor_count: number;
  plant_count: number;
  commodity_count: number;
  row_counts: Record<string, number>;
}

export interface SyntheticProcurementMonthly {
  month: string;
  total_spend_eur: number;
  total_po_qty: number;
  total_gr_qty: number;
  active_materials: number;
  active_vendors: number;
  line_count: number;
}

export interface SyntheticPlant {
  plant_id: string;
  plant_name: string;
  country_code: string;
  region: string;
  total_spend_eur: number;
  total_po_qty: number;
  vendor_count: number;
  material_count: number;
}

export interface SyntheticVendorPerformance {
  vendor_id: string;
  vendor_name: string;
  country_code: string;
  tier: string;
  avg_on_time_delivery_pct: number;
  avg_defect_rate_pct: number;
  avg_lead_days: number;
  total_delivery_lines: number;
}

export interface SyntheticCommodity {
  commodity_id: string;
  commodity_code: string;
  commodity_name: string;
  category: string;
  unit: string;
  latest_index_value: number;
  latest_month: string;
}

export interface DQIssueSummary {
  issue_code: string;
  issue_name: string;
  severity: string;
  target_table: string;
  target_column: string;
  occurrence_count: number;
}

export interface DQSampleIssue {
  record_id: string;
  issue_code: string;
  issue_name: string;
  severity: string;
  target_table: string;
  description: string;
  suggested_remediation: string;
}

export interface SyntheticDataQuality {
  total_issues_in_register: number;
  disclaimer: string;
  by_code: DQIssueSummary[];
  sample_issues: DQSampleIssue[];
}

export const syntheticService = {
  getMeta: async (signal?: AbortSignal): Promise<SyntheticMeta> => {
    return apiClient.get<SyntheticMeta>('/api/v1/synthetic/meta', { signal });
  },

  getProcurementMonthly: async (
    year?: number,
    plantId?: string,
    signal?: AbortSignal
  ): Promise<{ data: SyntheticProcurementMonthly[] }> => {
    const params = new URLSearchParams();
    if (year) params.append('year', year.toString());
    if (plantId) params.append('plant_id', plantId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return apiClient.get<{ data: SyntheticProcurementMonthly[] }>(
      `/api/v1/synthetic/procurement-monthly${query}`,
      { signal }
    );
  },

  getPlants: async (
    signal?: AbortSignal
  ): Promise<{ data: SyntheticPlant[] }> => {
    return apiClient.get<{ data: SyntheticPlant[] }>(
      '/api/v1/synthetic/plants',
      { signal }
    );
  },

  getVendorPerformance: async (
    limit: number = 25,
    signal?: AbortSignal
  ): Promise<{ data: SyntheticVendorPerformance[] }> => {
    return apiClient.get<{ data: SyntheticVendorPerformance[] }>(
      `/api/v1/synthetic/vendors-performance?limit=${limit}`,
      { signal }
    );
  },

  getCommodities: async (
    signal?: AbortSignal
  ): Promise<{ data: SyntheticCommodity[] }> => {
    return apiClient.get<{ data: SyntheticCommodity[] }>(
      '/api/v1/synthetic/commodities',
      { signal }
    );
  },

  getDataQuality: async (
    signal?: AbortSignal
  ): Promise<SyntheticDataQuality> => {
    return apiClient.get<SyntheticDataQuality>(
      '/api/v1/synthetic/data-quality',
      { signal }
    );
  },
};
