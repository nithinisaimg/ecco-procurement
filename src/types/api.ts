
/**
 * ECCO Shoes — Raw Material Forecasting & Procurement Optimization
 *
 * API types and endpoint registry.
 *
 * Implemented endpoints must match backend/main.py.
 * Candidate endpoints are reserved for future backend functionality.
 */

export const API_ENDPOINTS = {
  // ============================================================
  // IMPLEMENTED FASTAPI ENDPOINTS
  // ============================================================

  HEALTH: '/api/v1/health',
  DASHBOARD: '/api/dashboard/summary',
  SKUS: '/api/skus',
  SUPPLIERS: '/api/suppliers',
  PURCHASES: '/api/purchases',
  DEMAND: '/api/demand',

  // ============================================================
  // CANDIDATE ENDPOINTS
  // Do not call these until they are implemented in FastAPI.
  // ============================================================

  COMMODITIES: '/api/commodities',
  COMMODITY_BY_ID: (id: string | number) => `/api/commodities/${id}`,
  COMMODITY_PRICES: (id: string | number) =>
    `/api/commodities/${id}/prices`,
  COMMODITY_MARKET_INDICATORS: '/api/commodities/market-indicators',

  SKU_BY_ID: (id: string | number) => `/api/skus/${id}`,
  SKU_COMMODITIES: (id: string | number) => `/api/skus/${id}/commodities`,

  SUPPLIER_BY_ID: (id: string | number) => `/api/suppliers/${id}`,

  PURCHASE_BY_ID: (id: string | number) => `/api/purchases/${id}`,

  FORECASTS: '/api/forecasts',
  FORECAST_BY_ID: (id: string | number) => `/api/forecasts/${id}`,

  RECOMMENDATIONS: '/api/recommendations',
  RECOMMENDATION_BY_ID: (id: string | number) =>
    `/api/recommendations/${id}`,
  RECOMMENDATION_STATUS: (id: string | number) =>
    `/api/recommendations/${id}/status`,
} as const;

// ============================================================
// API ERROR TYPES
// ============================================================

export type ApiErrorKind =
  | 'network_failure'
  | 'timeout'
  | 'aborted'
  | 'endpoint_unavailable'
  | 'server_error'
  | 'database_disconnected'
  | 'invalid_response';

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  total_pages?: number;
}

export interface ApiError {
  status: number;
  statusText: string;
  message: string;
  endpoint: string;
  kind?: ApiErrorKind;
  details?: unknown;
}

// ============================================================
// HEALTH CHECK
// ============================================================

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'offline' | string;
  database: {
    connected: boolean;
    dialect: string;
    pool_active: number;
    pool_idle: number;
  };
  scheduler: {
    active: boolean;
    active_workers: number;
  };
  version?: string;
  timestamp?: string;
}

// ============================================================
// DASHBOARD
// ============================================================

export interface DashboardSummary {
  total_commodities?: number | null;
  total_skus?: number | null;
  total_suppliers?: number | null;
  total_active_pos?: number | null;
  pending_recommendations_count?: number | null;
  high_risk_commodities_count?: number | null;
  recent_market_alerts?: MarketIndicator[] | null;
  health?: HealthStatus | null;
}

// ============================================================
// COMMODITIES / RAW MATERIALS
// Candidate model until a commodities endpoint is implemented.
// ============================================================

export interface Commodity {
  id: string | number;
  code: string;
  name: string;
  category: string;
  unit_of_measure: string;
  current_price?: number | null;
  currency?: string | null;
  risk_level?: 'low' | 'medium' | 'high' | 'critical' | null;
  lead_time_days?: number | null;
  updated_at?: string | null;
}

// ============================================================
// COMMODITY PRICE HISTORY
// ============================================================

export interface CommodityPriceHistory {
  id: string | number;
  commodity_id: string | number;
  date: string;
  price: number;
  volume?: number | null;
  currency?: string | null;
}

// ============================================================
// MARKET RISK INDICATORS
// ============================================================

export interface MarketIndicator {
  id: string | number;
  name: string;
  category: string;
  value: number;
  unit?: string | null;
  change_pct?: number | null;
  risk_score?: number | null;
  recorded_at: string;
}

// ============================================================
// SKU CATALOG
// ============================================================

export interface SKU {
  id: string | number;
  sku_code: string;
  name: string;
  category: string;
  collection?: string | null;
  unit_cost?: number | null;
  currency?: string | null;
  target_stock?: number | null;
  current_inventory?: number | null;
  created_at?: string | null;
}

// ============================================================
// SKU BILL OF MATERIALS
// ============================================================

export interface SKUCommodityMapping {
  id: string | number;
  sku_id: string | number;
  commodity_id: string | number;
  commodity_name?: string | null;
  commodity_code?: string | null;
  quantity_required: number;
  unit: string;
}

// ============================================================
// SUPPLIERS
// ============================================================

export interface Supplier {
  id: string | number;
  code: string;
  name: string;
  country: string;
  tier: 'Tier 1' | 'Tier 2' | 'Tier 3' | string;
  rating?: number | null;
  on_time_delivery_rate?: number | null;
  avg_lead_time_days?: number | null;
  quality_score?: number | null;
  esg_compliance_score?: number | null;
  status:
  | 'preferred'
  | 'approved'
  | 'under_review'
  | 'inactive'
  | string;
  contact_email?: string | null;
}

// ============================================================
// PURCHASE RECORDS
//
// Backend endpoint: GET /api/purchases
//
// These are historical purchase transactions from PostgreSQL,
// not active purchase orders.
//
// HPO references are generated by the backend for display.
// They are not original purchase order numbers.
//
// Expected delivery dates and workflow statuses are not
// available in the historical purchase dataset.
// ============================================================

export interface PurchaseOrder {
  id: string | number;

  // Generated historical reference, e.g. HPO-000240.
  po_number: string;

  supplier_id: string | number;
  supplier_name?: string | null;

  // The backend maps SKU information into these fields.
  commodity_id?: string | number | null;
  commodity_name?: string | null;

  quantity: number;
  unit: string;

  unit_price: number;
  total_amount: number;
  currency: string;

  // Original historical purchase date.
  order_date: string;

  // Not available in the historical dataset.
  expected_delivery_date?: string | null;

  // Historical transactions do not have active PO workflow states.
  status: 'historical';
}

// ============================================================
// DEMAND DATA
// The exact fields should be verified against /api/demand.
// ============================================================

export interface DemandRecord {
  id?: string | number;
  sku_id?: string | number | null;
  sku_code?: string | null;
  date?: string | null;
  demand?: number | null;
  quantity?: number | null;
  actual_demand?: number | null;
  forecast_demand?: number | null;
  [key: string]: unknown;
}

// ============================================================
// FORECASTS
// Candidate types until a forecasting endpoint is implemented.
// ============================================================

export interface ForecastPoint {
  date: string;
  predicted_value: number;
  lower_bound?: number | null;
  upper_bound?: number | null;
  actual_value?: number | null;
}

export interface Forecast {
  id: string | number;
  model_name: string;
  commodity_id?: string | number | null;
  commodity_name?: string | null;
  sku_id?: string | number | null;
  sku_code?: string | null;
  horizon_days: number;
  generated_at: string;
  mean_absolute_error?: number | null;
  confidence_interval?: number | null;
  points?: ForecastPoint[];
}

// ============================================================
// PROCUREMENT RECOMMENDATIONS
// Candidate types until a recommendations endpoint is implemented.
// ============================================================

export interface Recommendation {
  id: string | number;
  recommendation_type:
  | 'bulk_order'
  | 'dual_sourcing'
  | 'buffer_stock'
  | 'price_hedge'
  | 'supplier_shift'
  | string;
  priority: 'critical' | 'high' | 'medium' | 'low' | string;
  target_type: 'commodity' | 'sku' | 'supplier' | string;
  target_name: string;
  title: string;
  description: string;
  expected_cost_impact?: number | null;
  status:
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'applied'
  | string;
  created_at: string;
}
