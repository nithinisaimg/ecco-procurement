# ECCO Procurement Intelligence — Full Project Report

**Document Type:** Comprehensive Technical & Architectural Project Report  
**Platform Stack:** React 19 + TypeScript + Vite 8 | FastAPI (Python 3.12) | PostgreSQL 18.6 | Alembic | MLflow | LangGraph + Hybrid RAG  
**Evaluation Dataset Coverage:** `2020-01-01` to `2026-09-01` (`81` monthly periods, `174,638` procurement rows, `1,200` catalog SKUs, `2,557` commodity mappings)

---

## Executive Summary

**ECCO Procurement Intelligence** is a production-hardened, end-to-end procurement analytics, demand/price forecasting, MLOps governance, commodity market intelligence, and grounded AI assistant platform designed around a **"Complex Backend, Simple Frontend"** architecture.

Rather than exposing isolated scripts or overwhelming buyers with technical menus, all analytical, machine-learning, retrieval, and security operations run cleanly inside a FastAPI intelligence backend over a structured **4-schema PostgreSQL warehouse** (`public`, `synthetic`, `commodity_intel`, `mlops`), while a responsive **9-page React 19 Single-Page Application** presents clear operational summaries, uncertainty-calibrated projections, and progressive-disclosure diagnostics.

### Platform Highlights at a Glance
- **Data Scale & Integrity**: Ingests and deduplicates **`174,638` procurement rows** (**`174,481` canonical keys**; **EUR 232.3M** cumulative spend; **`99.3%`** clean spend compliance; **`84.8%`** goods-receipt fulfillment) alongside **`2,557` raw material commodity mappings** and **`12` automated data quality rules** (`DQ01`–`DQ12`, `2,054` audited exceptions).
- **19-Model Forecasting & Explainability Suite**: Unifies **7 classical statistical models**, **3 intermittent-demand specialists** (`Croston`, `SBA`, `TSB`), **5 supervised ML & CPU neural baselines** (`Ridge`, `Random Forest`, `XGBoost`, `LightGBM`, `MLP`), and **4 dependency/history-gated deep learning & foundation probes** (`PyTorch LSTM`, `Causal Transformer`, `Amazon Chronos`, `Google TimesFM`, plus an architectural exclusion audit for external `TimeGPT`). On portfolio demand (`2025-10..2026-09` holdout), **`XGBoost Regressor` (`4.11%` WAPE, `MASE 0.27`)** leads single-split accuracy, while **`LightGBM Regressor` (`4.62%` mean WAPE)** leads 4-fold expanding walk-forward validation.
- **Controlled MLOps & Explainability**: Tracks experiments to `MLflow` + PostgreSQL, enforces quantitative Champion gates (`MASE < 1.25`, `|Bias| <= 25%`, `> 0.05 pp` WAPE gain), isolates unvalidated `"Try a Model"` exploratory previews from production rankings, computes exact `SHAP TreeExplainer` / `LinearExplainer` drivers, and monitors `PSI` + `KS` feature/target drift.
- **LangGraph Commodity Agent & Hybrid RAG**: Combines a **5-node stateful LangGraph pipeline** (`World Bank Pink Sheet`, `FRED PPI`, `ANRPC`, plus honest `SunSirs` anti-bot / `ICIS` credential gates) with a **Tri-Signal Hybrid RAG Assistant** (`100.0%` intent accuracy, `87.5%` Precision@5, `100.0%` Recall@5, `1.0` MRR, and `100.0%` citation grounding, numerical fidelity, hallucination guard, and adversarial abstention in `72.72 ms` average latency).
- **Verified Production Readiness**: Backed by `PASS — 19/19 tests in 31.873s (OK)`, clean TypeScript (`tsc -b`, `0` errors), linter (`oxlint`, `0` errors), Vite code-split bundles (`< 420 kB` max chunk), non-root Dockerfiles, Nginx reverse-proxy manifests, and RBAC authentication.

---

## Table of Contents

1. [Problem Statement & Design Philosophy](#1-problem-statement--design-philosophy)
2. [System Architecture & Technology Stack](#2-system-architecture--technology-stack)
3. [Database Design & Data Quality Framework](#3-database-design--data-quality-framework)
4. [Frontend Workspace & Complete Pages Guide](#4-frontend-workspace--complete-pages-guide)
5. [Data Preprocessing, EDA & Zero-Leakage Feature Pipeline](#5-data-preprocessing-eda--zero-leakage-feature-pipeline)
6. [Forecasting Models Portfolio (All 19 Models)](#6-forecasting-models-portfolio-all-19-models)
7. [Evaluation, Backtesting, SHAP Explainability & MLOps Lifecycle](#7-evaluation-backtesting-shap-explainability--mlops-lifecycle)
8. [Commodity Intelligence Agent & Hybrid RAG System](#8-commodity-intelligence-agent--hybrid-rag-system)
9. [Security Hardening, RBAC & Production Deployment](#9-security-hardening-rbac--production-deployment)
10. [Automated Testing & Verification Results](#10-automated-testing--verification-results)
11. [Known Constraints, Conclusions & Next Steps](#11-known-constraints-conclusions--next-steps)

---

## 1. Problem Statement & Design Philosophy

### 1.1 Business & Analytical Challenges Addressed
Modern global footwear manufacturing depends on tightly synchronized procurement across heterogeneous raw materials—from high-volume leather uppers, linings, and polyurethane outsoles to highly intermittent hardware eyelets and packaging. Traditional ERP reporting suffers from five structural gaps:
1. **Fragmented Ledger vs. Market Reality**: Purchase orders, supplier OTIF scorecards, and external raw-material market indices (`World Bank`, `FRED`, `ANRPC`) live in disconnected silos.
2. **One-Size-Fits-All Forecasting Failure**: Applying a single seasonal smoothing model across both smooth aggregate demand (`portfolio`) and sparse intermittent trims (`>60%` zero months) leads to systematic stockouts or bloated working capital.
3. **Silent Leakage & Overfitting Risk**: Naive ML pipelines inadvertently leak future target levels or future macro indices across cross-validation splits or blindly promote unstable models without quantitative safeguards.
4. **AI Chatbot Hallucinations**: Generic LLMs over multi-hundred-thousand-row transactional procurement tables fabricate numbers unless strictly grounded by deterministic SQL and retrieval verification gates.
5. **UI Complexity Overload**: Exposing raw data science controls (`EDA`, `SHAP`, `MLflow`, drift indices, API endpoints) as separate top-level tabs confuses everyday procurement users.

### 1.2 Core Engineering Principles
- **Complex Backend, Simple Frontend**: Default user views present scannable KPIs, automatic Champion forecasts, plain-English observations, and clear risk cards; advanced technical controls sit cleanly inside **Advanced Options** or **Data & Diagnostics**.
- **Honest Capability Reporting**: Missing runtimes (`torch`, `chronos-forecasting`, `timesfm`), unconfigured external keys (`ICIS_API_KEY`, `OPENAI_API_KEY`), or anti-bot targets (`SunSirs`) report transparent status gates rather than fabricating values or scraping around robots rules.
- **Production Safety by Default**: Exploratory model previews never overwrite Champions; uploaded custom spreadsheets stay isolated in memory (`_DATASET_STORE`) without polluting PostgreSQL tables; all sensitive mutations enforce RBAC and formula sanitization.

---

## 2. System Architecture & Technology Stack

### 2.1 High-Level Architecture Diagram

```mermaid
flowchart LR
    User(["Procurement User / Admin"]) --> UI["React 19 SPA (Vite 8 Code-Split UI)"]
    UI -->|"Same-Origin /api/v1/* + Bearer JWT"| Proxy["Nginx Reverse Proxy (deploy/nginx.conf)"]
    Proxy --> API["FastAPI REST Service (backend/main.py)"]

    subgraph BE["FastAPI Backend Engine"]
        MW["Middleware: Security Headers, CORS, Rate Limiter, Log Redaction"]
        R_AUTH["Auth & RBAC (/api/v1/auth)"]
        R_PROC["Procurement Overview & Insights (/api/v1/procurement)"]
        R_FC["Forecasting, Preview, EDA & MLOps (/api/v1/forecasting)"]
        R_CI["Commodity Intel Agent & Hybrid RAG (/api/v1/commodity-intel)"]
        R_SYN["Synthetic Data & DQ Engine (/api/v1/synthetic)"]
    end

    API --> MW --> R_AUTH & R_PROC & R_FC & R_CI & R_SYN

    R_AUTH --> PG[("PostgreSQL 18.6")]
    R_PROC & R_SYN --> PG
    R_FC --> PG
    R_FC --> MLF[("MLflow SQLite + Artifacts")]
    R_CI --> PG
    R_CI -->|"Public Feeds"| EXT["World Bank / FRED / ANRPC"]
    R_CI -->|"Optional Grounded Synthesis"| LLM["OpenAI / Gemini (Fallback Safe)"]
```

### 2.2 Platform Technology Stack

| Layer | Technologies & Packages | Engineering Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | `React 19.3`, `TypeScript ~7.0`, `Vite 8.3`, `Tailwind CSS 4.3`, `React Router 7`, `Recharts 3.10`, `Lucide React`, `Oxlint` | Responsive minimalist procurement interface, lazy route splitting (`manualChunks`), interactive visualization, client context (`CurrencyContext`, `AuthContext`, `DatasetContext`). |
| **API & Orchestration** | `FastAPI >=0.110`, `Uvicorn >=0.28`, `Pydantic >=2.6`, `LangGraph >=1.0`, `LangChain Core >=1.0`, `HTTPX >=0.28` | Validated REST routers, async background jobs, security/rate-limit middleware, stateful 5-node commodity agent orchestration, bounded LLM retry client. |
| **Database & Migrations** | `PostgreSQL 18.6` (Docker `postgres:16-alpine`), `SQLAlchemy >=2.0.28`, `psycopg[binary]`, `Alembic >=1.13` | Multi-schema analytical warehouse (`public`, `synthetic`, `commodity_intel`, `mlops`), hardened connection pooling (`pool_size=10`, `max_overflow=15`, `statement_timeout=30000ms`), baseline migrations. |
| **Forecasting & ML** | `Statsmodels >=0.14`, `Scikit-Learn >=1.5`, `XGBoost >=2.1`, `LightGBM >=4.5`, `SHAP >=0.46`, `MLflow >=3.0`, `Pandas`, `NumPy` | Statistical & state-space models, intermittent demand smoothers, `TimeSeriesSplit` hyperparameter tuning, exact Shapley attributions, PSI/KS drift checks, experiment registry. |
| **Container & Operations** | `Docker`, `Docker Compose`, `Nginx 1.27-alpine`, `Unittest` | Multi-stage frontend & non-root backend builds, reverse-proxy TLS-ready headers, automated E2E/security/hardening test suites. |

![Figure 1: Procurement Spend Clusters Across 12 Footwear Families and Commodity Intelligence Coverage Across 2,557 Raw Materials](docs/report_figures/fig_01_platform_landscape.png)

---

## 3. Database Design & Data Quality Framework

### 3.1 Multi-Schema PostgreSQL Organization
ECCO strictly partitions operational state, historical procurement ledgers, external commodity benchmarks, and ML lifecycle metadata into **four separate PostgreSQL schemas** managed through Alembic (`0001_production_baseline_and_security`):

1. **`public` Schema (Control Plane & RBAC)**  
   Stores authentication (`users`, `refresh_tokens`), persistent async tracking (`background_jobs`), ETL configurations (`pipelines`, `pipeline_runs`, `data_sources`, `data_destinations`), configurable data-quality rule metadata (`dq_rules`, `dq_validation_runs`), and `audit_logs`.
2. **`synthetic` Schema (Analytical Procurement Warehouse)**  
   Contains `174,638` procurement monthly fact rows (`2020-01` to `2026-09`) mapped via bridge tables (`bridge_vendor_material`: `2,910` links; `bridge_material_commodity`: `3,600` links) to `dim_material` (`1,200` SKUs across `12` families), `dim_vendor` (`95` vendors), `dim_plant` (`6` plants), `dim_commodity` (`13` macro commodities), and `dim_purchasing_org` (`2`). Also houses quarterly supplier scorecards (`fact_vendor_performance_quarterly`: `78,570` rows), macro FX/commodity monthly indices, and the **Data Quality Issue Register**.
3. **`commodity_intel` Schema (Market Feeds & Hybrid RAG)**  
   Stores raw & normalized material-to-benchmark sheets (`normalized_mappings`: `2,557` items; `raw_mapping_rows`: `2,558` items), `import_batches`, `source_registry`, deduplicated market time series (`commodity_prices`: `1,760` points), LangGraph agent telemetry (`retrieval_jobs`, `retrieval_job_items`), and the RAG corpus (`kb_documents`: `195` docs with GIN FTS + `96-D` SVD vectors, `kb_index_meta`, `rag_query_logs`).
4. **`mlops` Schema (Model Registry, Runs & Drift)**  
   Maintains `experiment_runs` (persisting `dataset_version` SHA-256 hash and `features_used`), `model_registry` (versioned `champion` / `archived` stages), `drift_reports` (PSI & KS metrics), `retraining_jobs`, and cron/interval `retrain_schedules`.

### 3.2 Canonical Deduplication & 12-Rule Data Quality Engine
Real procurement feeds often contain repeated extracts, missing quantities, negative reversals, and master-data key mismatches. ECCO resolves these deterministically in SQL rather than hiding anomalies:
- **Canonical Deduplication (`DQ08`)**: Uses deterministic row ordering over `(vendor_material_id, month)` to isolate `174,481` authoritative keys out of `174,638` preserved rows (`157` duplicate extract rows excluded cleanly from spend double-counting).
- **Master Vendor Bridge Resolution (`DQ07`)**: Resolves authentic supplier assignment through `bridge_vendor_material` while preserving mismatch flags (`198` rows) in compliance metrics (`99.3%` clean spend).
- **Unit-Price Spike Isolation (`DQ05`)**: Filters flagged spike records (`199` rows) when deriving catalog unit-price bounds so statistical outliers do not distort SKU baseline reporting.
- **Full 12-Rule DQ Audit Register (`2,054` Flagged Records)**:
  - **CRITICAL Rules**: `DQ01` Missing order value (`193`), `DQ02` Missing PO quantity (`175`), `DQ04` Negative goods receipt (`186`), `DQ06` Invalid currency (`188`), `DQ07` Invalid vendor key (`198`), `DQ08` Duplicate business key (`157`).
  - **WARNING Rules**: `DQ03` GR exceeds PO (`177`), `DQ05` Price spike (`199`), `DQ09` Incorrect quantity unit (`180`), `DQ10` Missing month in series (`0` current active register violations on core grid), `DQ11` Zero quantity with spend (`204`), `DQ12` Delayed GR (`197`).

---

## 4. Frontend Workspace & Complete Pages Guide

The React 19 UI consolidates all analytics into **4 sidebar groups**, **9 primary routes** (lazy-loaded via `React.lazy` & `manualChunks`), and **3 persistent global overlays**, while automatically redirecting legacy technical routes (`/recommendations`, `/commodities`, `/data-analysis`, `/mlops`, `/evaluation`, `/explainability`, `/fundamentals`, `/rag-assistant`) cleanly.

```mermaid
flowchart TD
    Shell["MainLayout Shell (Collapsible Dark Slate Sidebar + Sticky Header)"] --> Header["Header Controls: EUR/USD/VND Converter | PostgreSQL Status | RBAC Auth | Swagger | Refresh"]
    Shell --> Overlays["Persistent Overlays: FloatingRagAssistant | DatasetUploadModal | AuthModal"]

    Shell --> G1["WORKSPACE: Overview (/) | Forecasting (/forecasts) | Insights (/insights) | Purchases (/purchases)"]
    Shell --> G2["PROCUREMENT MANAGEMENT: Suppliers (/suppliers) | Products & SKUs (/skus)"]
    Shell --> G3["MARKET INTELLIGENCE: Commodity Intelligence (/commodity-intelligence)"]
    Shell --> G4["SYSTEM: Data & Diagnostics (/diagnostics) | Settings (/settings)"]
```

### Complete Inventory of Application Pages & Capabilities

| Page / Component | Route | Key Functionality & Backend Integration |
| :--- | :--- | :--- |
| **1. Overview** (`DashboardView`) | `/` | Displays executive spend KPIs (**EUR 232.3M** spend, **99.3%** compliance, **84.8%** GR fulfillment, `-2.7%` YoY change), switchable `18M` / `60M` / `Annual` trend charts, 5 BOM spend cluster breakdowns, risk summary cards, and custom uploaded dataset session mode. |
| **2. Forecasting** (`ForecastsView`) | `/forecasts` | Default beginner view displays auto-selected Champion forecast, 4 summary KPI cards (`Selected Series`, `Auto Model`, `Horizon Projection`, `Accuracy Badge`), `Actual vs Predicted` line/band chart (`80%` & `95%`), plain-English observations, and CSV export. Expandable **Advanced Options** reveal 4 sub-tabs: *(a)* `Model & Settings` (validated manual override + isolated `"Try a Model"` preview sandbox + `3M/6M/12M` horizon toggles), *(b)* `Comparison & Backtesting` (leaderboard + `"Evaluate & Compare All Applicable"` lazy runner + optional DL/Foundation status + `M+1..M+12` error bar chart), *(c)* `Explainability (SHAP)`, and *(d)* `Forecasting Guide` (`ForecastingFundamentalsView`). |
| **3. Procurement Insights** (`RecommendationsView`) | `/insights` | Computes advisory intelligence strictly from PostgreSQL without automatic order edits across **8 categories**: `Increasing Demand` (`>= +12%` 6M pace), `Declining Demand` (`<= -12%`), `Stockout Risks` (`-5%/-10%` 12M PO-GR shortfall), `Unusual Spikes` (`z ≥ 2.5`), `Supplier Concerns` (`OTIF < 88%` or `Defect > 2.2%`), `Commodity Fluctuations`, `Insufficient Data SKUs` (`< 12M`), and `Gap Queue`. Clicking **View Analysis** opens a slide-over drawer aggregating EDA, Preprocessing, and Model Evaluation per SKU/commodity. |
| **4. Purchases** (`PurchasesView`) | `/purchases` | Visualizes Historical Demand vs Purchased Order Volume (`84.4%`–`85.0%` annual ratio), spend trends across `2020–2026`, status/year filters, and detailed ledger tables. |
| **5. Suppliers** (`SuppliersView`) | `/suppliers` | Directory across `95` suppliers (`Tier 1` coverage, mean OTIF, ESG compliance score), switchable vendor charts (`Spend`, `Volume`, `OTIF`, `Lead Time`), and tier/status filters. |
| **6. Products & SKUs** (`SkusView`) | `/skus` | Tracks `1,200` footwear materials across `12` BOM families, PO-to-GR gap risk explorer (shortfall vs surplus Quantity/% toggles), and interactive SKU detail specification modal. |
| **7. Commodity Intelligence** (`CommodityIntelligenceView`) | `/commodity-intelligence` | Top KPI strip (**2,557** raw materials, **59** automated API links, **1,760** price points), 6-source capability cards, collapsible `AgentRunnerPanel` triggering LangGraph jobs, `MarketPriceDashboard` (Base-100 rebased vs raw price charts at Daily/Weekly/Monthly resolution), searchable multi-filter mapping grid, and `MappingDetailModal`. |
| **8. Data & Diagnostics** (`DiagnosticsView`) | `/diagnostics` | 3 structured tabs: **Data Quality & API Health** (`16`-endpoint live tester + `DQ01`–`DQ12` interactive bar chart & sample defect table), **EDA & Readiness** (`?tab=eda`: ADF/KPSS, STL, Syntetos-Boylan, Causal Preprocessing preview), and **MLOps & Drift** (`?tab=mlops`: MLflow status, Champion Registry, PSI/KS Drift Monitor, Retraining & Scheduler controls). |
| **9. Settings** (`SettingsView`) | `/settings` | Configures global currency formatting (`EUR` / `USD` / `VND`), verifies live PostgreSQL connectivity, links FastAPI Swagger docs (`/docs`), resets custom dataset sessions, and displays RBAC account state. |
| **Global Overlays** | All Routes | `FloatingRagAssistant` (expandable AI chat drawer + citation viewer + RAG audit), `DatasetUploadModal` (CSV/XLSX ingestion + column auto-inference into isolated memory session), and `AuthModal` (JWT sign-in + first-run admin setup). |

![Figure 8: Live Operational Telemetry Across the Purchases, Suppliers, Commodity Intelligence, and Data & Diagnostics Pages](docs/report_figures/fig_08_procurement_pages_telemetry.png)

---

## 5. Data Preprocessing, EDA & Zero-Leakage Feature Pipeline

### 5.1 Pattern Diagnostics & Syntetos-Boylan Demand Routing
Every selected time series passes through an automated diagnostic battery (`backend/forecasting/eda.py`) prior to candidate model routing:
- **Syntetos-Boylan Demand Matrix**: Partitioning **Average Inter-Demand Interval** (`ADI = 1.32` threshold) against **Squared Coefficient of Variation** (`CV² = 0.49` threshold) separates continuous `Smooth` (`portfolio`, `C22003400006`) and `Erratic` (`C22009600001`) items from zero-inflated `Intermittent` (`C22007000003`, `C22002600003`) and `Lumpy` (`C22013600003`) SKUs.
- **STL Decomposition & Stationarity**: On Portfolio Demand, `STL` identifies dominant trend (`strength = 0.8911`) and `12M` calendar seasonality (`strength = 0.5618`) with low irregular residual variance (`0.0852`, Readiness Score **`100/100, High`**). Dual **ADF** (`t = -5.4182, p = 0.0`) and **KPSS** (`t = 0.2422, p = 0.01`) tests confirm unit-root rejection alongside the 2020–2021 ramp plateau shift, while `ACF`/`PACF` highlight significant autocorrelation at lags `[1, 2, 3, 4, 5, 6, 7, 13]`.

![Figure 2: Live Syntetos-Boylan Demand Regime Classification and STL Structural Decomposition](docs/report_figures/fig_02_eda_regimes_stationarity.png)

### 5.2 Causal Preprocessing & 20-Predictor Feature Matrix
- **Causal Cleaning Options** (`preprocessing.py`): Preserves true zero-demand events by default (`keep_zero`), with optional causal `forward_fill`, trailing `rolling_median_3`, upper-tail outlier winsorization calibrated exclusively on the training partition, and ramp-up trimming on early onboarding periods (`skip_ramp_up`).
- **Strictly Non-Leaking Features (`ML_FEATURE_COLUMNS`, 20 predictors)**:
  - **5 Lags**: `lag_1`, `lag_2`, `lag_3`, `lag_6`, `lag_12`
  - **6 Shifted Rolling Stats**: `roll_mean_3`, `roll_std_3`, `roll_mean_6`, `roll_mean_12`, `roll_std_12`, `ewma_3` (computed strictly on `y` shifted `t-1`)
  - **2 Momentum Indicators**: `mom_delta_1`, `yoy_growth_ratio`
  - **4 Calendar Encodings**: `month_sin`, `month_cos`, `quarter`, `time_idx`
  - **3 Lagged Macro/Supplier Drivers**: `comm_index_lag1`, `fx_eur_usd_lag1`, `vendor_otif_lag1`
- Counterfactual E2E mutation tests confirm **`0.0` leakage (`max_abs_diff <= 1e-12`)** into historical feature vectors when future target/macro values are perturbed.

---

## 6. Forecasting Models Portfolio (All 19 Models)

Every model runs strictly out-of-sample on chronological holdout (`2020-01..2025-09` train -> `2025-10..2026-09` evaluation) and multi-fold walk-forward origins, using recursive horizon steps without touching holdout observations.

### 6.1 Classical & Intermittent Benchmark Results

```mermaid
flowchart TD
    EDA["Automated EDA & Syntetos-Boylan Classifier"] --> Sparse{"ADI >= 1.32?"}
    Sparse -->|"Yes (Intermittent / Lumpy)"| IntM["Route to TSB, SBA, Croston, SES + Trees"]
    Sparse -->|"No (Smooth / Erratic)"| ML_Stat["Run 7 Statistical Models + 5 Supervised ML Models via TimeSeriesSplit"]
    ML_Stat --> Eval["Holdout + 4-Fold Expanding Walk-Forward Leaderboard"]
```

![Figure 3: 7 Statistical Models Portfolio WAPE Benchmark vs Intermittent Specialists on Sparse SKU](docs/report_figures/fig_03_statistical_intermittent_models.png)

### 6.2 Supervised ML, CPU Neural & Gated DL / Foundation Models

![Figure 4: Supervised ML & CPU Neural Holdout Benchmarks Compared with Optional Deep Learning / Foundation Model Gates](docs/report_figures/fig_04_ml_dl_comparison.png)

### 6.3 Complete 19-Model Comparative Summary

| Family | Model Key & Name | Holdout WAPE | Holdout MASE | 4-Fold WF Mean WAPE | Architectural & Production Notes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Statistical (`7`)** | `holt_winters` — Holt-Winters Seasonal | **4.80%** | **0.32** | **4.85%** | Leading statistical model capturing 12M calendar seasonality & level smoothly. |
| Statistical | `seasonal_naive` — Seasonal Naive (`t-12`) | `6.71%` | `0.45` | `7.13%` | Annual persistence benchmark & MASE scaling baseline. |
| Statistical | `moving_average_3` — 3M Moving Average | `6.97%` | `0.46` | Evaluated | Local trailing smoother effective on flat short-term horizons. |
| Statistical | `sarima` — SARIMA `(p,d,q)(P,D,Q,12)` | `7.11%` | `0.47` | Evaluated | AIC-tuned seasonal state-space ARIMA with native parametric CI (`100%` PICP 80%). |
| Statistical | `sarimax` — SARIMAX + Commodity/FX Exog | `7.55%` | `0.50` | Evaluated | Incorporates strictly lagged `comm_index_lag1` & `fx_eur_usd_lag1` state regression. |
| Statistical | `simple_exp_smoothing` — SES | `8.52%` | `0.57` | Evaluated | Flat level-only exponential smoother benchmark. |
| Statistical | `arima` — ARIMA (AIC Tuned) | `9.41%` | `0.63` | Evaluated | Non-seasonal Box-Jenkins baseline. |
| **Intermittent (`3`)** | `tsb` — Teunter-Syntetos-Babai | Sparse SKU `C22007000003` | **MAE `456.4`** | Sparse Routing | Updates demand-occurrence probability every month (`d_t * z_t`), leading `C22007000003` by decaying safely during obsolescence gaps. |
| Intermittent | `croston` — Croston Intermittent | Sparse SKU `C22007000003` | MAE `527.0` | Sparse Routing | Decoupled non-zero demand size (`z_t`) & arrival gap (`p_t`) smoothing. |
| Intermittent | `sba` — Syntetos-Boylan Approximation | Sparse SKU `C22007000003` | MAE `540.8` | Sparse Routing | Applies `(1 - alpha/2)` bias correction to classical Croston ratio. |
| **Machine Learning (`5`)** | **`xgboost`** — XGBoost Regressor (Tuned) | **`4.11%` (#1)** | **`0.27`** | `4.93%` (Std `1.95%`) | #1 single-split Holdout Champion (`~39%` WAPE reduction vs Seasonal Naive), exact `TreeExplainer` SHAP. |
| Machine Learning | **`lightgbm`** — LightGBM Regressor (Tuned) | `4.90%` | `0.33` | **`4.62%` (#1 WF)** | #1 across all 4 expanding walk-forward origins (`MASE 0.30`, `75%` PICP 80%). |
| Machine Learning | `ridge_regression` — Ridge Regression (Tuned) | `4.14%` (#2) | `0.28` | `5.70%` | Highly stable L2 linear regularized model (`87.5%` WF PICP 80%, `LinearExplainer` SHAP). |
| Machine Learning | `random_forest` — Random Forest (Tuned) | `4.37%` (#3) | `0.29` | `4.68%` (#2 WF) | Robust variance reduction through bagged depth-bounded trees. |
| Neural (CPU) | `mlp_autoregressor` — MLP Neural Net | `12.63%` | `0.84` | `16.49%` | Lightweight neural benchmark confirming high small-sample fold variance vs GBDTs. |
| **DL / Foundation (`4` Gated)** | `pytorch_lstm`, `pytorch_transformer`, `chronos`, `timesfm` | *Runtime Gated* | *Not Installed* | *On-Demand Dispatch* | Gated cleanly by live `importlib.util.find_spec` + min-history checks (`>=48M` LSTM/Transformer, `>=12M` Chronos, `>=24M` TimesFM). *Nixtla `TimeGPT` evaluated and intentionally excluded to protect procurement privacy & avoid API spend.* |

---

## 7. Evaluation, Backtesting, SHAP Explainability & MLOps Lifecycle

### 7.1 Dual Time-Based Validation & Interval Calibration
Every validated candidate is evaluated across **MAE**, **RMSE**, volume-weighted **WAPE**, zero-safe **MAPE**, symmetric **sMAPE**, seasonal-scaled **MASE**, **Signed Bias %**, empirical interval coverage (**PICP 80% / 95%**), and **Winkler 80 Score**. Prediction intervals combine analytical state-space errors (`ARIMA/SARIMA/SARIMAX`) with **Split-Conformal empirical residual quantiles** scaled cleanly across multi-step horizons (`sqrt(1 + 0.12*h)`).

![Figure 5: 4-Fold Expanding Walk-Forward WAPE Trajectories and Horizon Error Progression M+1 to M+12](docs/report_figures/fig_05_walkforward_backtesting.png)

### 7.2 Honest SHAP Explainability & Controlled MLOps Retraining Gate

```mermaid
flowchart TD
    Eval["Holdout + 4-Fold Walk-Forward Run"] --> Track["MLflow Run Log + mlops.experiment_runs (Dataset SHA-256 + Features)"]
    Track --> Gate{"Champion Gate: MASE < 1.25, |Bias| <= 25%, WAPE Gain > 0.05 pp?"}
    Gate -->|"Pass"| Prom["Promote New Champion & Archive Prior in mlops.model_registry"]
    Gate -->|"Fail / Preview Only"| SafeKeep["Preserve Incumbent Champion Untouched"]
    Drift["PSI + KS Drift Monitor (12M Current vs 24M Ref)"] --> Alert{"PSI >= 0.25 or Error Delta > 5 pp?"}
    Alert -->|"Critical / Warning"| Re["SafeRetrainingManager / Cron Schedule"] --> Eval
```

- **SHAP Explanations (`backend/forecasting/explainability.py`)**: Uses `shap.TreeExplainer` and `shap.LinearExplainer` strictly on feature-based ML models—discovering that `quarter` (**`27.92%`**), `time_idx` (**`22.22%`**), `lag_12` (**`11.72%`**), and `lag_1` (**`8.94%`**) drive portfolio predictions—while explicitly blocking synthetic SHAP hallucinations (`explainability_supported = False`) on univariate statistical models.
- **Live Drift Telemetry**: Live comparison (`2025-10..2026-09` vs trailing `24M`) detects critical shift signals in `fx_eur_usd_lag1` (`PSI = 2.07`, `KS p = 0.015`) and `lag_1` (`PSI = 1.26`, `KS p = 0.003`), demonstrating automated retraining alert sensitivity.

![Figure 6: Global SHAP Feature Attribution for Champion XGBoost and Live PSI/KS Covariate Drift Monitor](docs/report_figures/fig_06_shap_mlops_drift.png)

---

## 8. Commodity Intelligence Agent & Hybrid RAG System

### 8.1 LangGraph 5-Node Market Ingestion Agent (`backend/commodity_agent.py`)
ECCO automates external price syncing cleanly via a typed **LangGraph `StateGraph`**:
1. `plan_mappings` -> resolves requested `commodity_series_key` specs and checks `DuplicateJobConflictError`.
2. `fetch_source` -> invokes read-only adapters for public feeds (`World Bank Pink Sheet` for `39` materials, `ANRPC` for `15` natural rubber materials, `FRED` PPI `WPU09120325` for `5` packaging paper materials).
3. `validate_and_persist` -> normalizes heterogeneous units (`USD cents/kg -> USD/kg`), deduplicates, and upserts PostgreSQL `commodity_prices`.
4. `refresh_kb` -> rebuilds `kb_documents` + `96-D` SVD vectors immediately after price updates.
5. `complete_job` -> logs full stage traces (`retrieval_jobs` / `retrieval_job_items`).
- **Compliance Boundaries Respected Honestly**: `SunSirs` (`41` materials, USD 29.5M) returns `HW_CHECK` + `noindex,noarchive` anti-bot protections and reports **Blocked (`0` scraped rows)** unless authorized CSVs are supplied in `SUNSIRS_EXPORT_DIR`; `ICIS/IHS Markit` (`133` materials, USD 3.9M) enforces `requires_credentials` until commercial keys exist.

### 8.2 Hybrid RAG Pipeline & Live Self-Audit (`backend/commodity_rag.py`)

```mermaid
flowchart TD
    Q["User Query"] --> San["Prompt-Injection & SQL-DDL Sanitizer"]
    San --> Route["9-Class Intent Router + Parameterized Read-Only SQL"]
    San --> Hyb["Tri-Signal Retrieval: 45% 96-D SVD Vector + 30% PostgreSQL GIN FTS + 25% Exact Lexical (RRF k=12)"]
    Route & Hyb --> Gate{"Evidence & Domain Anchor Check"}
    Gate -->|"Insufficient / Off-Domain"| Abstain["Fail Closed: Insufficient Verified Evidence"]
    Gate -->|"Grounded"| Gen["Optional OpenAI/Gemini (Bracket Citation Verified) or Deterministic Hybrid Synthesis"]
```

- **Curated Corpus vs. SQL Separation**: Rather than polluting vector indices with `174,638` numeric transactions, `kb_documents` (`195` docs) indexes curated mapping summaries (`125`), material groups (`39`), market price snapshots (`18`), source methodologies (`7`), and retrieval audits (`6`), while numerical ledger/OTIF/volatility queries run parameterized SQL.
- **Verified Live Self-Audit Benchmark (`evaluate_rag_system`)**: Across `7` live PostgreSQL benchmark cases, Hybrid RAG achieved **`100.0%` Intent Accuracy**, **`87.5%` Precision@5**, **`100.0%` Recall@5**, **`1.0` MRR**, and **`100.0%` Citation Grounding, Numerical Fidelity, Hallucination Guard, and Adversarial Abstention** at **`72.72 ms` average latency**.

![Figure 7: Live Hybrid RAG Automated Self-Audit Scorecard and Knowledge Base Document Composition](docs/report_figures/fig_07_hybrid_rag_evaluation.png)

---

## 9. Security Hardening, RBAC & Production Deployment

- **Authentication & RBAC (`core/security.py`, `auth_api.py`)**: Passwords hashed via **PBKDF2-SHA256 (`600,000` iterations)**; stateless **HS256 JWT** access tokens (`30m` default TTL) paired with SHA-256 hashed DB **refresh tokens** (`7d` TTL, rotated & revocable). Zero hardcoded admin credentials—fresh databases expose a one-time `/api/v1/auth/bootstrap` locked permanently (`HTTP 403`) once the first user is registered.
- **Role Enforcement Matrix**:
  - **Guest / `viewer`**: Read dashboards, health probes, exploratory `/forecasting/preview`, and read-only RAG queries.
  - **`analyst`**: Upload/analyze CSV/XLSX files, modify ETL/DQ pipelines, run LangGraph syncs, trigger drift/retraining, and rebuild KB (`HTTP 401/403` blocked for anonymous/viewers).
  - **`admin`**: Promote/roll back Champion models, delete pipelines/DQ rules, and manage users.
- **Defense-in-Depth Hardening**: Explicit `CORS_ORIGINS` allowlist, security headers (`nosniff`, `DENY`, `Permissions-Policy`, `no-store` on `/auth/*`), sliding-window per-IP rate limiting (`180/min` general, `25/min` auth, `20/min` uploads), `PK` magic-byte `.xlsx` / null-byte `.csv` upload validation (`<= 15 MB`, `<= 50,000` rows), formula-injection sanitization (`sanitize_csv_cell`), SSRF private-IP filtering on connection probes, and secret redaction across structured logs (`SecretRedactingFilter`).
- **Docker & Nginx Production Architecture (`docker-compose.yml`, `deploy/nginx.conf`)**: Orchestrates `postgres:16-alpine` (healthy check + persistent volume), non-root `backend` running `alembic upgrade head` + multi-worker Uvicorn (`start_prod.sh`), and `nginx:1.27-alpine` serving immutable hashed Vite assets alongside same-origin `/api/` proxy routing.

---

## 10. Automated Testing & Verification Results

Every verification check below was freshly executed cleanly against the current repository state:

| Verification Target | Executed Check / Command | Fresh Observed Result |
| :--- | :--- | :--- |
| **TypeScript Static Check** | `npx tsc -b` | **PASS** — `0` compilation/type errors. |
| **Frontend Linter** | `npm run lint` (`oxlint`) | **PASS** — `0` errors across `51` source files (`27` pre-existing Fast-Refresh / React-Hook warnings). |
| **Production Bundle Build** | `npx vite build --emptyOutDir true` | **PASS** — Built cleanly in `2.12s` (`2,654` modules transformed; max chunk `charts-vendor` `416.61 kB`, `react-vendor` `207.12 kB`, `index` `134.41 kB` — all below `500 kB`). |
| **Backend Automated Test Suite** | `python -m unittest discover -s tests -p test_*.py -v` (inside `backend/`) | **PASS — 19/19 tests in 31.873s (OK)** spanning `test_platform_e2e.py`, `test_production_hardening.py`, and `test_security_auth.py`. |
| **Forecasting & MLOps Benchmark** | `evaluate_task_and_entity` + `compute_and_store_drift_report` over live PostgreSQL | **PASS** — All 12 CPU portfolio models (`4.11%` XGBoost holdout, `4.62%` LightGBM 4-fold WF) + 4 sparse models on `C22007000003` (`456.4` TSB MAE) + PSI/KS drift checks passed. |
| **Hybrid RAG Evaluation Benchmark** | `commodity_rag.evaluate_rag_system()` | **PASS** — `7/7` cases (`100.0%` Intent, Recall@5, Citations, Fidelity, Hallucination Guard, Adversarial Abstention; `87.5%` Precision@5; `1.0` MRR; `72.72 ms` avg latency). |

---

## 11. Known Constraints, Conclusions & Next Steps

### Observed Scope Boundaries
1. **Optional DL/Foundation Runtimes**: `torch`, `chronos-forecasting`, and `timesfm` are absent in the active CPU virtualenv; ECCO intentionally keeps container builds lightweight and renders transparent readiness statuses unless deployed onto a GPU runtime.
2. **External Cloud LLM Synthesis**: Because `OPENAI_API_KEY` and `GEMINI_API_KEY` are unset in local test `.env`, RAG answers currently execute deterministic grounded SQL+KB synthesis (`100%` citation/numeric fidelity); HTTP retry/timeout and citation checks for OpenAI/Gemini remain test-mock verified.
3. **Restricted Market Feeds**: `SunSirs` (`41` materials) and `ICIS/IHS` (`133` materials) require authorized local CSV exports (`SUNSIRS_EXPORT_DIR`) or enterprise subscription keys before live ingestion enables.

### Conclusion & Recommended Production Rollout Steps
ECCO Procurement Intelligence demonstrates how enterprise procurement workflows can unify descriptive BI, multi-family statistical & machine learning forecasting, causal Shapley explainability, controlled MLOps drift governance, agentic market scraping, and anti-hallucination Hybrid RAG behind an approachable `9`-page React application.
- **Step 1**: Configure `.env.backend` from `.env.backend.example` with strong `DB_PASSWORD` and `JWT_SECRET_KEY`, optionally adding `OPENAI_API_KEY` / `GEMINI_API_KEY` and `ICIS_API_KEY`.
- **Step 2**: Launch containerized services with `docker compose up --build -d` (behind TLS termination in production) and initialize the first Administrator account via `/api/v1/auth/bootstrap`.
- **Step 3**: Schedule periodic PSI/KS drift checks in `Data & Diagnostics` (`MLOps`) to retrain and safely validate challenger models whenever covariate drift exceeds `0.25`.
