import { apiClient } from './api-client';

export interface ForecastingTaskSpec {
  task_name: string;
  label: string;
  unit: string;
  source: string;
  target_col: string;
}

export interface ForecastingEntitySpec {
  entity_key: string;
  label: string;
  category: string;
}

export interface ForecastingModelSpec {
  model: string;
  label: string;
  family: string;
  supports_intervals: boolean;
  supports_shap: boolean;
  suited_for: string;
}

export interface FeatureSpec {
  name: string;
  definition: string;
  min_lag: string;
  category: string;
}

export interface FoundationAssessment {
  supported_now: boolean;
  tier: string;
  reason: string;
  recommendation: string;
}

export interface ForecastingCatalogResponse {
  tasks: ForecastingTaskSpec[];
  entities: {
    procurement: ForecastingEntitySpec[];
    commodity_price: ForecastingEntitySpec[];
  };
  models: ForecastingModelSpec[];
  feature_catalog: FeatureSpec[];
  foundation_and_dl_assessment: Record<string, FoundationAssessment>;
  mlflow_tracking_uri: string;
}

export interface ForecastMetricsDetail {
  n: number;
  MAE: number | null;
  RMSE: number | null;
  WAPE_pct: number | null;
  MAPE_zero_safe_pct: number | null;
  sMAPE_pct: number | null;
  MASE: number | null;
  bias_pct: number | null;
  PICP_80_pct: number | null;
  PICP_95_pct: number | null;
  Winkler_80: number | null;
}

export interface ShapGlobalImportance {
  feature: string;
  category: string;
  definition: string;
  min_lag: string;
  mean_abs_shap: number;
  mean_signed_shap: number;
  importance_share_pct: number;
  direction: string;
}

export interface ModelExplanation {
  model_name: string;
  model_family: string;
  explainability_supported: boolean;
  method: string;
  base_value?: number;
  message?: string;
  global_importance: ShapGlobalImportance[];
  local_explanations: Array<{
    month: string;
    predicted_value: number;
    base_value: number;
    top_drivers: Array<{
      feature: string;
      feature_value: number;
      shap_impact: number;
      direction: string;
    }>;
  }>;
}

export interface CandidateEvaluationRow {
  model: string;
  label: string;
  model_family: string;
  metrics: ForecastMetricsDetail;
  interval_method: string;
  hyperparameters: Record<string, unknown>;
  horizon_metrics: Array<{
    horizon_step: number;
    month: string;
    actual: number;
    forecast: number;
    abs_error: number;
    pct_error: number | null;
  }>;
  explainability: ModelExplanation;
  notes?: string | null;
}

export interface WalkForwardRankingRow {
  model: string;
  label: string;
  model_family: string;
  summary: {
    folds: number;
    MAE: number | null;
    RMSE: number | null;
    WAPE_pct: number | null;
    WAPE_std_pct: number | null;
    stability_cv_pct: number | null;
    MASE: number | null;
    bias_pct: number | null;
    PICP_80_pct: number | null;
  };
  folds: Array<{
    fold: number;
    train_end: string;
    eval_window: string;
    WAPE_pct: number | null;
    MAE: number | null;
    RMSE: number | null;
  }>;
}

export interface EvaluateTaskResponse {
  task_name: string;
  entity_key: string;
  demand_regime: {
    regime: string;
    adi: number | null;
    cv2: number | null;
    zero_pct: number;
    nonzero_months?: number;
    total_months?: number;
  };
  history_months: number;
  history_period: string;
  holdout_train_period: string;
  holdout_eval_period: string;
  holdout_months_count: number;
  walk_forward_folds_count: number;
  walk_forward_horizon_months: number;
  elapsed_seconds: number;
  history_tail: Array<{ month: string; actual: number }>;
  holdout_predictions: Array<Record<string, number | string>>;
  holdout_ranking: CandidateEvaluationRow[];
  walk_forward_ranking: WalkForwardRankingRow[];
}

export interface ForecastingEdaResponse {
  task_name: string;
  entity_key: string;
  available: boolean;
  coverage: {
    start_month: string;
    end_month: string;
    observed_months: number;
    expected_calendar_months: number;
    missing_calendar_months: number;
    zero_value_months: number;
    nonzero_pct: number;
  };
  distribution: {
    mean: number | null;
    std: number | null;
    cv: number | null;
    min: number | null;
    p25: number | null;
    median: number | null;
    p75: number | null;
    max: number | null;
    iqr: number | null;
  };
  demand_classification: {
    regime: string;
    adi: number | null;
    cv2: number | null;
    zero_pct: number;
  };
  outliers: {
    count: number;
    items: Array<{
      month: string;
      value: number;
      modified_z: number;
      direction: string;
    }>;
  };
  stationarity: {
    adf: { available: boolean; statistic?: number; p_value?: number | null; stationary?: boolean; reason?: string };
    kpss: { available: boolean; statistic?: number; p_value?: number | null; stationary_around_level?: boolean; reason?: string };
  };
  autocorrelation: {
    confidence_bound_95: number;
    significant_lags: number[];
    lags: Array<{ lag: number; acf: number; pacf: number | null; significant_acf: boolean }>;
  };
  decomposition: {
    trend_strength: number;
    seasonal_strength: number;
    noise_to_variance_ratio: number;
    linear_trend_slope_per_month: number;
    series: Array<{ month: string; actual: number; trend: number | null; seasonal: number | null; residual: number | null }>;
  };
  forecast_readiness: {
    score: number;
    tier: string;
    recommended_models: string[];
    notes: string[];
  };
}

export interface MlopsRegistryResponse {
  mlflow_tracking_uri: string;
  champions: Array<{
    registry_id: number;
    task_name: string;
    entity_key: string;
    model_name: string;
    version: number;
    stage: string;
    mlflow_run_id: string | null;
    mlflow_model_uri: string | null;
    wape_pct: number;
    mase: number | null;
    bias_pct: number | null;
    picp_80: number | null;
    promotion_notes: string | null;
    promoted_at: string | null;
    created_at: string;
  }>;
  registry_versions: Array<{
    registry_id: number;
    task_name: string;
    entity_key: string;
    model_name: string;
    version: number;
    stage: string;
    mlflow_run_id: string | null;
    wape_pct: number;
    mase: number | null;
    bias_pct: number | null;
    picp_80: number | null;
    promotion_notes: string | null;
    created_at: string;
  }>;
  recent_experiments: Array<{
    run_id: string;
    task_name: string;
    entity_key: string;
    model_name: string;
    model_family: string;
    mlflow_run_id: string | null;
    metrics: Record<string, unknown>;
    is_champion: boolean;
    promotion_status: string;
    promotion_reason: string | null;
    created_at: string;
  }>;
}

export interface DriftReportRow {
  id?: number;
  task_name: string;
  entity_key: string;
  reference_window: string;
  current_window: string;
  data_drift_psi: number;
  feature_drift_details: Array<{
    feature: string;
    psi: number;
    ks_statistic: number;
    ks_p_value: number;
    reference_mean: number;
    current_mean: number;
    mean_shift_pct: number;
    status: string;
  }>;
  prediction_drift_pct: number | null;
  error_drift_wape_delta: number | null;
  alert_level: string;
  summary: string;
  checked_at: string;
}

export interface RetrainingJobRow {
  job_id: string;
  trigger_type: string;
  task_name: string;
  status: string;
  candidate_count: number;
  champion_promoted: boolean;
  champion_model: string | null;
  details: {
    entity_key?: string;
    promotion_reason?: string;
    drift_alert?: string;
    elapsed_seconds?: number;
    error?: string;
  };
  created_at: string;
  finished_at: string | null;
}

const BASE = '/api/v1/forecasting';

export const mlopsForecastService = {
  getCatalog(signal?: AbortSignal) {
    return apiClient.get<ForecastingCatalogResponse>(`${BASE}/tasks`, { signal, timeoutMs: 30000 });
  },

  getEda(taskName: string, entityKey: string, signal?: AbortSignal) {
    return apiClient.get<ForecastingEdaResponse>(
      `${BASE}/eda?task_name=${encodeURIComponent(taskName)}&entity_key=${encodeURIComponent(entityKey)}`,
      { signal, timeoutMs: 45000 }
    );
  },

  evaluate(taskName: string, entityKey: string, refresh = false, signal?: AbortSignal) {
    return apiClient.get<EvaluateTaskResponse>(
      `${BASE}/evaluate?task_name=${encodeURIComponent(taskName)}&entity_key=${encodeURIComponent(entityKey)}&refresh=${refresh}`,
      { signal, timeoutMs: 90000 }
    );
  },

  runExperiment(body: { task_name: string; entity_key: string; promote_if_better?: boolean }) {
    return apiClient.post<
      EvaluateTaskResponse & {
        promotion_decision: {
          champion_promoted: boolean;
          active_champion_model: string | null;
          reason: string;
          mlflow_tracking_uri: string;
        };
      }
    >(`${BASE}/experiments/run`, body, { timeoutMs: 90000 });
  },

  getRegistry(taskName?: string, entityKey?: string, signal?: AbortSignal) {
    const q = new URLSearchParams();
    if (taskName) q.set('task_name', taskName);
    if (entityKey) q.set('entity_key', entityKey);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return apiClient.get<MlopsRegistryResponse>(`${BASE}/mlops/registry${qs}`, {
      signal,
      timeoutMs: 30000,
    });
  },

  getDrift(taskName?: string, entityKey?: string, signal?: AbortSignal) {
    const q = new URLSearchParams();
    if (taskName) q.set('task_name', taskName);
    if (entityKey) q.set('entity_key', entityKey);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return apiClient.get<{ reports: DriftReportRow[] }>(`${BASE}/mlops/drift${qs}`, {
      signal,
      timeoutMs: 30000,
    });
  },

  checkDrift(taskName: string, entityKey: string) {
    return apiClient.post<DriftReportRow>(
      `${BASE}/mlops/drift/check`,
      { task_name: taskName, entity_key: entityKey },
      { timeoutMs: 30000 }
    );
  },

  triggerRetrain(taskName: string, entityKey: string, runAsync = false) {
    return apiClient.post<RetrainingJobRow>(
      `${BASE}/mlops/retrain`,
      { task_name: taskName, entity_key: entityKey, trigger_type: 'manual', run_async: runAsync },
      { timeoutMs: 90000 }
    );
  },

  getRetrainJobs(signal?: AbortSignal) {
    return apiClient.get<{ jobs: RetrainingJobRow[] }>(`${BASE}/mlops/retrain/jobs`, {
      signal,
      timeoutMs: 15000,
    });
  },
};
