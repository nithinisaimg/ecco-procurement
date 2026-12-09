# ECCO Procurement Intelligence — Production Readiness Report

**Assessment Date:** 2026-12-03  
**Platform Stack:** React 19 + TypeScript + Vite 8 | Python 3.12 + FastAPI | PostgreSQL 16 (`public`, `synthetic`, `commodity_intel`, `mlops`) | Alembic | MLflow | Hybrid RAG

---

## Executive Readiness Summary

| Production Domain | Status | Evidence & Notes |
|---|---|---|
| Core API, Security, Auth & RBAC | **PASS** | Centralized config (`backend/core/config.py`), PBKDF2-SHA256 + HS256 JWT + DB refresh tokens (`backend/core/security.py`, `backend/auth_api.py`), explicit CORS allowlist, security headers, SSRF guard, upload validation, CSV formula neutralization, sliding-window rate limiter (`test_security_auth.py`: 5/5 passing). |
| PostgreSQL Pooling & Migrations | **PASS** | Hardened SQLAlchemy pool (`DB_POOL_SIZE=10`, `DB_MAX_OVERFLOW=15`, `pool_timeout=15`, `pool_recycle=1800`, `statement_timeout=30000ms`), versioned Alembic setup (`0001_production_baseline` active via `alembic upgrade head` & `alembic current`), all `174,638` synthetic procurement rows preserved intact. |
| Forecasting Preview vs Validation & MLOps | **PASS** | Exploratory **"Try a Model"** isolated via `POST /api/v1/forecasting/preview` (`preview_only=True`, `validated=False`, `alters_champion=False`) + PyTorch optional dispatch via `/optional-models/run`; formal **"Validate & Compare"** isolated in `/evaluate`; `mlops.experiment_runs` records `dataset_version` & `features_used`; MLflow health probe passes; failed retraining preserves incumbent champion (`test_production_hardening.py`: 5/5 passing). |
| Hybrid RAG Grounding & Evaluation | **PASS** | Fixed 96-d vector metadata alignment across `commodity_rag.py` & `kb_index_meta`, added bounded retries + split HTTP timeouts + header API-key passing + post-generation grounding check + out-of-domain abstention threshold + log redaction. Live evaluation (`7` cases): Intent Accuracy `100%`, Recall@5 `100%`, MRR `1.0`, Citation Grounding `100%`, Adversarial Abstention `100%`, Avg Latency `93.79 ms`. |
| Async Jobs, Caching & Observability | **PASS** | Persistent async job tracker (`backend/core/jobs.py`, `/api/v1/jobs`, `/api/v1/forecasting/evaluate/async`, `/api/v1/commodity-intel/rag/rebuild?run_async=true`), bounded `ANALYTICS_CACHE`, structured logging with token/DSN redaction, `/api/v1/health/live` (`alive`) & `/api/v1/health/ready` (`ready`). |
| Frontend Build, Auth UX & Code Splitting | **PASS** | `npx tsc -b` (`0` errors), `npm run lint` (`0` errors / 27 pre-existing warnings), `npx vite build --emptyOutDir true` (`854ms`) with `React.lazy` routes & `manualChunks` (`index` `134.41 kB`, `react-vendor` `207.12 kB`, `charts-vendor` `416.61 kB`, zero >500 kB warnings); live `vite preview` returned HTTP `200`. |
| Automated Backend Test Suite | **PASS** | `19/19` tests passing (`python -m unittest discover -s tests -p "test_*.py" -v`, `24.471s`) across E2E, security/RBAC, and production hardening suites using isolated temporary test entities/users. |
| Deployment Manifests & Documentation | **PARTIAL** | `Dockerfile.backend`, `Dockerfile.frontend`, `deploy/nginx.conf`, `docker-compose.yml`, `.env.backend.example`, `backend/start_prod.sh`, updated `README.md`, and `docs/*` guides created. Live `docker compose up --build` execution was not run (`BLOCKED` inside sandbox where `.docker/config.json` permissions denied access). |
| Optional DL / Foundation Runtimes | **BLOCKED** | Runtime probes confirm `torch`, `chronos-forecasting`, and `timesfm` are not installed in the active `.venv`; UI/API explicitly mark them `Optional / Unavailable` rather than fabricating predictions. |
| External LLM Live Cloud Synthesis | **BLOCKED** | `OPENAI_API_KEY` and `GEMINI_API_KEY` are unset in `.env`; live OpenAI/Gemini endpoints were not called. Retry/timeout backoff, header auth, grounding check, and deterministic SQL+RAG fallback were verified via mocked HTTP timeout tests. |

---

## Detailed Findings & Remediation Record

### 1. Security & Authentication (`backend/core/`, `backend/auth_api.py`, `backend/main.py`)
- Replaced unsafe `allow_origins=["*"]` + `allow_credentials=True` in `backend/main.py` with explicit `CORS_ORIGINS` validation (`backend/core/config.py`).
- Added PBKDF2-SHA256 (`600,000` iterations) password storage, HS256 JWT access tokens (`30m` TTL), SHA-256 hashed DB refresh token rotation + revocation (`public.users`, `public.refresh_tokens`), first-run one-time admin bootstrap (`POST /api/v1/auth/bootstrap`, locked with HTTP 403 once any user exists — zero hardcoded credentials in source code).
- Enforced RBAC (`viewer`, `analyst`, `admin`) across sensitive write, MLOps promotion/rollback, retraining, dataset upload, agent sync, KB rebuild, ETL pipeline, DQ rule, and audit log endpoints.
- Added HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on auth routes), SSRF private/loopback IP blocking on `POST /api/v1/sources/test-connection`, strict `.csv`/`.xlsx` + `PK` magic-byte upload checks, CSV formula neutralization (`sanitize_csv_cell`), log secret redaction (`SecretRedactingFilter`), and sliding-window rate limiting.

### 2. Forecasting Preview Isolation & MLOps (`backend/forecasting/evaluation.py`, `backend/forecasting/mlops.py`, `src/features/forecasts/ForecastsView.tsx`)
- Added `POST /api/v1/forecasting/preview` (`preview_candidate_model`) so **"Try a Model"** executes single-model previews cleanly with `preview_only=True, validated=False, alters_champion=False` without touching MLflow, `mlops.experiment_runs`, `mlops.model_registry`, or `evalData` leaderboards.
- Updated `ForecastsView.tsx` Advanced Options to separate **Validated Model Selection** from **Try a Model (Unvalidated Preview)** (routing enabled `pytorch_lstm`/`pytorch_transformer` to `/optional-models/run`), presenting an explicit amber exploratory banner with optional **Validate & Add to Comparison** promotion path.
- Added `dataset_version` & `features_used` provenance tracking to `mlops.experiment_runs` & MLflow runs, plus `check_mlflow_health()` readiness check.

### 3. Hybrid RAG Hardening (`backend/commodity_rag.py`, `backend/commodity_intel_models.py`)
- Aligned embedding configuration and `RETRIEVAL_ARCHITECTURE_ASSESSMENT` documentation cleanly to **96-d** TF-IDF/TruncatedSVD vectors, backed by `commodity_intel.kb_index_meta` for index version and dimension verification.
- Fixed an observed out-of-domain routing flaw discovered during testing where off-topic queries containing generic `"price"` triggered `"market_price_analytics"` SQL responses or weak SVD cosine matches (`score=0.4366`, `fts=0.0`): now requires ECCO commodity/domain anchors plus FTS/lexical corroboration (`top_doc_fts > 0.0 or top_doc_lex >= 0.45`), raising adversarial abstention accuracy from `0%` to `100%`.
- Hardened external LLM calls with split connect/read timeouts, bounded exponential backoff retries, header API keys, script/citation grounding checks, and redacted query logging.

---

## Exact Verification Commands & Observed Results

| Check | Command | Observed Result |
|---|---|---|
| Alembic Migration | `alembic upgrade head && alembic current` | Passed — `0001_production_baseline (head)`; `174,638` synthetic rows preserved |
| Backend Automated Suite | `python -m unittest discover -s tests -p "test_*.py" -v` | Passed — `Ran 19 tests in 24.471s -> OK` (0 failures, 0 errors, 0 skipped) |
| Live Uvicorn API Probe | Temporary port `8019` HTTP check | `LIVE=alive READY=ready PG=True MLF=True RAG=True`, `AUTH_REQ=True`, `PREVIEW_ONLY=True VALIDATED=False ALTERS_CHAMP=False POINTS=6` |
| RAG Evaluation Benchmark | `commodity_rag.evaluate_rag_system()` | `7` cases — Intent `100%`, Recall@5 `100%`, MRR `1.0`, Citations `100%`, Numerical `100%`, Adversarial Abstention `100%`, Avg Latency `93.79ms` |
| TypeScript & Lint | `npx tsc -b && npm run lint` | Passed — `0` TS errors, `0` lint errors (`27` pre-existing hook/export warnings) |
| Production Bundle Build | `npx vite build --emptyOutDir true` | Passed in `854ms` — all route & vendor chunks `< 420 kB` (`charts-vendor` `416.61 kB`, `react-vendor` `207.12 kB`, `index` `134.41 kB`) |
| Production Static Preview | `npx vite preview --port 4173` HTTP probe | Passed — HTTP `200` (`1316` bytes HTML entrypoint) |
| Docker Daemon Execution | `docker --version` (`29.7.2`) | **BLOCKED** for `compose up` inside sandbox (`C:\Users\Nithin\.docker\config.json: Access is denied`) |

---

## Recommended Next Operational Actions (Outside Sandbox)

1. Run `docker compose up --build -d` on a Docker-enabled host after populating `.env.backend` from `.env.backend.example` (set strong `DB_PASSWORD` and >=32-char `JWT_SECRET_KEY`).
2. Complete first-time Admin creation via `POST /api/v1/auth/bootstrap` or the top-right **Setup Admin** button in the UI, and create scoped `analyst` / `viewer` accounts as needed (`POST /api/v1/auth/users`).
3. If LLM-synthesized narrative responses are desired in addition to deterministic grounded RAG+SQL answers, configure `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.env.backend`.
4. Install `torch` (`chronos-forecasting`, `timesfm` if required) in dedicated GPU/worker images only if deep-learning or foundation-model inference is enabled in production.
