# ECCO Procurement Intelligence

**Production-Hardened AI Procurement Analytics, Forecasting, MLOps & Commodity Intelligence Platform**

ECCO Procurement Intelligence integrates a **React 19 + TypeScript + Vite 8** code-split interface with a **FastAPI** backend, multi-schema **PostgreSQL** (`public`, `synthetic`, `commodity_intel`, `mlops`), **Alembic** migrations, **MLflow** experiment governance, a **15-model forecasting & explainability engine**, and a **Hybrid RAG + LangGraph Commodity Intelligence** stack.

---

## Key Platform Capabilities

- **Balanced 9-Section Navigation**:
  - **WORKSPACE**: Overview (`/`), Forecasting (`/forecasts`), Procurement Insights (`/insights`), Purchases (`/purchases`)
  - **PROCUREMENT MANAGEMENT**: Suppliers (`/suppliers`), Products & SKUs (`/skus`)
  - **MARKET INTELLIGENCE**: Commodity Intelligence (`/commodity-intelligence`)
  - **SYSTEM**: Data & Diagnostics (`/diagnostics`), Settings (`/settings`)
  - **Global Overlay**: Floating AI Assistant querying the grounded Hybrid RAG backend
- **Multi-Task Forecasting & MLOps**:
  - Chronological Holdout (`2020-01..2025-09 -> 2025-10..2026-09`) + expanding-window Walk-Forward CV across Statistical, Intermittent (`Syntetos-Boylan` Croston/SBA/TSB), Tree/Linear ML (`Ridge`, `Random Forest`, `XGBoost`, `LightGBM`), and CPU `MLP`.
  - Clean separation between **Try a Model** (isolated exploratory preview via `POST /api/v1/forecasting/preview` or `/optional-models/run`) and formal **Validate & Compare** / Champion-Challenger MLOps promotion gates.
  - Honest dependency & data-length checks for optional deep-learning/foundation runtimes (`PyTorch LSTM`, `Causal Transformer`, `Chronos`, `TimesFM`).
- **Commodity Intelligence & Hybrid RAG**:
  - Live public adapters (`World Bank Pink Sheet`, `FRED`, `ANRPC`) + explicit anti-bot/subscription gates (`SunSirs`, `ICIS/IHS`).
  - PostgreSQL `tsvector` FTS + 96-d TF-IDF/TruncatedSVD vectors (`kb_index_meta` versioned) + Reciprocal Rank Fusion + parameterized intent SQL + citation/abstention guardrails.
- **Production Security & Operations**:
  - PBKDF2-SHA256 authentication + HS256 JWT access & DB-tracked refresh tokens + `viewer` / `analyst` / `admin` RBAC.
  - Explicit CORS allowlist, security headers, sliding-window rate limits, SSRF checks, CSV formula sanitization, upload bounds, structured logging with secret scrubbing, `/api/v1/health/{live,ready}`, background job queue (`/api/v1/jobs`), and Docker/Nginx deployment manifests.

---

## Documentation Suite

- [System Architecture & Schemas](docs/ARCHITECTURE.md)
- [Deployment, Migrations & Operations Runbook](docs/DEPLOYMENT_AND_OPERATIONS.md)
- [Forecasting, MLOps & Hybrid RAG Guide](docs/ML_AND_RAG_GUIDE.md)
- [API Security, RBAC & Hardening Reference](docs/API_AND_SECURITY.md)
- [Production Readiness Assessment Report](PRODUCTION_READINESS_REPORT.md)

---

## Quick Start (Local Development)

### 1. Environment & Database Migrations
```powershell
cp .env.example .env
cp .env.backend.example backend\.env   # Configure DB_* and JWT_SECRET_KEY

cd backend
alembic upgrade head
```

### 2. Run Backend & Frontend
```powershell
# Terminal 1 (Backend on 127.0.0.1:8000)
cd backend
uvicorn main:app --host 127.0.0.1 --port 8000

# Terminal 2 (Frontend on localhost:5173)
npm install
npm run dev
```

### 3. Production Build & Docker Compose
```bash
# Verify frontend bundle build
npm run build

# Containerized stack (PostgreSQL + Backend + Nginx SPA/Reverse-Proxy on :8080)
cp .env.backend.example .env.backend
DB_PASSWORD="change_me" docker compose up --build -d
```

---

## Verification & Automated Tests

```powershell
# TypeScript & Production Build
npx tsc -b
npm run lint
npm run build

# Backend Test Suite (isolated non-destructive tests + E2E integration)
cd backend
python -m unittest discover -s tests -p "test_*.py" -v
```
