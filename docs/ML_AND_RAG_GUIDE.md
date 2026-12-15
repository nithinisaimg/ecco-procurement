# Forecasting, MLOps & Hybrid RAG Technical Guide

## 1. Forecasting Architecture

### Core 15-Model CPU Engine (`backend/forecasting/models.py`)
Every model is evaluated chronologically without future target leakage (`Train: 2020-01..2025-09`, `Holdout: 2025-10..2026-09`) plus expanding-window Walk-Forward CV:
- **Statistical**: `seasonal_naive`, `moving_average_3`, `simple_exp_smoothing`, `holt_winters`, `arima`, `sarima`, `sarimax`
- **Intermittent Demand (Syntetos-Boylan triggered)**: `croston`, `sba`, `tsb`
- **Machine Learning & CPU Neural**: `ridge_regression`, `random_forest`, `xgboost`, `lightgbm`, `mlp_autoregressor`

### Preview ("Try a Model") vs Formal Validation ("Validate & Compare")
- **Try a Model (`POST /api/v1/forecasting/preview`)**:
  - Runs exploratory single-model holdout forecast (`preview_only: true`, `validated: false`, `alters_champion: false`).
  - Stamped explicitly with an amber warning banner in UI; **never** modifies `holdout_ranking`, MLflow runs, `mlops.experiment_runs`, or `mlops.model_registry`.
- **Optional Deep Learning / Foundation Models (`GET /api/v1/forecasting/optional-models`, `POST /api/v1/forecasting/optional-models/run`)**:
  - `pytorch_lstm` & `pytorch_transformer`: enabled ONLY when `torch` is installed AND history >= 48 months. Routed cleanly to `/optional-models/run` when enabled.
  - `chronos` & `timesfm`: checked via `importlib.util.find_spec`; explicitly marked `Unavailable` when packages/checkpoints are absent rather than faking results.
- **Formal Validation (`GET /api/v1/forecasting/evaluate`, `POST /api/v1/forecasting/evaluate/async`)**:
  - Scores full holdout + multi-fold walk-forward metrics (`WAPE_pct`, `MAE`, `RMSE`, `sMAPE_pct`, `MASE`, `bias_pct`, `PICP_80_pct`, `PICP_95_pct`, `Winkler_80`) + SHAP explainability.

---

## 2. MLOps Lifecycle & Governance (`backend/forecasting/mlops.py`)
- Logs every validated experiment run to **MLflow** (`backend/mlruns/mlflow.db`) and **PostgreSQL** (`mlops.experiment_runs`), including `dataset_version` SHA-256 fingerprint and `features_used` provenance.
- **Quantitative Champion Gate**: Rejects promotion automatically if `WAPE` is non-finite, `MASE >= 1.25`, or `|bias| > 25%`.
- **Safe Retraining**: Failed retraining jobs mark `status='failed'` in `mlops.retraining_jobs` cleanly while preserving the incumbent production champion untouched.
- **PSI + KS Drift Monitoring**: Tracks covariate and prediction drift in `mlops.drift_reports`.

---

## 3. Hybrid Commodity RAG (`backend/commodity_rag.py`)
1. **Indexing (`rebuild_knowledge_base`)**: Indexes curated material mappings, source registry rules (SunSirs anti-bot block, ICIS/IHS credential gate), commodity price trends, and agent job logs into `commodity_intel.kb_documents` with deduplicated `doc_id`s, `tsvector` FTS, and **96-d** TF-IDF/TruncatedSVD unit vectors (`kb_index_meta` tracks active `index_version`, `vector_dim`, `doc_count`, `source_signature`).
2. **Retrieval + RRF**: Combines PostgreSQL `ts_rank_cd` FTS, cosine SVD similarity, and exact lexical keyword coverage via Reciprocal Rank Fusion (`RRF`) + intent-routed read-only SQL queries.
3. **LLM Hardening & Abstention Guard**:
   - Requests use split connect/read timeouts (`httpx.Timeout`) and bounded exponential retries on `429`/`5xx`/transport errors, passing API keys in headers (never query params) with automatic key redaction in logs.
   - Outputs must pass citation/script-injection grounding checks (`_is_llm_answer_grounded`), falling back cleanly to deterministic grounded SQL+KB synthesis if LLM keys are absent or verification fails.
   - Out-of-scope or zero-evidence queries trigger `Insufficient Verified Evidence` (`sufficient_evidence: false`).
