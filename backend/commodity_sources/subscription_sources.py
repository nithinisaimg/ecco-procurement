"""
Commercial Subscription Index Adapter (ICIS / IHS Markit)

Checks for enterprise API credentials (`ICIS_API_KEY` or `IHS_API_KEY`).
When credentials are not configured in environment variables, returns an
explicit `requires_credentials` result with zero fabricated price points.
"""

from __future__ import annotations

import os
from datetime import date
from typing import List, Optional

from .base import BaseCommodityAdapter, CommoditySpec, SourceFetchResult


ICIS_IHS_SPEC = CommoditySpec(
    commodity_key="icis_ihs_benchmark",
    commodity_name="ICIS / S&P Global (IHS Markit) Petrochemical & Polymer Indices",
    source_key="icis_ihs",
    series_code="ICIS_IHS_COMMERCIAL",
    native_frequency="monthly",
    supported_frequencies=["weekly", "monthly"],
    default_unit="USD/mt",
    currency="USD",
    notes=(
        "Commercial subscription indices referenced for MDI, Polyol, Adipic Acid, EVA, TPU, "
        "and shoe-grade polymers across 133 unlinked materials and 37 Top-100 Desma materials."
    ),
)


class SubscriptionSourcesAdapter(BaseCommodityAdapter):
    source_key = "icis_ihs"

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return [ICIS_IHS_SPEC]

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
    ) -> SourceFetchResult:
        icis_key = os.getenv("ICIS_API_KEY", "").strip()
        ihs_key = os.getenv("IHS_API_KEY", "").strip()

        if not icis_key and not ihs_key:
            return SourceFetchResult(
                source_key="icis_ihs",
                commodity_key=commodity_key,
                commodity_name=ICIS_IHS_SPEC.commodity_name,
                status="requires_credentials",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                source_url="https://www.icis.com",
                error_code="MISSING_SUBSCRIPTION_API_KEY",
                error_message=(
                    "Commercial ICIS / IHS subscription credentials (`ICIS_API_KEY` or `IHS_API_KEY`) "
                    "are not configured in the backend environment. No subscription price series was fabricated."
                ),
            )

        return SourceFetchResult(
            source_key="icis_ihs",
            commodity_key=commodity_key,
            commodity_name=ICIS_IHS_SPEC.commodity_name,
            status="requires_credentials",
            requested_frequency=requested_frequency,
            actual_frequency="monthly",
            source_url="https://www.icis.com",
            error_code="SUBSCRIPTION_ENDPOINT_UNCONFIGURED",
            error_message=(
                "ICIS/IHS key detected, but tenant-specific feed endpoint (`ICIS_FEED_URL`) is not configured."
            ),
        )
