"""
Commodity Source Adapter Registry

Maps every canonical `commodity_series_key` and `source_key` to its adapter and
metadata contract. Ensures clean extensibility for adding future commodity sources.
"""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

from .anrpc import AnrpcAdapter
from .base import BaseCommodityAdapter, CommoditySpec
from .fred import FredAdapter
from .subscription_sources import SubscriptionSourcesAdapter
from .sunsirs import SunsirsAdapter
from .world_bank import WorldBankAdapter

_ADAPTERS: List[BaseCommodityAdapter] = [
    WorldBankAdapter(),
    FredAdapter(),
    AnrpcAdapter(),
    SunsirsAdapter(),
    SubscriptionSourcesAdapter(),
]

_ADAPTER_BY_SOURCE: Dict[str, BaseCommodityAdapter] = {
    a.source_key: a for a in _ADAPTERS
}

_SPEC_BY_COMMODITY: Dict[str, CommoditySpec] = {}
for _adapter in _ADAPTERS:
    for _spec in _adapter.list_supported_commodities():
        _SPEC_BY_COMMODITY[_spec.commodity_key] = _spec


def get_adapter_for_source(source_key: str) -> Optional[BaseCommodityAdapter]:
    return _ADAPTER_BY_SOURCE.get(source_key)


def get_commodity_spec(commodity_key: str) -> Optional[CommoditySpec]:
    return _SPEC_BY_COMMODITY.get(commodity_key)


def resolve_adapter_and_spec(
    commodity_key: str,
) -> Tuple[Optional[BaseCommodityAdapter], Optional[CommoditySpec]]:
    spec = _SPEC_BY_COMMODITY.get(commodity_key)
    if spec is None:
        return None, None
    return _ADAPTER_BY_SOURCE.get(spec.source_key), spec


def list_all_commodity_specs() -> List[CommoditySpec]:
    return list(_SPEC_BY_COMMODITY.values())


def list_automated_commodity_specs() -> List[CommoditySpec]:
    """Series backed by verified live public feeds (World Bank, FRED, ANRPC) or configured SunSirs feeds."""
    allowed = {"world_bank", "fred", "anrpc"}
    if SunsirsAdapter.is_configured():
        allowed.add("sunsirs")
    return [
        spec
        for spec in _SPEC_BY_COMMODITY.values()
        if spec.source_key in allowed
    ]
