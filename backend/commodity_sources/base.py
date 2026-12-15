"""
Base contracts, provenance models, rate limiting, and resilient HTTP helpers
for ECCO Commodity Intelligence source adapters.
"""

from __future__ import annotations

import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field

DEFAULT_USER_AGENT = (
    "ECCO-Procurement-CommodityIntel/1.0 (+internal-procurement-research)"
)


class NormalizedPriceObservation(BaseModel):
    """Single validated, unit-normalized commodity price or index observation."""

    source_key: str
    commodity_key: str
    commodity_name: str
    series_code: str
    frequency: str  # "daily" | "weekly" | "monthly"
    observation_date: date
    period_label: str
    original_value: Decimal
    original_unit: str
    original_currency: str
    normalized_value: Decimal
    normalized_unit: str
    normalized_currency: str
    source_url: str
    retrieval_timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None)
    )
    raw_metadata: Dict[str, Any] = Field(default_factory=dict)


class SourceFetchResult(BaseModel):
    """Structured result emitted by any commodity source adapter."""

    source_key: str
    commodity_key: str
    commodity_name: str
    status: str  # "completed" | "partial_success" | "blocked" | "requires_credentials" | "failed"
    requested_frequency: str
    actual_frequency: str
    frequency_note: Optional[str] = None
    observations: List[NormalizedPriceObservation] = Field(default_factory=list)
    records_fetched: int = 0
    records_skipped_invalid: int = 0
    source_url: str = ""
    error_code: Optional[str] = None
    error_message: Optional[str] = None
    classification: Optional[str] = None
    ingestion_method: Optional[str] = None
    fallback_commodity_keys: List[str] = Field(default_factory=list)
    diagnostics: Dict[str, Any] = Field(default_factory=dict)
    warnings: List[str] = Field(default_factory=list)
    retrieved_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None)
    )


@dataclass
class CommoditySpec:
    commodity_key: str
    commodity_name: str
    source_key: str
    series_code: str
    native_frequency: str
    supported_frequencies: List[str]
    default_unit: str
    currency: str
    notes: str = ""
    extra: Dict[str, Any] = field(default_factory=dict)


class _DomainRateLimiter:
    """Thread-safe per-domain throttle respecting robots Crawl-delay."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_call: Dict[str, float] = {}

    def wait(self, url: str, min_interval_sec: float = 0.75) -> None:
        host = urlparse(url).netloc.lower()
        with self._lock:
            now = time.monotonic()
            prev = self._last_call.get(host, 0.0)
            elapsed = now - prev
            if elapsed < min_interval_sec:
                time.sleep(min_interval_sec - elapsed)
            self._last_call[host] = time.monotonic()


_RATE_LIMITER = _DomainRateLimiter()


def http_get_with_retry(
    url: str,
    *,
    timeout: float = 30.0,
    max_attempts: int = 3,
    min_interval_sec: float = 1.0,
    headers: Optional[Dict[str, str]] = None,
) -> httpx.Response:
    """Perform resilient HTTP GET with per-domain rate limit and exponential backoff."""
    req_headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "*/*",
    }
    if headers:
        req_headers.update(headers)

    last_exc: Optional[Exception] = None
    for attempt in range(1, max_attempts + 1):
        _RATE_LIMITER.wait(url, min_interval_sec=min_interval_sec)
        try:
            with httpx.Client(
                follow_redirects=True,
                timeout=timeout,
                headers=req_headers,
            ) as client:
                resp = client.get(url)
            if resp.status_code in {429, 502, 503, 504} and attempt < max_attempts:
                time.sleep(1.5 * attempt)
                continue
            resp.raise_for_status()
            return resp
        except Exception as exc:  # pragma: no cover - network dependent
            last_exc = exc
            if attempt < max_attempts:
                time.sleep(1.5 * attempt)
            else:
                raise
    assert last_exc is not None
    raise last_exc


class BaseCommodityAdapter(ABC):
    """Abstract adapter interface implemented by every commodity source plugin."""

    source_key: str

    @abstractmethod
    def list_supported_commodities(self) -> List[CommoditySpec]:
        """Return canonical commodities/series provided by this adapter."""

    @abstractmethod
    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
    ) -> SourceFetchResult:
        """Fetch, parse, validate, and normalize observations cleanly."""
