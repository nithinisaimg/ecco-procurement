"""Modular external commodity price & market data source adapters."""

from .base import (
    BaseCommodityAdapter,
    CommoditySpec,
    NormalizedPriceObservation,
    SourceFetchResult,
)
from .registry import (
    get_adapter_for_source,
    get_commodity_spec,
    list_all_commodity_specs,
    list_automated_commodity_specs,
    resolve_adapter_and_spec,
)
from .sunsirs import SunsirsAdapter

__all__ = [
    "BaseCommodityAdapter",
    "CommoditySpec",
    "NormalizedPriceObservation",
    "SourceFetchResult",
    "SunsirsAdapter",
    "get_adapter_for_source",
    "get_commodity_spec",
    "list_all_commodity_specs",
    "list_automated_commodity_specs",
    "resolve_adapter_and_spec",
]
