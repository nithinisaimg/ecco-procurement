# API & Security Architecture Reference

## 1. Open Workspace Access Mode
Authentication/Sign-In UI and `/api/v1/auth/*` endpoints have been removed so all procurement intelligence, forecasting, custom CSV/Excel upload, MLOps, and diagnostics routes are directly accessible in the workspace.

---

## 2. Hardening Controls Preserved
- **CORS**: Explicit origin list via `CORS_ORIGINS`; never `allow_origins=["*"]` with credentials.
- **Security Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/v1/auth/*`.
- **Rate Limiting**: Thread-safe sliding window per client IP (`RATE_LIMIT_AUTH_PER_MINUTE=25`, `RATE_LIMIT_UPLOAD_PER_MINUTE=20`, `RATE_LIMIT_PER_MINUTE=180`), returning `429 Too Many Requests` + `Retry-After`.
- **Upload & Export Safety**: Strict `.csv`/`.xlsx` whitelist, `PK\x03\x04` magic-byte check on `.xlsx`, binary null-byte rejection on `.csv`, configurable max MB (`15 MB`) and max rows (`50,000`), plus `sanitize_csv_cell()` formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`) on ingested strings and CSV exports.
- **SSRF Protection**: `POST /api/v1/sources/test-connection` validates `http`/`https` schemes and rejects loopback/link-local/private IP targets cleanly.
- **Sanitized Error Handling & Log Redaction**: Stack traces and DB DSNs/Bearer tokens/API keys are scrubbed from client responses and application logs via `SecretRedactingFilter`.
