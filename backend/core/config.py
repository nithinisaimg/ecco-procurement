"""
Centralized, validated configuration for ECCO Procurement Intelligence.

Reads settings from process environment variables and optional `.env` files
without hardcoding secrets or leaking credentials.
"""

from __future__ import annotations

import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List, Tuple

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent


def _load_env_files() -> None:
    """Load root and backend `.env` files idempotently without overwriting OS env."""
    for env_path in (PROJECT_ROOT / ".env", BACKEND_DIR / ".env"):
        if not env_path.is_file():
            continue
        try:
            with open(env_path, "r", encoding="utf-8") as fh:
                for raw_line in fh:
                    line = raw_line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, val = line.split("=", 1)
                    key = key.strip()
                    val = val.strip().strip('"').strip("'")
                    if key and key not in os.environ:
                        os.environ[key] = val
        except OSError:
            pass


_load_env_files()


def _as_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _as_int(name: str, default: int, *, minimum: int = 0) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return max(minimum, int(raw.strip()))
    except ValueError:
        return default


def _as_float(name: str, default: float, *, minimum: float = 0.0) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return max(minimum, float(raw.strip()))
    except ValueError:
        return default


def _resolve_database_url() -> str:
    explicit = os.getenv("DATABASE_URL", "").strip()
    if explicit:
        return explicit

    user = os.getenv("DB_USER", "postgres").strip() or "postgres"
    password = os.getenv("DB_PASSWORD", "")
    host = os.getenv("DB_HOST", "127.0.0.1").strip() or "127.0.0.1"
    port = os.getenv("DB_PORT", "5432").strip() or "5432"
    db_name = os.getenv("DB_NAME", "ecco_procurement").strip() or "ecco_procurement"

    if password:
        from urllib.parse import quote_plus

        return f"postgresql+psycopg://{quote_plus(user)}:{quote_plus(password)}@{host}:{port}/{db_name}"
    return f"postgresql+psycopg://{user}@{host}:{port}/{db_name}"


def _resolve_jwt_secret(env_name: str) -> str:
    configured = os.getenv("JWT_SECRET_KEY", "").strip()
    if configured:
        if len(configured) < 24 and env_name == "production":
            raise RuntimeError("JWT_SECRET_KEY must be at least 24 characters in production.")
        return configured

    if env_name == "production":
        raise RuntimeError(
            "JWT_SECRET_KEY environment variable is required when ENV=production."
        )

    dev_secret_file = BACKEND_DIR / ".jwt_dev_secret"
    try:
        if dev_secret_file.is_file():
            existing = dev_secret_file.read_text(encoding="utf-8").strip()
            if len(existing) >= 32:
                return existing
        generated = secrets.token_urlsafe(48)
        dev_secret_file.write_text(generated, encoding="utf-8")
        return generated
    except OSError:
        return secrets.token_urlsafe(48)


def _parse_cors_origins() -> Tuple[str, ...]:
    raw = os.getenv("CORS_ORIGINS", "").strip()
    if not raw:
        return (
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        )
    origins: List[str] = []
    for item in raw.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned and cleaned != "*":
            origins.append(cleaned)
    return tuple(origins)


class Settings:
    """Validated runtime settings loaded from environment."""

    def __init__(self) -> None:
        self.env: str = (os.getenv("ENV", "development").strip() or "development").lower()
        self.app_version: str = os.getenv("APP_VERSION", "1.1.0").strip() or "1.1.0"
        self.log_level: str = (os.getenv("LOG_LEVEL", "INFO").strip() or "INFO").upper()

        self.database_url: str = _resolve_database_url()
        self.db_pool_size: int = _as_int("DB_POOL_SIZE", 10, minimum=1)
        self.db_max_overflow: int = _as_int("DB_MAX_OVERFLOW", 15, minimum=0)
        self.db_pool_timeout: int = _as_int("DB_POOL_TIMEOUT", 15, minimum=1)
        self.db_pool_recycle: int = _as_int("DB_POOL_RECYCLE", 1800, minimum=60)
        self.db_statement_timeout_ms: int = _as_int("DB_STATEMENT_TIMEOUT_MS", 30000, minimum=1000)

        self.auth_required: bool = _as_bool("AUTH_REQUIRED", False)
        self.jwt_secret_key: str = _resolve_jwt_secret(self.env)
        self.jwt_algorithm: str = "HS256"
        self.access_token_expire_minutes: int = _as_int("ACCESS_TOKEN_EXPIRE_MINUTES", 30, minimum=5)
        self.refresh_token_expire_days: int = _as_int("REFRESH_TOKEN_EXPIRE_DAYS", 7, minimum=1)

        self.cors_origins: Tuple[str, ...] = _parse_cors_origins()
        self.max_upload_size_mb: int = _as_int("MAX_UPLOAD_SIZE_MB", 15, minimum=1)
        self.max_upload_rows: int = _as_int("MAX_UPLOAD_ROWS", 50000, minimum=100)

        self.rate_limit_enabled: bool = _as_bool("RATE_LIMIT_ENABLED", True)
        self.rate_limit_per_minute: int = _as_int("RATE_LIMIT_PER_MINUTE", 180, minimum=10)
        self.rate_limit_auth_per_minute: int = _as_int("RATE_LIMIT_AUTH_PER_MINUTE", 25, minimum=5)
        self.rate_limit_upload_per_minute: int = _as_int("RATE_LIMIT_UPLOAD_PER_MINUTE", 20, minimum=3)

        self.llm_connect_timeout_seconds: float = _as_float("LLM_CONNECT_TIMEOUT_SECONDS", 5.0, minimum=1.0)
        self.llm_read_timeout_seconds: float = _as_float("LLM_READ_TIMEOUT_SECONDS", 20.0, minimum=2.0)
        self.llm_max_retries: int = _as_int("LLM_MAX_RETRIES", 2, minimum=0)

        self.cache_ttl_seconds: int = _as_int("CACHE_TTL_SECONDS", 1800, minimum=0)

    def validate(self) -> None:
        if not self.cors_origins:
            raise RuntimeError("CORS_ORIGINS must specify at least one explicit origin.")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    s = Settings()
    s.validate()
    return s


def reload_settings() -> Settings:
    """Clear settings cache (useful in tests after env overrides)."""
    get_settings.cache_clear()
    return get_settings()
