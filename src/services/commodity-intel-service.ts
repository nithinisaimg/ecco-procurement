import { apiClient } from './api-client';

export interface CommoditySourceRecord {
  source_key: string;
  source_name: string;
  adapter_type: string;
  base_url: string | null;
  access_mode: string;
  is_automated: boolean;
  supported_frequencies: string[];
  default_frequency: string;
  requires_env_key: string | null;
  last_status: string;
  last_checked_at: string | null;
  last_message: string | null;
  mapped_material_count: number;
  total_mapped_spend: number;
  notes: string | null;
  records_imported?: number;
  last_successful_sync_at?: string | null;
  last_attempted_sync_at?: string | null;
  current_ingestion_method?: string;
  status_classification?: string;
  last_error?: string | null;
  alternative_benchmarks?: string[];
}

export interface CommoditySeriesCatalogItem {
  commodity_key: string;
  commodity_name: string;
  source_key: string;
  series_code: string;
  native_frequency: string;
  supported_frequencies: string[];
  default_unit: string;
  currency: string;
  is_automated: boolean;
  mapped_material_count: number;
  mapped_spend: number;
  notes: string;
  stored_series: Array<{
    frequency: string;
    obs_count: number;
    min_date: string;
    max_date: string;
  }>;
}

export interface CommodityMappingRow {
  mapping_id: number;
  batch_id: number;
  raw_row_id: number;
  material_key: string;
  material_id: string | null;
  has_missing_material_id: boolean;
  material_group_raw: string | null;
  material_group_code: string | null;
  material_group_name: string | null;
  supplier_raw: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  ranking: number | null;
  material_description: string | null;
  material_content: string | null;
  commodities_composition: string | null;
  index_reference: string | null;
  category_manager: string | null;
  comments: string | null;
  website_raw: string | null;
  website_url: string | null;
  source_key: string;
  commodity_to_use: string | null;
  normalized_commodity_name: string | null;
  commodity_series_key: string | null;
  spend_amount: number | null;
  spend_pct: number | null;
  summary_callout_label: string | null;
  summary_callout_spend: number | null;
  summary_callout_pct: number | null;
  is_top_100: boolean;
  is_discontinued: boolean;
  dq_flags: string[];
  created_at: string | null;
}

export interface CommodityMappingDetailResponse {
  normalized: CommodityMappingRow;
  raw_trace: {
    raw_row_id: number;
    csv_row_number: number;
    raw_payload: Record<string, string>;
    imported_at: string;
  } | null;
  source: CommoditySourceRecord | null;
  latest_retrieval: RetrievalJobItem | null;
  price_history: Array<{
    observation_date: string;
    period_label: string;
    frequency: string;
    original_value: number;
    original_unit: string;
    normalized_value: number;
    normalized_unit: string;
    source_url: string;
  }>;
}

export interface CommodityOverviewResponse {
  kpis: {
    total_materials: number;
    total_spend: number;
    top100_count: number;
    top100_spend: number;
    automated_materials: number;
    automated_spend: number;
    total_price_observations: number;
    tracked_series_count: number;
    price_min_date: string | null;
    price_max_date: string | null;
    kb_documents_count: number;
  };
  import_audit: {
    batch_id: number;
    filename: string;
    encoding_used: string;
    raw_rows_loaded: number;
    normalized_rows_loaded: number;
    blank_rows_skipped: number;
    imported_at: string;
    validation_report: Record<string, any>;
  } | null;
  sources: CommoditySourceRecord[];
  latest_job: {
    job_id: string;
    status: string;
    current_stage: string;
    created_at: string;
    finished_at: string | null;
    records_fetched: number;
    records_inserted: number;
  } | null;
  filters: {
    commodities: Array<{ value: string; label: string; count: number }>;
    material_groups: string[];
    category_managers: string[];
    suppliers: string[];
  };
}

export interface RetrievalJobItem {
  item_id: number;
  job_id: string;
  commodity_key: string;
  commodity_name: string;
  source_key: string;
  status: string;
  stage: string;
  records_fetched: number;
  records_inserted: number;
  records_updated: number;
  records_skipped: number;
  actual_frequency: string | null;
  date_range_actual: string | null;
  error_detail: string | null;
  updated_at: string;
}

export interface RetrievalJob {
  job_id: string;
  requested_scope: string;
  requested_commodities: string[];
  requested_sources: string[];
  frequency: string;
  date_from: string | null;
  date_to: string | null;
  status: string;
  current_stage: string;
  total_items: number;
  completed_items: number;
  records_fetched: number;
  records_inserted: number;
  records_updated: number;
  records_skipped: number;
  error_message: string | null;
  agent_trace: Array<{
    timestamp: string;
    node: string;
    commodity_key: string | null;
    stage: string;
    message: string;
  }>;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  items: RetrievalJobItem[];
}

export interface CommodityPriceSummary {
  commodity_key: string;
  commodity_name: string;
  source_key: string;
  series_code: string;
  frequency: string;
  unit: string;
  currency: string;
  latest_date: string;
  latest_value: number;
  original_latest_value: number;
  original_unit: string;
  mom_change_pct: number | null;
  yoy_change_pct: number | null;
  period_min: number;
  period_max: number;
  volatility_cv_pct: number;
  observations_count: number;
  first_date: string;
  source_url: string;
  last_retrieved_at: string;
}

export interface CommodityPricesResponse {
  series_meta: Array<{
    series_id: string;
    commodity_key: string;
    commodity_name: string;
    source_key: string;
    frequency: string;
    unit: string;
    base_date: string;
    latest_date: string;
    latest_value: number;
    count: number;
  }>;
  timeline: Array<Record<string, any>>;
  observations: Array<{
    price_id: number;
    source_key: string;
    commodity_key: string;
    commodity_name: string;
    series_code: string;
    frequency: string;
    observation_date: string;
    period_label: string;
    original_value: number;
    original_unit: string;
    normalized_value: number;
    normalized_unit: string;
    rebased_index_100: number;
    source_url: string;
  }>;
}

export interface RagQueryResponse {
  question: string;
  answer: string;
  synthesis_mode: string;
  citations: Array<{
    doc_id: string;
    doc_type: string;
    title: string;
    source_key: string | null;
    commodity_key: string | null;
    observation_date: string | null;
    score: number;
    snippet: string;
  }>;
  structured_evidence_keys: string[];
  retrieved_series_count: number;
  confidence_score?: number;
  confidence_label?: string;
  sufficient_evidence?: boolean;
  filters_applied?: {
    source_key?: string | null;
    doc_type?: string | null;
    date_from?: string | null;
    date_to?: string | null;
  };
}

export interface RagEvaluationResponse {
  evaluated_cases: number;
  metrics: {
    intent_accuracy_pct: number;
    precision_at_5_pct?: number;
    recall_at_5_pct: number;
    mrr: number;
    citation_grounding_pct: number;
    numerical_fidelity_pct: number;
    hallucination_guard_pass_rate_pct: number;
  };
  query_telemetry?: {
    total_logged_queries: number;
    unanswered_or_insufficient_count: number;
    recent_unanswered: Array<{
      question: string;
      intent: string;
      confidence_score: number;
      failed_reason: string | null;
      created_at: string;
    }>;
  };
  architecture_assessment: {
    current_stack: string;
    transactional_isolation: string;
    pgvector_evaluation: {
      installed: boolean;
      recommended_now: boolean;
      reason: string;
    };
  };
  cases: Array<{
    case_id: string;
    question: string;
    intent_detected: string;
    intent_matched: boolean;
    retrieval_hit_rank: number | null;
    citation_grounded: boolean;
    numerical_and_fact_faithful: boolean;
    hallucination_guard_ok: boolean;
    top_citation_title: string | null;
  }>;
  evaluated_at: string;
}

const BASE = '/api/v1/commodity-intel';

const buildQuery = (params: Record<string, string | number | boolean | undefined>) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  });
  const s = qs.toString();
  return s ? `?${s}` : '';
};

const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> })?.env?.VITE_API_BASE_URL ||
  'http://127.0.0.1:8000';

export const commodityIntelService = {
  getOverview(signal?: AbortSignal) {
    return apiClient.get<CommodityOverviewResponse>(`${BASE}/overview`, { signal, timeoutMs: 25000 });
  },

  getMappings(
    params: {
      search?: string;
      commodity?: string;
      material_group?: string;
      category_manager?: string;
      supplier?: string;
      source_key?: string;
      top_100_only?: boolean;
      sort_by?: string;
      sort_dir?: string;
      limit?: number;
      offset?: number;
    },
    signal?: AbortSignal
  ) {
    const q = buildQuery(params);
    return apiClient.get<{
      total: number;
      limit: number;
      offset: number;
      items: CommodityMappingRow[];
    }>(`${BASE}/mappings${q}`, { signal, timeoutMs: 15000 });
  },

  getMappingDetail(materialKey: string, signal?: AbortSignal) {
    return apiClient.get<CommodityMappingDetailResponse>(
      `${BASE}/mappings/${encodeURIComponent(materialKey)}`,
      { signal, timeoutMs: 15000 }
    );
  },

  getSources(signal?: AbortSignal) {
    return apiClient.get<{
      sources: CommoditySourceRecord[];
      series_catalog: CommoditySeriesCatalogItem[];
    }>(`${BASE}/sources`, { signal, timeoutMs: 15000 });
  },

  getPricesSummary(signal?: AbortSignal) {
    return apiClient.get<{ summaries: CommodityPriceSummary[] }>(
      `${BASE}/prices/summary`,
      { signal, timeoutMs: 15000 }
    );
  },

  getPrices(
    params: {
      commodity_keys?: string;
      source_key?: string;
      frequency?: string;
      date_from?: string;
      date_to?: string;
    },
    signal?: AbortSignal
  ) {
    const q = buildQuery(params);
    return apiClient.get<CommodityPricesResponse>(`${BASE}/prices${q}`, {
      signal,
      timeoutMs: 20000,
    });
  },

  getExportCsvUrl(params: {
    commodity_keys?: string;
    frequency?: string;
    date_from?: string;
    date_to?: string;
  }) {
    const q = buildQuery(params);
    return `${API_BASE}${BASE}/prices/export${q}`;
  },

  runAgent(body: {
    scope: string;
    commodity_keys?: string[];
    source_keys?: string[];
    include_non_automated?: boolean;
    frequency: 'daily' | 'weekly' | 'monthly';
    date_from?: string | null;
    date_to?: string | null;
  }) {
    return apiClient.post<RetrievalJob>(`${BASE}/agent/run`, body, { timeoutMs: 20000 });
  },

  getAgentJobs(limit = 15, signal?: AbortSignal) {
    return apiClient.get<{ jobs: RetrievalJob[] }>(`${BASE}/agent/jobs?limit=${limit}`, {
      signal,
      timeoutMs: 15000,
    });
  },

  getAgentJobDetail(jobId: string, signal?: AbortSignal) {
    return apiClient.get<RetrievalJob>(`${BASE}/agent/jobs/${encodeURIComponent(jobId)}`, {
      signal,
      timeoutMs: 15000,
    });
  },

  queryRag(
    question: string,
    top_k = 8,
    filters?: { source_key?: string; doc_type?: string }
  ) {
    return apiClient.post<RagQueryResponse>(
      `${BASE}/rag/query`,
      { question, top_k, ...(filters || {}) },
      { timeoutMs: 35000 }
    );
  },

  evaluateRag(signal?: AbortSignal) {
    return apiClient.get<RagEvaluationResponse>(`${BASE}/rag/evaluate`, {
      signal,
      timeoutMs: 30000,
    });
  },

  rebuildKb() {
    return apiClient.post<{ documents_indexed: number; updated_at: string }>(
      `${BASE}/rag/rebuild`,
      {},
      { timeoutMs: 35000 }
    );
  },
};
