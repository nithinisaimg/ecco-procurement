"""
FRED (Federal Reserve Economic Data — St. Louis Fed) Source Adapter

Retrieves `WPU09120325`:
"Producer Price Index by Commodity: Pulp, Paper, and Allied Products:
Corrugated Recyclable Paper" (Index 1982=100, Monthly).

Uses official FRED REST API when `FRED_API_KEY` env var is present,
or the official public `fredgraph.csv` download endpoint (allowed by
fred.stlouisfed.org/robots.txt with Crawl-delay: 1).
"""

from __future__ import annotations

import csv
import io
import os
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import List, Optional

from .base import (
    BaseCommodityAdapter,
    CommoditySpec,
    NormalizedPriceObservation,
    SourceFetchResult,
    http_get_with_retry,
)

FRED_SERIES_ID = "WPU09120325"
FRED_CSV_URL = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={FRED_SERIES_ID}"
FRED_SERIES_PAGE_URL = f"https://fred.stlouisfed.org/series/{FRED_SERIES_ID}"


FRED_SPEC = CommoditySpec(
    commodity_key="fred_wpu09120325",
    commodity_name="Corrugated Recyclable Paper PPI (FRED WPU09120325)",
    source_key="fred",
    series_code=FRED_SERIES_ID,
    native_frequency="monthly",
    supported_frequencies=["monthly"],
    default_unit="Index (1982=100)",
    currency="USD",
    notes="Mapped for Top-100 Sales Emballage / packaging materials from Graphisleader Packaging.",
)


class FredAdapter(BaseCommodityAdapter):
    source_key = "fred"

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return [FRED_SPEC]

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
    ) -> SourceFetchResult:
        if commodity_key != FRED_SPEC.commodity_key:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=commodity_key,
                commodity_name=commodity_key,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                error_code="UNSUPPORTED_COMMODITY",
                error_message=f"FRED adapter only handles `{FRED_SPEC.commodity_key}`, got `{commodity_key}`.",
            )

        freq_note: Optional[str] = None
        if requested_frequency != "monthly":
            freq_note = (
                f"FRED series {FRED_SERIES_ID} publishes monthly PPI observations only; "
                f"returning actual monthly points without interpolating {requested_frequency} values."
            )

        api_key = os.getenv("FRED_API_KEY", "").strip()
        observations: List[NormalizedPriceObservation] = []
        skipped_invalid = 0

        try:
            if api_key:
                api_url = (
                    "https://api.stlouisfed.org/fred/series/observations"
                    f"?series_id={FRED_SERIES_ID}&api_key={api_key}&file_type=json"
                )
                if date_from:
                    api_url += f"&observation_start={date_from.isoformat()}"
                if date_to:
                    api_url += f"&observation_end={date_to.isoformat()}"
                resp = http_get_with_retry(api_url, timeout=25.0, min_interval_sec=1.0)
                payload = resp.json()
                raw_obs = payload.get("observations", [])
                source_url = FRED_SERIES_PAGE_URL
                mode = "fred_api_json"
                rows_iter = ((item.get("date"), item.get("value")) for item in raw_obs)
            else:
                resp = http_get_with_retry(FRED_CSV_URL, timeout=25.0, min_interval_sec=1.1)
                reader = csv.reader(io.StringIO(resp.text))
                header = next(reader, None)
                if not header or len(header) < 2:
                    raise ValueError(f"Unexpected FRED CSV header: {header}")
                source_url = FRED_CSV_URL
                mode = "fred_public_csv"
                rows_iter = ((r[0], r[1]) for r in reader if len(r) >= 2)

            for raw_date, raw_val in rows_iter:
                ds = (raw_date or "").strip()
                vs = (raw_val or "").strip()
                if not ds or vs in {"", "."}:
                    continue
                try:
                    obs_date = datetime.strptime(ds, "%Y-%m-%d").date()
                except ValueError:
                    skipped_invalid += 1
                    continue
                if date_from and obs_date < date_from:
                    continue
                if date_to and obs_date > date_to:
                    continue
                try:
                    val = Decimal(vs)
                except InvalidOperation:
                    skipped_invalid += 1
                    continue

                observations.append(
                    NormalizedPriceObservation(
                        source_key=self.source_key,
                        commodity_key=FRED_SPEC.commodity_key,
                        commodity_name=FRED_SPEC.commodity_name,
                        series_code=FRED_SERIES_ID,
                        frequency="monthly",
                        observation_date=obs_date,
                        period_label=obs_date.strftime("%Y-%m"),
                        original_value=val,
                        original_unit="index_1982_100",
                        original_currency="USD",
                        normalized_value=val,
                        normalized_unit="index_1982_100",
                        normalized_currency="USD",
                        source_url=source_url,
                        raw_metadata={"fetch_mode": mode},
                    )
                )

            observations.sort(key=lambda o: o.observation_date)
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=FRED_SPEC.commodity_key,
                commodity_name=FRED_SPEC.commodity_name,
                status="completed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                frequency_note=freq_note,
                observations=observations,
                records_fetched=len(observations),
                records_skipped_invalid=skipped_invalid,
                source_url=source_url,
            )
        except Exception as exc:
            return SourceFetchResult(
                source_key=self.source_key,
                commodity_key=FRED_SPEC.commodity_key,
                commodity_name=FRED_SPEC.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                frequency_note=freq_note,
                source_url=FRED_CSV_URL,
                error_code="FETCH_OR_PARSE_ERROR",
                error_message=str(exc),
            )
