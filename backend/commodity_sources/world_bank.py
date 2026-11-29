"""
World Bank Commodity Markets ("The Pink Sheet") Adapter

Fetches the official World Bank Commodity Price Data workbook
(`CMO-Historical-Data-Monthly.xlsx`) linked from:
https://www.worldbank.org/en/research/commodity-markets

Supports:
- `wb_energy_index`: Monthly Indices -> `Energy` (2010=100 nominal USD index)
- `wb_cotton_a_index`: Monthly Prices -> `Cotton, A Index` (USD/kg)
- `wb_rubber_tsr20`: Monthly Prices -> `Rubber, TSR20 **` (USD/kg)
- `wb_rubber_rss3`: Monthly Prices -> `Rubber, RSS3` (USD/kg)
- `wb_crude_oil_avg`: Monthly Prices -> `Crude oil, average` (USD/bbl)
- `wb_crude_oil_brent`: Monthly Prices -> `Crude oil, Brent` (USD/bbl)
- `wb_aluminum`: Monthly Prices -> `Aluminum` (USD/mt)
"""

from __future__ import annotations

import io
import re
import threading
import time
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Dict, List, Optional, Tuple

import openpyxl
from bs4 import BeautifulSoup

from .base import (
    BaseCommodityAdapter,
    CommoditySpec,
    NormalizedPriceObservation,
    SourceFetchResult,
    http_get_with_retry,
)

WORLD_BANK_LANDING_URL = "https://www.worldbank.org/en/research/commodity-markets"
WORLD_BANK_FALLBACK_XLSX_URL = (
    "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/"
    "related/CMO-Historical-Data-Monthly.xlsx"
)

_PERIOD_RE = re.compile(r"^(\d{4})M(\d{2})$")


WORLD_BANK_SERIES: Dict[str, CommoditySpec] = {
    "wb_energy_index": CommoditySpec(
        commodity_key="wb_energy_index",
        commodity_name="Energy Index (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_IDX_ENERGY",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="Index (2010=100)",
        currency="USD",
        notes="Mapped directly for 37 Top-100 Desma polyurethane/chemical materials.",
        extra={"sheet": "Monthly Indices", "header_match": "energy", "unit": "index_2010_100"},
    ),
    "wb_cotton_a_index": CommoditySpec(
        commodity_key="wb_cotton_a_index",
        commodity_name="Cotton A Index (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_COTTON_A",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Mapped directly for ECCO Top-100 textile/cotton thread materials.",
        extra={"sheet": "Monthly Prices", "header_match": "cotton, a index", "unit": "USD/kg"},
    ),
    "wb_rubber_tsr20": CommoditySpec(
        commodity_key="wb_rubber_tsr20",
        commodity_name="Rubber TSR20 (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_RUBBER_TSR20",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Official monthly World Bank Natural Rubber TSR20 benchmark.",
        extra={"sheet": "Monthly Prices", "header_match": "rubber, tsr20", "unit": "USD/kg"},
    ),
    "wb_rubber_rss3": CommoditySpec(
        commodity_key="wb_rubber_rss3",
        commodity_name="Rubber RSS3 (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_RUBBER_RSS3",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Official monthly World Bank Natural Rubber RSS3 benchmark.",
        extra={"sheet": "Monthly Prices", "header_match": "rubber, rss3", "unit": "USD/kg"},
    ),
    "wb_crude_oil_avg": CommoditySpec(
        commodity_key="wb_crude_oil_avg",
        commodity_name="Crude Oil Average (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_CRUDE_AVG",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/bbl",
        currency="USD",
        notes="Global crude oil average benchmark (Brent/Dubai/WTI equal weight).",
        extra={"sheet": "Monthly Prices", "header_match": "crude oil, average", "unit": "USD/bbl"},
    ),
    "wb_crude_oil_brent": CommoditySpec(
        commodity_key="wb_crude_oil_brent",
        commodity_name="Crude Oil Brent (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_CRUDE_BRENT",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/bbl",
        currency="USD",
        notes="Brent benchmark from World Bank Pink Sheet.",
        extra={"sheet": "Monthly Prices", "header_match": "crude oil, brent", "unit": "USD/bbl"},
    ),
    "wb_aluminum": CommoditySpec(
        commodity_key="wb_aluminum",
        commodity_name="Aluminum (World Bank Pink Sheet)",
        source_key="world_bank",
        series_code="CMO_ALUMINUM",
        native_frequency="monthly",
        supported_frequencies=["monthly"],
        default_unit="USD/mt",
        currency="USD",
        notes="LME high-grade primary aluminum price from World Bank Pink Sheet.",
        extra={"sheet": "Monthly Prices", "header_match": "aluminum", "unit": "USD/mt"},
    ),
}


class WorldBankAdapter(BaseCommodityAdapter):
    """Fetches and caches the World Bank Pink Sheet workbook briefly across calls."""

    source_key = "world_bank"
    _cache_lock = threading.Lock()
    _cached_bytes: Optional[bytes] = None
    _cached_url: Optional[str] = None
    _cached_at: float = 0.0
    _cache_ttl_sec: float = 300.0

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return list(WORLD_BANK_SERIES.values())

    def _discover_workbook_url(self) -> str:
        try:
            resp = http_get_with_retry(WORLD_BANK_LANDING_URL, timeout=20.0, min_interval_sec=0.5)
            soup = BeautifulSoup(resp.text, "lxml")
            for a in soup.find_all("a", href=True):
                href = a["href"].strip()
                if "CMO-Historical-Data-Monthly.xlsx" in href:
                    if href.startswith("http"):
                        return href
                    if href.startswith("/"):
                        return f"https://www.worldbank.org{href}"
        except Exception:
            pass
        return WORLD_BANK_FALLBACK_XLSX_URL

    def _load_workbook_bytes(self) -> Tuple[bytes, str]:
        with self._cache_lock:
            now = time.monotonic()
            if (
                self._cached_bytes is not None
                and self._cached_url is not None
                and (now - self._cached_at) < self._cache_ttl_sec
            ):
                return self._cached_bytes, self._cached_url

        url = self._discover_workbook_url()
        try:
            resp = http_get_with_retry(url, timeout=45.0, min_interval_sec=0.5)
        except Exception:
            if url != WORLD_BANK_FALLBACK_XLSX_URL:
                url = WORLD_BANK_FALLBACK_XLSX_URL
                resp = http_get_with_retry(url, timeout=45.0, min_interval_sec=0.5)
            else:
                raise

        with self._cache_lock:
            self._cached_bytes = resp.content
            self._cached_url = url
            self._cached_at = time.monotonic()
        return resp.content, url

    @staticmethod
    def _find_target_column(
        header_rows: List[Tuple[object, ...]], match_token: str
    ) -> Optional[int]:
        token = match_token.strip().lower()
        for row in header_rows:
            for idx, val in enumerate(row):
                if val is None:
                    continue
                cell = str(val).strip().lower()
                if cell == token or cell.startswith(token):
                    return idx
        return None

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
    ) -> SourceFetchResult:
        spec = WORLD_BANK_SERIES.get(commodity_key)
        if spec is None:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=commodity_key,
                commodity_name=commodity_key,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                error_code="UNSUPPORTED_COMMODITY",
                error_message=f"World Bank adapter has no series mapped for `{commodity_key}`.",
            )

        freq_note: Optional[str] = None
        if requested_frequency != "monthly":
            freq_note = (
                f"World Bank Pink Sheet publishes monthly series only; returning actual monthly "
                f"observations without fabricating {requested_frequency} values."
            )

        try:
            raw_bytes, resolved_url = self._load_workbook_bytes()
            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
            sheet_name = str(spec.extra["sheet"])
            ws = wb[sheet_name]

            rows_iter = ws.iter_rows(values_only=True)
            header_rows: List[Tuple[object, ...]] = []
            # Scan top 10 rows for headers, and track updated banner if present
            updated_banner = ""
            buffered_rows: List[Tuple[object, ...]] = []
            for idx, row in enumerate(rows_iter):
                buffered_rows.append(row)
                if idx < 10:
                    header_rows.append(row)
                    if row and row[0] and "updated on" in str(row[0]).lower():
                        updated_banner = str(row[0]).strip()
                else:
                    break

            target_col = self._find_target_column(
                header_rows[4:9] if len(header_rows) >= 9 else header_rows,
                str(spec.extra["header_match"]),
            )
            if target_col is None:
                wb.close()
                return SourceFetchResult(
                    source_key=self.source_key,
                    commodity_key=commodity_key,
                    commodity_name=spec.commodity_name,
                    status="failed",
                    requested_frequency=requested_frequency,
                    actual_frequency="monthly",
                    source_url=resolved_url,
                    error_code="SERIES_COLUMN_NOT_FOUND",
                    error_message=f"Could not locate column matching `{spec.extra['header_match']}` in sheet `{sheet_name}`.",
                )

            observations: List[NormalizedPriceObservation] = []
            skipped_invalid = 0

            def _process_row(row: Tuple[object, ...]) -> None:
                nonlocal skipped_invalid
                if not row or row[0] is None:
                    return
                period_str = str(row[0]).strip()
                m = _PERIOD_RE.match(period_str)
                if not m:
                    return
                yr, mo = int(m.group(1)), int(m.group(2))
                if not (1 <= mo <= 12):
                    skipped_invalid += 1
                    return
                obs_date = date(yr, mo, 1)
                if date_from and obs_date < date_from:
                    return
                if date_to and obs_date > date_to:
                    return
                if target_col >= len(row):
                    return
                raw_val = row[target_col]
                if raw_val is None or str(raw_val).strip() in {"", "..", "...", "N/A", "-"}:
                    return
                try:
                    val = Decimal(str(raw_val).strip())
                except InvalidOperation:
                    skipped_invalid += 1
                    return

                observations.append(
                    NormalizedPriceObservation(
                        source_key=self.source_key,
                        commodity_key=spec.commodity_key,
                        commodity_name=spec.commodity_name,
                        series_code=spec.series_code,
                        frequency="monthly",
                        observation_date=obs_date,
                        period_label=f"{yr:04d}-{mo:02d}",
                        original_value=val,
                        original_unit=str(spec.extra["unit"]),
                        original_currency=spec.currency,
                        normalized_value=val,
                        normalized_unit=str(spec.extra["unit"]),
                        normalized_currency=spec.currency,
                        source_url=resolved_url,
                        raw_metadata={
                            "sheet": sheet_name,
                            "wb_period": period_str,
                            "updated_banner": updated_banner,
                        },
                    )
                )

            for r in buffered_rows:
                _process_row(r)
            for r in rows_iter:
                _process_row(r)
            wb.close()

            observations.sort(key=lambda o: o.observation_date)
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="completed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                frequency_note=freq_note,
                observations=observations,
                records_fetched=len(observations),
                records_skipped_invalid=skipped_invalid,
                source_url=resolved_url,
            )
        except Exception as exc:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                frequency_note=freq_note,
                source_url=WORLD_BANK_LANDING_URL,
                error_code="FETCH_OR_PARSE_ERROR",
                error_message=str(exc),
            )
