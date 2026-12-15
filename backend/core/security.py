"""
Authentication, PBKDF2-SHA256 Password Hashing, Compact HS256 JWT Tokens,
Refresh Token Lifecycle, RBAC Guards, and Input/Upload Safety Utilities.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    func,
    select,
)

from database import Base, engine
from .config import get_settings

VALID_ROLES = {"viewer", "analyst", "admin"}
_PBKDF2_ITERATIONS = 600_000
_BEARER_SCHEME = HTTPBearer(auto_error=False)


def utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class UserModel(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    email = Column(String(255), unique=True, nullable=False, index=True)
    full_name = Column(String(120), nullable=False)
    role = Column(String(32), nullable=False, default="viewer")
    password_hash = Column(Text, nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=utc_now_naive)
    updated_at = Column(DateTime, nullable=False, default=utc_now_naive, onupdate=utc_now_naive)
    last_login_at = Column(DateTime, nullable=True)


class RefreshTokenModel(Base):
    __tablename__ = "refresh_tokens"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    revoked = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, default=utc_now_naive)


Index("ix_refresh_tokens_user_active", RefreshTokenModel.user_id, RefreshTokenModel.revoked)


def ensure_auth_tables() -> None:
    Base.metadata.create_all(bind=engine, tables=[UserModel.__table__, RefreshTokenModel.__table__])


# -----------------------------------------------------------------------------
# Password Hashing (PBKDF2-SHA256, zero external password-hash dependency risk)
# -----------------------------------------------------------------------------

def hash_password(password: str) -> str:
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
    hash_b64 = base64.urlsafe_b64encode(digest).decode("ascii")
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt_b64}${hash_b64}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt_b64, hash_b64 = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
        expected = base64.urlsafe_b64decode(hash_b64.encode("ascii"))
        derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


# -----------------------------------------------------------------------------
# Compact HS256 JWT Implementation (RFC 7519)
# -----------------------------------------------------------------------------

def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    pad = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + pad).encode("ascii"))


def create_access_token(
    *,
    user_id: str,
    email: str,
    role: str,
    full_name: str,
    expires_minutes: Optional[int] = None,
) -> str:
    settings = get_settings()
    ttl = expires_minutes if expires_minutes is not None else settings.access_token_expire_minutes
    now_ts = int(datetime.now(timezone.utc).timestamp())
    header = {"alg": settings.jwt_algorithm, "typ": "JWT"}
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "name": full_name,
        "type": "access",
        "iat": now_ts,
        "exp": now_ts + int(ttl * 60),
        "jti": uuid.uuid4().hex[:16],
    }
    signing_input = (
        _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
        + "."
        + _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    )
    sig = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        signing_input.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{signing_input}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> Dict[str, Any]:
    settings = get_settings()
    parts = (token or "").split(".")
    if len(parts) != 3:
        raise ValueError("Malformed token.")
    signing_input = f"{parts[0]}.{parts[1]}"
    expected_sig = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        signing_input.encode("ascii"),
        hashlib.sha256,
    ).digest()
    try:
        actual_sig = _b64url_decode(parts[2])
        if not hmac.compare_digest(expected_sig, actual_sig):
            raise ValueError("Invalid token signature.")
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Invalid token encoding.") from exc

    if payload.get("type") != "access":
        raise ValueError("Unsupported token type.")
    exp = int(payload.get("exp") or 0)
    if exp <= int(datetime.now(timezone.utc).timestamp()):
        raise ValueError("Token expired.")
    if payload.get("role") not in VALID_ROLES:
        raise ValueError("Invalid token role.")
    return payload


# -----------------------------------------------------------------------------
# FastAPI Auth Dependencies
# -----------------------------------------------------------------------------

def serialize_user(row: Any) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"].isoformat() + "Z" if row.get("created_at") else None,
        "last_login_at": row["last_login_at"].isoformat() + "Z" if row.get("last_login_at") else None,
    }


def _lookup_active_user(user_id: str) -> Optional[Dict[str, Any]]:
    with engine.connect() as conn:
        row = conn.execute(
            select(
                UserModel.id,
                UserModel.email,
                UserModel.full_name,
                UserModel.role,
                UserModel.is_active,
                UserModel.created_at,
                UserModel.last_login_at,
            ).where(UserModel.id == user_id)
        ).mappings().first()
    if not row or not row["is_active"]:
        return None
    return dict(row)


def get_current_user_optional(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_BEARER_SCHEME),
) -> Optional[Dict[str, Any]]:
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = decode_access_token(credentials.credentials)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Authentication invalid: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    user = _lookup_active_user(str(payload["sub"]))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found or disabled.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_current_user(
    user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
) -> Dict[str, Any]:
    settings = get_settings()
    if user is None:
        if not settings.auth_required:
            return {
                "id": "dev-bypass",
                "email": "dev-local@ecco.local",
                "full_name": "Local Development Mode",
                "role": "admin",
                "is_active": True,
            }
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Sign in to obtain a bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_roles(*allowed_roles: str) -> Callable[..., Dict[str, Any]]:
    """Enforce authentication + RBAC role membership on sensitive routes."""
    allowed = {r.lower() for r in allowed_roles}

    def _dependency(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        role = str(user.get("role") or "").lower()
        if role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Insufficient permissions: requires one of {sorted(allowed)}.",
            )
        return user

    return _dependency


# -----------------------------------------------------------------------------
# Bootstrap & Input Safety Helpers
# -----------------------------------------------------------------------------

def ensure_bootstrap_users_from_env() -> int:
    """
    Create initial accounts ONLY from explicit environment variables when
    the users table has zero rows (zero hardcoded credentials in source).
    """
    ensure_auth_tables()
    with engine.connect() as conn:
        count = conn.execute(select(func.count()).select_from(UserModel)).scalar_one()
    if int(count or 0) > 0:
        return 0

    candidates = [
        (
            os.getenv("BOOTSTRAP_ADMIN_EMAIL", "").strip(),
            os.getenv("BOOTSTRAP_ADMIN_PASSWORD", ""),
            "ECCO Platform Administrator",
            "admin",
        ),
        (
            os.getenv("BOOTSTRAP_ANALYST_EMAIL", "").strip(),
            os.getenv("BOOTSTRAP_ANALYST_PASSWORD", ""),
            "ECCO Procurement Analyst",
            "analyst",
        ),
        (
            os.getenv("BOOTSTRAP_VIEWER_EMAIL", "").strip(),
            os.getenv("BOOTSTRAP_VIEWER_PASSWORD", ""),
            "ECCO Executive Viewer",
            "viewer",
        ),
    ]
    created = 0
    now = utc_now_naive()
    with engine.begin() as conn:
        for email, pwd, name, role in candidates:
            if email and pwd and len(pwd) >= 8:
                conn.execute(
                    UserModel.__table__.insert().values(
                        id=str(uuid.uuid4()),
                        email=email.lower(),
                        full_name=name,
                        role=role,
                        password_hash=hash_password(pwd),
                        is_active=True,
                        created_at=now,
                        updated_at=now,
                    )
                )
                created += 1
    return created


def sanitize_csv_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, `\\t`, `\\r`)."""
    if not isinstance(value, str):
        return value
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


ALLOWED_UPLOAD_EXTENSIONS = {".csv", ".xlsx"}


def validate_uploaded_spreadsheet(filename: str, payload: bytes) -> str:
    """Validate upload filename extension, size limit, and basic file signature."""
    settings = get_settings()
    safe_name = Path(filename or "dataset.csv").name
    if not safe_name or safe_name != safe_name.strip(".") or ".." in safe_name or "/" in safe_name or "\\" in safe_name:
        raise ValueError("Invalid filename.")

    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise ValueError("Unsupported file type. Only `.csv` and `.xlsx` spreadsheets are accepted.")

    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if not payload:
        raise ValueError("Uploaded file is empty.")
    if len(payload) > max_bytes:
        raise ValueError(f"Uploaded file exceeds maximum allowed size ({settings.max_upload_size_mb} MB).")

    if ext == ".xlsx":
        # OpenXML `.xlsx` files are ZIP containers starting with PK header
        if not payload.startswith(b"PK\x03\x04"):
            raise ValueError("Invalid `.xlsx` file signature.")
    elif b"\x00" in payload[:4096]:
        raise ValueError("Binary null bytes detected inside CSV upload.")

    return safe_name
