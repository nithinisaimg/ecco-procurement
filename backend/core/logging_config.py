"""
Structured logging, secret redaction, security response headers,
rate limiting, and safe HTTP error handling for ECCO FastAPI backend.
"""

from __future__ import annotations

import json
import logging
import re
import time
import threading
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Deque, Dict, Optional

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from .config import get_settings

_SECRET_PATTERNS = [
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9\-_\.=]+"), r"\1[REDACTED]"),
    (re.compile(r"(?i)(password|passwd|secret|api_key|apikey|token|refresh_token)\s*[:=]\s*['\"]?[^\s,'\"&}]+"), r"\1=[REDACTED]"),
    (re.compile(r"postgresql(?:\+\w+)?://[^:\s]+:[^@\s]+@"), "postgresql://[REDACTED]@"),
    (re.compile(r"sk-[A-Za-z0-9]{12,}"), "[REDACTED_OPENAI_KEY]"),
    (re.compile(r"AIza[0-9A-Za-z\-_]{20,}"), "[REDACTED_GOOGLE_KEY]"),
]


def redact_sensitive_text(value: str) -> str:
    """Scrub tokens, passwords, DB credentials, and API keys from log strings."""
    cleaned = str(value or "")
    for pat, repl in _SECRET_PATTERNS:
        cleaned = pat.sub(repl, cleaned)
    return cleaned


class SecretRedactingFilter(logging.Filter):
    """Logging filter that scrubs credentials/tokens before emission."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
            redacted = redact_sensitive_text(msg)
            if redacted != msg:
                record.msg = redacted
                record.args = ()
        except Exception:
            pass
        return True


class StructuredJsonFormatter(logging.Formatter):
    """Emit structured single-line JSON logs safe for cloud collectors."""

    def format(self, record: logging.LogRecord) -> str:
        payload: Dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": redact_sensitive_text(record.getMessage()),
        }
        request_id = getattr(record, "request_id", None)
        if request_id:
            payload["request_id"] = request_id
        for extra_key in ("method", "path", "status_code", "duration_ms", "client_ip"):
            val = getattr(record, extra_key, None)
            if val is not None:
                payload[extra_key] = val
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else "Exception"
        return json.dumps(payload, default=str)


def configure_logging() -> logging.Logger:
    settings = get_settings()
    root_logger = logging.getLogger()
    level = getattr(logging, settings.log_level, logging.INFO)
    root_logger.setLevel(level)

    formatter: logging.Formatter
    if settings.env == "production":
        formatter = StructuredJsonFormatter()
    else:
        formatter = logging.Formatter(
            fmt="%(asctime)s %(levelname)s [%(name)s] %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%S",
        )

    redactor = SecretRedactingFilter()
    if not root_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(formatter)
        handler.addFilter(redactor)
        root_logger.addHandler(handler)
    else:
        for h in root_logger.handlers:
            h.setFormatter(formatter)
            if not any(isinstance(f, SecretRedactingFilter) for f in h.filters):
                h.addFilter(redactor)

    return logging.getLogger("ecco.api")


class InMemoryRateLimiter:
    """Thread-safe sliding window rate limiter keyed by (bucket, client_ip)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = {}

    def allow(self, key: str, limit: int, window_seconds: float = 60.0) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            q = self._buckets.get(key)
            if q is None:
                q = deque()
                self._buckets[key] = q
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0]))) if q else int(window_seconds)
                return False, retry_after
            q.append(now)
            if len(self._buckets) > 5000:
                stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] < cutoff]
                for k in stale[:1000]:
                    self._buckets.pop(k, None)
        return True, 0


_RATE_LIMITER = InMemoryRateLimiter()


def get_rate_limiter() -> InMemoryRateLimiter:
    return _RATE_LIMITER


class SecurityAndObservabilityMiddleware(BaseHTTPMiddleware):
    """Attach request IDs, timing telemetry, sliding-window rate limits, and security headers."""

    def __init__(self, app: FastAPI) -> None:
        super().__init__(app)
        self.logger = logging.getLogger("ecco.http")

    async def dispatch(self, request: Request, call_next: Callable):
        settings = get_settings()
        req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())[:12]
        client_ip = (request.client.host if request.client else "unknown") or "unknown"
        path = request.url.path
        method = request.method
        t0 = time.perf_counter()

        # Health probes & CORS preflight are exempt from rate throttling
        is_health_probe = path.startswith("/api/v1/health")
        if settings.rate_limit_enabled and method != "OPTIONS" and not is_health_probe:
            if "/datasets/" in path:
                bucket, limit = f"upload:{client_ip}", settings.rate_limit_upload_per_minute
            else:
                bucket, limit = f"api:{client_ip}", settings.rate_limit_per_minute

            allowed, retry_after = _RATE_LIMITER.allow(bucket, limit=limit)
            if not allowed:
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={
                        "error": "rate_limit_exceeded",
                        "detail": "Too many requests. Please retry shortly.",
                        "request_id": req_id,
                    },
                    headers={"Retry-After": str(retry_after), "X-Request-ID": req_id},
                )

        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self.logger.exception(
                "Unhandled request failure method=%s path=%s status=500 duration_ms=%.2f request_id=%s",
                method,
                path,
                duration_ms,
                req_id,
            )
            response = JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={
                    "error": "internal_server_error",
                    "detail": "An unexpected internal error occurred. Reference request_id for diagnostics.",
                    "request_id": req_id,
                },
            )

        duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        response.headers["X-Request-ID"] = req_id
        response.headers["X-Response-Time-Ms"] = f"{duration_ms:.2f}"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        if path.startswith("/api/v1/auth/"):
            response.headers["Cache-Control"] = "no-store"

        if not is_health_probe or response.status_code >= 400:
            self.logger.info(
                "http_request",
                extra={
                    "request_id": req_id,
                    "method": method,
                    "path": path,
                    "status_code": response.status_code,
                    "duration_ms": duration_ms,
                    "client_ip": client_ip,
                },
            )
        return response


def register_exception_handlers(app: FastAPI) -> None:
    """Ensure errors return sanitized JSON without leaking stack traces or DB secrets."""
    logger = logging.getLogger("ecco.errors")

    @app.exception_handler(HTTPException)
    async def http_exc_handler(request: Request, exc: HTTPException):
        detail = exc.detail
        if isinstance(detail, str):
            detail = redact_sensitive_text(detail)
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": "http_error",
                "detail": detail,
                "path": request.url.path,
            },
            headers=getattr(exc, "headers", None) or {},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exc_handler(request: Request, exc: RequestValidationError):
        safe_errors = []
        for err in exc.errors()[:10]:
            safe_errors.append(
                {
                    "loc": [str(part) for part in err.get("loc", ())],
                    "msg": str(err.get("msg", "Invalid input")),
                    "type": str(err.get("type", "validation_error")),
                }
            )
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": "validation_error",
                "detail": "Request payload failed validation.",
                "errors": safe_errors,
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exc_handler(request: Request, exc: Exception):
        logger.exception("Unhandled exception at %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": "internal_server_error",
                "detail": "An unexpected internal error occurred.",
            },
        )
