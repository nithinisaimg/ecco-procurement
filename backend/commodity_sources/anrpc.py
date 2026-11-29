"""
ANRPC (Association of Natural Rubber Producing Countries) Source Adapter

Fetches:
1. Live daily physical market table (`Physical Market (US$KG)`) from
   `https://www.anrpc.org/anrpc-daily-price` (`SMR 20`, `STR 20`, `SIR 20`, `BKK (RSS3)`).
2. Downloadable daily historical Excel workbook linked on that page (`US cents/kg`
   normalized to `USD/kg` while preserving exact original values & units).

Supports genuine `daily` observations, and derives genuine `weekly` / `monthly`
period averages strictly from observed daily data when requested (never fabricating
missing dates).
"""

from __future__ import annotations

import io
import re
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta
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

ANRPC_DAILY_URL = "https://www.anrpc.org/anrpc-daily-price"
_DATE_DMY_RE = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{4})$")


ANRPC_SERIES: Dict[str, CommoditySpec] = {
    "anrpc_rss3": CommoditySpec(
        commodity_key="anrpc_rss3",
        commodity_name="Natural Rubber Bangkok RSS3 (ANRPC)",
        source_key="anrpc",
        series_code="ANRPC_BKK_RSS3",
        native_frequency="daily",
        supported_frequencies=["daily", "weekly", "monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Mapped directly for 14 ECCO Top-100 sole & natural rubber compounds.",
        extra={"html_label": "bkk (rss3)", "xlsx_col": "bangkok rss 3"},
    ),
    "anrpc_smr20": CommoditySpec(
        commodity_key="anrpc_smr20",
        commodity_name="Natural Rubber SMR20 (ANRPC)",
        source_key="anrpc",
        series_code="ANRPC_KL_SMR20",
        native_frequency="daily",
        supported_frequencies=["daily", "weekly", "monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Kuala Lumpur SMR20 daily natural rubber physical price.",
        extra={"html_label": "smr 20", "xlsx_col": "kuala lumpur smr20"},
    ),
    "anrpc_str20": CommoditySpec(
        commodity_key="anrpc_str20",
        commodity_name="Natural Rubber STR20 (ANRPC)",
        source_key="anrpc",
        series_code="ANRPC_BKK_STR20",
        native_frequency="daily",
        supported_frequencies=["daily", "weekly", "monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Bangkok STR20 daily natural rubber physical price.",
        extra={"html_label": "str 20", "xlsx_col": "bangkok str20"},
    ),
    "anrpc_sir20": CommoditySpec(
        commodity_key="anrpc_sir20",
        commodity_name="Natural Rubber SIR20 (ANRPC)",
        source_key="anrpc",
        series_code="ANRPC_SIR20",
        native_frequency="daily",
        supported_frequencies=["daily", "weekly", "monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Indonesian SIR20 daily physical rubber benchmark from live ANRPC table.",
        extra={"html_label": "sir 20", "xlsx_col": None},
    ),
    "anrpc_latex_my": CommoditySpec(
        commodity_key="anrpc_latex_my",
        commodity_name="Natural Rubber Latex Malaysia (ANRPC)",
        source_key="anrpc",
        series_code="ANRPC_LATEX_MY",
        native_frequency="daily",
        supported_frequencies=["daily", "weekly", "monthly"],
        default_unit="USD/kg",
        currency="USD",
        notes="Malaysia latex daily price from downloadable ANRPC Excel series.",
        extra={"html_label": None, "xlsx_col": "latex malaysia"},
    ),
}


class AnrpcAdapter(BaseCommodityAdapter):
    source_key = "anrpc"
    _cache_lock = threading.Lock()
    _cached_html: Optional[str] = None
    _cached_xlsx: Optional[bytes] = None
    _cached_xlsx_url: Optional[str] = None
    _cached_at: float = 0.0
    _cache_ttl_sec: float = 300.0

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return list(ANRPC_SERIES.values())

    def _load_anrpc_payloads(self) -> Tuple[str, Optional[bytes], Optional[str]]:
        with self._cache_lock:
            now = time.monotonic()
            if self._cached_html is not None and (now - self._cached_at) < self._cache_ttl_sec:
                return self._cached_html, self._cached_xlsx, self._cached_xlsx_url

        html_resp = http_get_with_retry(ANRPC_DAILY_URL, timeout=25.0, min_interval_sec=0.8)
        html_text = html_resp.text
        soup = BeautifulSoup(html_text, "lxml")

        xlsx_url: Optional[str] = None
        for a in soup.find_all("a", href=True):
            href = a["href"].strip()
            if ".xlsx" in href.lower():
                xlsx_url = href
                break

        xlsx_bytes: Optional[bytes] = None
        if xlsx_url:
            try:
                xresp = http_get_with_retry(xlsx_url, timeout=30.0, min_interval_sec=0.8)
                xlsx_bytes = xresp.content
            except Exception:
                xlsx_bytes = None

        with self._cache_lock:
            self._cached_html = html_text
            self._cached_xlsx = xlsx_bytes
            self._cached_xlsx_url = xlsx_url
            self._cached_at = time.monotonic()

        return html_text, xlsx_bytes, xlsx_url

    @staticmethod
    def _parse_html_table(
        html_text: str, spec: CommoditySpec
    ) -> List[NormalizedPriceObservation]:
        target_label = spec.extra.get("html_label")
        if not target_label:
            return []

        soup = BeautifulSoup(html_text, "lxml")
        observations: List[NormalizedPriceObservation] = []
        for table in soup.find_all("table"):
            rows = table.find_all("tr")
            if not rows:
                continue
            headers = [c.get_text(" ", strip=True) for c in rows[0].find_all(["th", "td"])]
            date_cols: List[Tuple[int, date]] = []
            for idx, h in enumerate(headers):
                m = _DATE_DMY_RE.match(h.strip())
                if m:
                    day, mo, yr = int(m.group(1)), int(m.group(2)), int(m.group(3))
                    try:
                        date_cols.append((idx, date(yr, mo, day)))
                    except ValueError:
                        continue
            if not date_cols:
                continue

            for tr in rows[1:]:
                cells = [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
                if not cells:
                    continue
                row_label = cells[0].strip().lower()
                if row_label != target_label:
                    continue
                for col_idx, obs_date in date_cols:
                    if col_idx >= len(cells):
                        continue
                    raw_str = cells[col_idx].replace(",", "").strip()
                    if not raw_str or raw_str in {"-", "--", "N/A"}:
                        continue
                    try:
                        val = Decimal(raw_str)
                    except InvalidOperation:
                        continue
                    observations.append(
                        NormalizedPriceObservation(
                            source_key="anrpc",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            series_code=spec.series_code,
                            frequency="daily",
                            observation_date=obs_date,
                            period_label=obs_date.isoformat(),
                            original_value=val,
                            original_unit="USD/kg",
                            original_currency="USD",
                            normalized_value=val,
                            normalized_unit="USD/kg",
                            normalized_currency="USD",
                            source_url=ANRPC_DAILY_URL,
                            raw_metadata={"anrpc_origin": "live_html_table"},
                        )
                    )
        return observations

    @staticmethod
    def _parse_xlsx_archive(
        xlsx_bytes: Optional[bytes],
        xlsx_url: Optional[str],
        spec: CommoditySpec,
    ) -> List[NormalizedPriceObservation]:
        target_col_name = spec.extra.get("xlsx_col")
        if not xlsx_bytes or not target_col_name:
            return []

        wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes), read_only=True, data_only=True)
        ws = wb[wb.sheetnames[0]]
        rows_iter = ws.iter_rows(values_only=True)
        header = next(rows_iter, None)
        if not header:
            wb.close()
            return []

        target_col_idx: Optional[int] = None
        for idx, h in enumerate(header):
            if h and str(h).strip().lower() == target_col_name:
                target_col_idx = idx
                break
        if target_col_idx is None:
            wb.close()
            return []

        observations: List[NormalizedPriceObservation] = []
        for row in rows_iter:
            if not row or row[0] is None or target_col_idx >= len(row):
                continue
            raw_dt = row[0]
            obs_date: Optional[date] = None
            if isinstance(raw_dt, datetime):
                obs_date = raw_dt.date()
            elif isinstance(raw_dt, date):
                obs_date = raw_dt
            else:
                s = str(raw_dt).strip()
                for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y-%m-%d %H:%M:%S"):
                    try:
                        obs_date = datetime.strptime(s, fmt).date()
                        break
                    except ValueError:
                        continue
            if obs_date is None:
                continue

            raw_val = row[target_col_idx]
            if raw_val is None or str(raw_val).strip() in {"", "-", "N/A"}:
                continue
            try:
                cents_val = Decimal(str(raw_val).strip())
            except InvalidOperation:
                continue

            usd_val = (cents_val / Decimal("100")).quantize(Decimal("0.0001"))
            observations.append(
                NormalizedPriceObservation(
                    source_key="anrpc",
                    commodity_key=spec.commodity_key,
                    commodity_name=spec.commodity_name,
                    series_code=spec.series_code,
                    frequency="daily",
                    observation_date=obs_date,
                    period_label=obs_date.isoformat(),
                    original_value=cents_val,
                    original_unit="US cents/kg",
                    original_currency="USD",
                    normalized_value=usd_val,
                    normalized_unit="USD/kg",
                    normalized_currency="USD",
                    source_url=xlsx_url or ANRPC_DAILY_URL,
                    raw_metadata={
                        "anrpc_origin": "historical_xlsx_archive",
                        "conversion": "US_cents_per_kg / 100 -> USD/kg",
                    },
                )
            )
        wb.close()
        return observations

    @staticmethod
    def _aggregate_from_daily(
        daily_obs: List[NormalizedPriceObservation],
        target_freq: str,
        spec: CommoditySpec,
    ) -> List[NormalizedPriceObservation]:
        buckets: Dict[date, List[NormalizedPriceObservation]] = defaultdict(list)
        for obs in daily_obs:
            if target_freq == "monthly":
                bucket_dt = obs.observation_date.replace(day=1)
            else:  # weekly -> Monday of ISO week
                bucket_dt = obs.observation_date - timedelta(
                    days=obs.observation_date.weekday()
                )
            buckets[bucket_dt].append(obs)

        aggregated: List[NormalizedPriceObservation] = []
        for bucket_dt in sorted(buckets.keys()):
            group = buckets[bucket_dt]
            avg_norm = (
                sum((o.normalized_value for o in group), Decimal("0"))
                / Decimal(len(group))
            ).quantize(Decimal("0.0001"))
            period_label = (
                bucket_dt.strftime("%Y-%m")
                if target_freq == "monthly"
                else bucket_dt.strftime("%Y-W%W")
            )
            aggregated.append(
                NormalizedPriceObservation(
                    source_key="anrpc",
                    commodity_key=spec.commodity_key,
                    commodity_name=spec.commodity_name,
                    series_code=spec.series_code,
                    frequency=target_freq,
                    observation_date=bucket_dt,
                    period_label=period_label,
                    original_value=avg_norm,
                    original_unit="USD/kg",
                    original_currency="USD",
                    normalized_value=avg_norm,
                    normalized_unit="USD/kg",
                    normalized_currency="USD",
                    source_url=group[-1].source_url,
                    raw_metadata={
                        "aggregated_from_daily_count": len(group),
                        "daily_date_min": min(o.observation_date for o in group).isoformat(),
                        "daily_date_max": max(o.observation_date for o in group).isoformat(),
                    },
                )
            )
        return aggregated

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "daily",
    ) -> SourceFetchResult:
        spec = ANRPC_SERIES.get(commodity_key)
        if spec is None:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=commodity_key,
                commodity_name=commodity_key,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="daily",
                error_code="UNSUPPORTED_COMMODITY",
                error_message=f"ANRPC adapter does not recognize `{commodity_key}`.",
            )

        try:
            html_text, xlsx_bytes, xlsx_url = self._load_anrpc_payloads()
            xlsx_obs = self._parse_xlsx_archive(xlsx_bytes, xlsx_url, spec)
            html_obs = self._parse_html_table(html_text, spec)

            # Deduplicate same date keeping live HTML table (USD/kg) over archive if identical date
            by_date: Dict[date, NormalizedPriceObservation] = {}
            for o in xlsx_obs:
                by_date[o.observation_date] = o
            for o in html_obs:
                by_date[o.observation_date] = o

            daily_obs = [
                o
                for dt, o in sorted(by_date.items(), key=lambda x: x[0])
                if (date_from is None or dt >= date_from)
                and (date_to is None or dt <= date_to)
            ]

            warnings: List[str] = []
            actual_freq = "daily"
            final_obs = daily_obs

            if requested_frequency in {"weekly", "monthly"} and daily_obs:
                final_obs = self._aggregate_from_daily(
                    daily_obs, requested_frequency, spec
                )
                actual_freq = requested_frequency
                warnings.append(
                    f"Computed {requested_frequency} averages strictly from {len(daily_obs)} observed ANRPC daily records."
                )

            if not final_obs and date_from:
                warnings.append(
                    "ANRPC public archive covers Jan-Dec 2025 plus latest 2 live HTML daily table dates; "
                    "no ANRPC observations fell inside the requested window."
                )

            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="completed",
                requested_frequency=requested_frequency,
                actual_frequency=actual_freq,
                observations=final_obs,
                records_fetched=len(final_obs),
                source_url=ANRPC_DAILY_URL,
                warnings=warnings,
            )
        except Exception as exc:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="daily",
                source_url=ANRPC_DAILY_URL,
                error_code="FETCH_OR_PARSE_ERROR",
                error_message=str(exc),
            )
