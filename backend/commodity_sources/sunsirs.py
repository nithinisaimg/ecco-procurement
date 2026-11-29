"""
SunSirs China Commodity Data Group Source Adapter

Important Compliance & Integrity Rules:
- SunSirs (`http://www.sunsirs.com/uk/sdetail-month--.html`) returns
  `<meta name="robots" content="noindex,noarchive">` and enforces a
  JavaScript anti-bot gate (`HW_CHECK`).
- This adapter NEVER attempts to bypass CAPTCHAs, cookie challenges, or anti-bot
  gates.
- If `SUNSIRS_EXPORT_DIR` points to a local folder containing licensed user-exported
  CSV files (`{commodity_key}.csv` with columns `date,value,unit,currency`), those
  user-supplied files are parsed and normalized cleanly. Otherwise, the adapter
  reports `status="blocked"` honestly with remediation details.
"""

from __future__ import annotations

import csv
import os
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Dict, List, Optional

from .base import (
    BaseCommodityAdapter,
    CommoditySpec,
    NormalizedPriceObservation,
    SourceFetchResult,
    http_get_with_retry,
)

SUNSIRS_URL = "http://www.sunsirs.com/uk/sdetail-month--.html"


SUNSIRS_SERIES: Dict[str, CommoditySpec] = {
    "sunsirs_polyester_fdy": CommoditySpec(
        commodity_key="sunsirs_polyester_fdy",
        commodity_name="Polyester FDY (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_POLYESTER_FDY",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 14 ECCO Top-100 textile/lining materials.",
    ),
    "sunsirs_adipic_acid": CommoditySpec(
        commodity_key="sunsirs_adipic_acid",
        commodity_name="Adipic Acid (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_ADIPIC_ACID",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 14 ECCO Top-100 Desma polyurethane materials.",
    ),
    "sunsirs_polyamide_fdy": CommoditySpec(
        commodity_key="sunsirs_polyamide_fdy",
        commodity_name="Polyamide FDY (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_POLYAMIDE_FDY",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 10 ECCO Top-100 Gore/synthetic lining materials.",
    ),
    "sunsirs_benzene": CommoditySpec(
        commodity_key="sunsirs_benzene",
        commodity_name="Benzene (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_BENZENE",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 2 ECCO Top-100 chemical/colorant materials.",
    ),
    "sunsirs_cotton": CommoditySpec(
        commodity_key="sunsirs_cotton",
        commodity_name="Cotton (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_COTTON",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped on SunSirs in sheet alongside World Bank Cotton A Index.",
    ),
    "sunsirs_methanol": CommoditySpec(
        commodity_key="sunsirs_methanol",
        commodity_name="Methanol (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_METHANOL",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 1 ECCO Top-100 chemical material.",
    ),
}


class SunsirsAdapter(BaseCommodityAdapter):
    source_key = "sunsirs"

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return list(SUNSIRS_SERIES.values())

    def _try_local_export(
        self,
        spec: CommoditySpec,
        export_dir: Path,
        *,
        date_from: Optional[date],
        date_to: Optional[date],
        requested_frequency: str,
    ) -> Optional[SourceFetchResult]:
        if not export_dir.exists() or not export_dir.is_dir():
            return None
        candidates = [
            export_dir / f"{spec.commodity_key}.csv",
            export_dir / f"{spec.series_code.lower()}.csv",
        ]
        target_file = next((c for c in candidates if c.exists()), None)
        if not target_file:
            return None

        observations: List[NormalizedPriceObservation] = []
        skipped_invalid = 0
        with target_file.open("r", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            for row in reader:
                ds = (row.get("date") or row.get("observation_date") or "").strip()
                vs = (row.get("value") or row.get("price") or "").strip()
                if not ds or not vs:
                    continue
                try:
                    obs_date = datetime.strptime(ds[:10], "%Y-%m-%d").date()
                    val = Decimal(vs.replace(",", ""))
                except (ValueError, InvalidOperation):
                    skipped_invalid += 1
                    continue
                if date_from and obs_date < date_from:
                    continue
                if date_to and obs_date > date_to:
                    continue
                unit = (row.get("unit") or spec.default_unit).strip()
                currency = (row.get("currency") or spec.currency).strip()
                observations.append(
                    NormalizedPriceObservation(
                        source_key="sunsirs",
                        commodity_key=spec.commodity_key,
                        commodity_name=spec.commodity_name,
                        series_code=spec.series_code,
                        frequency=requested_frequency,
                        observation_date=obs_date,
                        period_label=obs_date.strftime("%Y-%m"),
                        original_value=val,
                        original_unit=unit,
                        original_currency=currency,
                        normalized_value=val,
                        normalized_unit=unit,
                        normalized_currency=currency,
                        source_url=str(target_file),
                        raw_metadata={"ingestion_mode": "local_user_export_csv"},
                    )
                )

        return SourceFetchResult(
            source_key="sunsirs",
            commodity_key=spec.commodity_key,
            commodity_name=spec.commodity_name,
            status="completed",
            requested_frequency=requested_frequency,
            actual_frequency=requested_frequency,
            observations=sorted(observations, key=lambda o: o.observation_date),
            records_fetched=len(observations),
            records_skipped_invalid=skipped_invalid,
            source_url=str(target_file),
        )

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
    ) -> SourceFetchResult:
        spec = SUNSIRS_SERIES.get(
            commodity_key,
            CommoditySpec(
                commodity_key=commodity_key,
                commodity_name=commodity_key,
                source_key="sunsirs",
                series_code=commodity_key.upper(),
                native_frequency="monthly",
                supported_frequencies=["monthly"],
                default_unit="CNY/mt",
                currency="CNY",
            ),
        )

        export_dir_env = os.getenv("SUNSIRS_EXPORT_DIR", "").strip()
        if export_dir_env:
            local_res = self._try_local_export(
                spec,
                Path(export_dir_env),
                date_from=date_from,
                date_to=date_to,
                requested_frequency=requested_frequency,
            )
            if local_res is not None:
                return local_res

        # Probe SunSirs once to report exact server status cleanly without bypassing gates
        observed_note = ""
        try:
            resp = http_get_with_retry(SUNSIRS_URL, timeout=15.0, max_attempts=1, min_interval_sec=0.5)
            body = resp.text[:1200]
            if "noindex" in body.lower() or "hw_check" in body.lower():
                observed_note = (
                    "SunSirs returned `<meta name='robots' content='noindex,noarchive'>` and an "
                    "`HW_CHECK` JavaScript anti-bot cookie challenge."
                )
            else:
                observed_note = "SunSirs HTML page did not expose structured public time-series endpoints."
        except Exception as exc:
            observed_note = f"SunSirs endpoint unreachable or rejected automated client: {exc}"

        return SourceFetchResult(
            source_key="sunsirs",
            commodity_key=spec.commodity_key,
            commodity_name=spec.commodity_name,
            status="blocked",
            requested_frequency=requested_frequency,
            actual_frequency="monthly",
            source_url=SUNSIRS_URL,
            error_code="ANTIBOT_NOINDEX_BLOCKED",
            error_message=(
                f"{observed_note} Automated anti-bot bypass is disallowed by policy. "
                "Place exported CSVs in `SUNSIRS_EXPORT_DIR` or compare against World Bank public benchmarks."
            ),
        )
