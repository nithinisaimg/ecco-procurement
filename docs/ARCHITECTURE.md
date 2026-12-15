# ECCO Procurement Intelligence — System Architecture

## 1. High-Level Platform Topology

ECCO Procurement Intelligence follows a **Backend-First, Complex-Intelligence / Simple-UI** architecture combining a code-split React 19 SPA, a hardened FastAPI REST service, PostgreSQL multi-schema persistence, MLflow experiment tracking, and a hybrid RAG + LangGraph agent subsystem.

```mermaid
flowchart LR
    U["Browser Client (React 19 + Vite)"] -->|"HTTPS / Same-Origin /api/*"| N["Nginx Reverse Proxy (deploy/nginx.conf)"]
    N -->|"Static SPA Chunks"| U
    N -->|"Proxy /api/v1/*"| API["FastAPI Backend (backend/main.py)"]

    subgraph BE["FastAPI Application Layer"]
        MW["Security, CORS, Rate Limit & Request Telemetry Middleware"]
        AUTH["Auth & RBAC Router (/api/v1/auth)"]
        PROC["Procurement Analytics & Insights (/api/v1/procurement)"]
        FC["Forecasting, Preview, Explainability & MLOps (/api/v1/forecasting)"]
        CI["Commodity Intelligence & Hybrid RAG (/api/v1/commodity-intel)"]
        JOBS["Async Background Job Pool (public.background_jobs)"]
    end

    API --> MW
    MW --> AUTH
    MW --> PROC
    MW --> FC
    MW --> CI
    MW --> JOBS

    subgraph DB["PostgreSQL Multi-Schema Store"]
        PUB["public: users, refresh_tokens, background_jobs, pipelines, dq_rules, audit_logs"]
        SYN["synthetic: fact_procurement_monthly (174,638 rows), dim_material, dim_vendor, dim_commodity"]
        CIM["commodity_intel: source_registry, normalized_mappings, commodity_prices, kb_documents, kb_index_meta, rag_query_logs"]
        MLO["mlops: experiment_runs, model_registry, drift_reports, retraining_jobs, retrain_schedules"]
    end

    AUTH --> PUB
    PROC --> SYN
    FC --> SYN
    FC --> MLO
    CI --> CIM
    JOBS --> PUB

    FC -->|"MLflow Tracking"| MLF["MLflow SQLite / Artifact Store (mlruns/)"]
    CI -->|"Optional Synthesis (Fallback Safe)"| LLM["OpenAI / Gemini APIs"]
    CI -->|"Public Benchmark Adapters"| EXT["World Bank Pink Sheet / FRED / ANRPC"]
```

## 2. Frontend Module & Routing Structure

Balanced 9-item navigation (`src/components/navigation/Sidebar.tsx`) backed by `React.lazy` route splitting (`src/app/router.tsx`) and Rollup/Rolldown manual chunks (`vite.config.ts`):

| Section | Nav Item | Route | Backend Backing Endpoints |
|---|---|---|---|
| WORKSPACE | Overview | `/` | `/api/v1/procurement/overview` |
| WORKSPACE | Forecasting | `/forecasts` | `/api/v1/forecasting/{tasks,evaluate,preview,optional-models/run,datasets/*}` |
| WORKSPACE | Procurement Insights | `/insights` | `/api/v1/procurement/insights` |
| WORKSPACE | Purchases | `/purchases` | `/api/v1/purchases` |
| PROCUREMENT MANAGEMENT | Suppliers | `/suppliers` | `/api/v1/suppliers` |
| PROCUREMENT MANAGEMENT | Products & SKUs | `/skus` | `/api/v1/skus` |
| MARKET INTELLIGENCE | Commodity Intelligence | `/commodity-intelligence` | `/api/v1/commodity-intel/*` |
| SYSTEM | Data & Diagnostics | `/diagnostics` | `/api/v1/forecasting/{eda,mlops/*}`, `/api/v1/pipelines`, `/api/v1/data-quality/*`, `/api/v1/health*` |
| SYSTEM | Settings | `/settings` | `/api/v1/health`, `/api/v1/auth/session-status` |
| Global Overlay | Floating AI Assistant | All routes | `/api/v1/commodity-intel/rag/query` |

## 3. PostgreSQL Schema Separation

- **`public`**: Operational application state (`users`, `refresh_tokens`, `background_jobs`, ETL `pipelines`, `pipeline_runs`, `dq_rules`, `audit_logs`, `alembic_version`).
- **`synthetic`**: Authoritative 2020-01 to 2026-09 procurement historical analytics panel (`174,638` rows in `fact_procurement_monthly`), preserved untouched by migrations or tests.
- **`commodity_intel`**: External source feeds, Top-100 & long-tail material mappings (`2,557` records), normalized price series, hybrid RAG knowledge documents (`kb_documents` with GIN FTS + JSONB vector), and persistent index metadata (`kb_index_meta`).
- **`mlops`**: Experiment runs (including `dataset_version` & `features_used`), versioned champion/challenger registry, PSI/KS drift reports, and controlled retraining job logs/schedules.
