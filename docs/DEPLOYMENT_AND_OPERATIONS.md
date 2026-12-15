# Deployment, Migrations & Operations Runbook

## 1. Local Development Setup

### Prerequisites
- Node.js 20+ (`npm`)
- Python 3.12 with project virtualenv (e.g., `C:\ecco-procurement\.venv` or `./backend/.venv`)
- PostgreSQL 15+ running with database `ecco_procurement`

### Environment Configuration
1. Copy `.env.example` to `.env` for Vite (`VITE_API_BASE_URL=http://127.0.0.1:8000`).
2. Copy `.env.backend.example` to `backend/.env` (or `.env.backend` for Docker) and set PostgreSQL credentials and `JWT_SECRET_KEY`.
   > **Security Notice**: Never commit real `.env`, `.env.backend`, API keys, or `.jwt_dev_secret` files.

### Database Migrations (Alembic)
Always run Alembic upgrades inside `backend/` before starting API workers:
```powershell
cd backend
alembic upgrade head
alembic current
```

### Start Services Locally
- **Backend**:
  ```powershell
  cd backend
  uvicorn main:app --host 127.0.0.1 --port 8000
  ```
- **Frontend**:
  ```powershell
  npm install
  npm run dev
  ```

---

## 2. Containerized Production Deployment (Docker Compose)

Production builds serve the compiled React bundle via **Nginx** (`Dockerfile.frontend` + `deploy/nginx.conf`) proxying `/api/*` directly to **FastAPI** (`Dockerfile.backend` running as non-root `appuser` after `alembic upgrade head`).

```bash
cp .env.backend.example .env.backend
# Edit .env.backend with strong DB_PASSWORD, JWT_SECRET_KEY (>= 32 chars), and CORS_ORIGINS
DB_PASSWORD="your-strong-db-password" docker compose up --build -d
```

- Web UI & Proxy: `http://localhost:8080`
- Backend Health Probes:
  - **Liveness**: `GET /api/v1/health/live` -> always fast `200 OK` if process is responsive.
  - **Readiness**: `GET /api/v1/health/ready` -> checks PostgreSQL `SELECT 1`, `commodity_intel.kb_documents`, and MLflow tracking store; returns `503` if PostgreSQL is unreachable.
- **HTTPS / TLS**: Place a TLS-terminating reverse proxy (ALB / Cloudflare / Caddy / Certbot Nginx server block) in front of Nginx port 80 and forward `X-Forwarded-Proto: https`.

---

## 3. Environment Variables Reference

| Variable | Required in Prod | Default | Purpose |
|---|---|---|---|
| `ENV` | Yes | `development` | `production` enforces strict `JWT_SECRET_KEY` and `AUTH_REQUIRED=true` |
| `DATABASE_URL` / `DB_*` | Yes | `127.0.0.1:5432/ecco_procurement` | PostgreSQL DSN |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | No | `10` / `15` | SQLAlchemy connection pool sizing |
| `DB_STATEMENT_TIMEOUT_MS` | No | `30000` | Per-statement PostgreSQL execution timeout |
| `JWT_SECRET_KEY` | Yes (`>=24` chars) | Dev ephemeral file | HS256 JWT signing key |
| `AUTH_REQUIRED` | Yes (`true`) | `true` | Enforce bearer auth & RBAC on protected routes |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | No | `30` | Short-lived access token lifetime |
| `REFRESH_TOKEN_EXPIRE_DAYS` | No | `7` | Refresh token session lifetime |
| `CORS_ORIGINS` | Yes | Local dev origins | Explicit comma-separated origin whitelist |
| `RATE_LIMIT_ENABLED` | No | `true` | Sliding-window API/Auth/Upload rate limiter |
| `MAX_UPLOAD_SIZE_MB` / `MAX_UPLOAD_ROWS` | No | `15` / `50000` | Custom CSV/XLSX upload resource bounds |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | Optional | Unset (deterministic fallback) | External LLM synthesis providers |

---

## 4. Backup, Restore & Troubleshooting

### PostgreSQL Backup & Restore
```bash
# Compressed backup of all schemas (public, synthetic, commodity_intel, mlops)
pg_dump -h 127.0.0.1 -U postgres -Fc -f ecco_backup_$(date +%F).dump ecco_procurement

# Safe restore into clean target database
pg_restore -h 127.0.0.1 -U postgres --clean --if-exists -d ecco_procurement ecco_backup_YYYY-MM-DD.dump
```

### MLflow Tracking Backup
Back up `backend/mlruns/` alongside PostgreSQL backups so `mlops.model_registry.mlflow_run_id` references remain resolvable.

### Common Troubleshooting
1. **HTTP 401 on MLOps Promote / Upload / Retrain**: Sign in via the top header **Sign In** / **Setup Admin** button (`admin` role required for `/mlops/promote` & `/mlops/rollback`; `analyst` or `admin` for uploads, retraining, pipelines, and KB rebuild).
2. **`/api/v1/health/ready` returns 503**: Verify PostgreSQL is listening and `DB_*` credentials match `backend/.env`.
3. **Vite build chunk warnings**: Keep `vite.config.ts` `manualChunks` and `React.lazy` routes intact.
