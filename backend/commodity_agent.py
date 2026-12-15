"""
ECCO Procurement Intelligence — LangGraph Commodity Intelligence Orchestration Agent

Orchestrates multi-step external commodity data ingestion via LangGraph `StateGraph`
and strictly scoped LangChain `@tool` primitives:
1. Read commodity mappings (`read_commodity_mappings`)
2. Identify source adapter & frequency contract (`identify_source_adapter`)
3. Fetch live source data (`fetch_commodity_source`)
4. Parse & validate numeric/date/unit integrity (`parse_and_validate_observations`)
5. Normalize, deduplicate & store in PostgreSQL (`normalize_and_persist_prices`)
6. Refresh the dedicated RAG knowledge base (`refresh_knowledge_base`)

Supports asynchronous background execution, real-time stage tracking per commodity,
and concurrent duplicate-job prevention.
"""

from __future__ import annotations

import logging
import operator
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated, Any, Dict, List, Optional, TypedDict

from langchain_core.tools import tool
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from commodity_intel_models import (
    commodity_prices,
    normalized_mappings,
    retrieval_job_items,
    retrieval_jobs,
    source_registry,
)
from commodity_sources import (
    NormalizedPriceObservation,
    SourceFetchResult,
    SunsirsAdapter,
    get_commodity_spec,
    list_all_commodity_specs,
    list_automated_commodity_specs,
    resolve_adapter_and_spec,
)
from database import engine

logger = logging.getLogger(__name__)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ---------------------------------------------------------------------------
# Strictly Scoped LangChain Tools (No Arbitrary SQL / Shell Execution)
# ---------------------------------------------------------------------------


class MappingQueryInput(BaseModel):
    commodity_keys: Optional[List[str]] = Field(
        default=None, description="Specific canonical commodity_series_key values to inspect."
    )
    source_keys: Optional[List[str]] = Field(
        default=None, description="Specific source_key values (world_bank, fred, anrpc, sunsirs)."
    )
    include_non_automated: bool = Field(
        default=False,
        description="Whether to include blocked/subscription sources like sunsirs or icis_ihs.",
    )


@tool("read_commodity_mappings", args_schema=MappingQueryInput)
def read_commodity_mappings_tool(
    commodity_keys: Optional[List[str]] = None,
    source_keys: Optional[List[str]] = None,
    include_non_automated: bool = False,
) -> Dict[str, Any]:
    """Read ECCO commodity mappings from PostgreSQL and resolve runnable benchmark series."""
    all_specs = {s.commodity_key: s for s in list_all_commodity_specs()}

    with engine.connect() as conn:
        stmt = select(
            normalized_mappings.c.source_key,
            normalized_mappings.c.commodity_series_key,
            normalized_mappings.c.normalized_commodity_name,
            func.count(normalized_mappings.c.mapping_id).label("material_count"),
            func.coalesce(func.sum(normalized_mappings.c.spend_amount), 0).label("total_spend"),
        ).where(normalized_mappings.c.commodity_series_key.isnot(None))

        if commodity_keys:
            stmt = stmt.where(normalized_mappings.c.commodity_series_key.in_(commodity_keys))
        if source_keys:
            stmt = stmt.where(normalized_mappings.c.source_key.in_(source_keys))

        rows = conn.execute(
            stmt.group_by(
                normalized_mappings.c.source_key,
                normalized_mappings.c.commodity_series_key,
                normalized_mappings.c.normalized_commodity_name,
            )
        ).fetchall()

    automated_sources = {"world_bank", "fred", "anrpc"}
    if SunsirsAdapter.is_configured():
        automated_sources.add("sunsirs")

    selected_items: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        ckey = r.commodity_series_key
        spec = all_specs.get(ckey)
        if not spec:
            continue
        if not include_non_automated and spec.source_key not in automated_sources:
            if not (commodity_keys and ckey in commodity_keys) and not (
                source_keys and spec.source_key in source_keys
            ):
                continue
        selected_items[ckey] = {
            "commodity_key": ckey,
            "commodity_name": spec.commodity_name,
            "source_key": spec.source_key,
            "material_count": int(r.material_count),
            "total_spend": float(r.total_spend or 0),
        }

    # Include explicitly requested series OR all automated live benchmark series when running full sync
    if commodity_keys:
        for ckey in commodity_keys:
            if ckey not in selected_items and ckey in all_specs:
                spec = all_specs[ckey]
                selected_items[ckey] = {
                    "commodity_key": ckey,
                    "commodity_name": spec.commodity_name,
                    "source_key": spec.source_key,
                    "material_count": 0,
                    "total_spend": 0.0,
                }
    elif not source_keys or any(s in automated_sources for s in source_keys):
        target_sources = set(source_keys) if source_keys else automated_sources
        for spec in list_automated_commodity_specs():
            if spec.source_key in target_sources and spec.commodity_key not in selected_items:
                selected_items[spec.commodity_key] = {
                    "commodity_key": spec.commodity_key,
                    "commodity_name": spec.commodity_name,
                    "source_key": spec.source_key,
                    "material_count": 0,
                    "total_spend": 0.0,
                }

    return {
        "items": sorted(
            selected_items.values(),
            key=lambda x: (-x["total_spend"], x["commodity_key"]),
        )
    }


@tool("identify_source_adapter")
def identify_source_adapter_tool(commodity_key: str) -> Dict[str, Any]:
    """Identify the external source adapter and supported frequencies for a commodity key."""
    adapter, spec = resolve_adapter_and_spec(commodity_key)
    if not adapter or not spec:
        return {
            "found": False,
            "commodity_key": commodity_key,
            "reason": f"No source adapter registered for `{commodity_key}`.",
        }
    return {
        "found": True,
        "commodity_key": spec.commodity_key,
        "commodity_name": spec.commodity_name,
        "source_key": spec.source_key,
        "series_code": spec.series_code,
        "native_frequency": spec.native_frequency,
        "supported_frequencies": spec.supported_frequencies,
        "default_unit": spec.default_unit,
    }


@tool("fetch_commodity_source")
def fetch_commodity_source_tool(
    commodity_key: str,
    date_from_iso: Optional[str] = None,
    date_to_iso: Optional[str] = None,
    frequency: str = "monthly",
) -> Dict[str, Any]:
    """Retrieve structured observations from the external commodity source adapter."""
    adapter, _ = resolve_adapter_and_spec(commodity_key)
    if adapter is None:
        return SourceFetchResult(
            source_key="unmapped",
            commodity_key=commodity_key,
            commodity_name=commodity_key,
            status="failed",
            requested_frequency=frequency,
            actual_frequency=frequency,
            error_code="NO_ADAPTER",
            error_message=f"No adapter found for `{commodity_key}`.",
        ).model_dump(mode="json")

    d_from = date.fromisoformat(date_from_iso) if date_from_iso else None
    d_to = date.fromisoformat(date_to_iso) if date_to_iso else None
    res = adapter.fetch_observations(
        commodity_key,
        date_from=d_from,
        date_to=d_to,
        requested_frequency=frequency,
    )
    return res.model_dump(mode="json")


@tool("parse_and_validate_observations")
def parse_and_validate_observations_tool(fetch_payload: Dict[str, Any]) -> Dict[str, Any]:
    """Validate observation numeric bounds, non-null units/dates, and provenance completeness."""
    raw_obs = fetch_payload.get("observations") or []
    valid_obs: List[Dict[str, Any]] = []
    rejected = 0

    for item in raw_obs:
        try:
            obs = NormalizedPriceObservation.model_validate(item)
            if obs.normalized_value < 0:
                rejected += 1
                continue
            if not obs.original_unit or not obs.source_url:
                rejected += 1
                continue
            valid_obs.append(obs.model_dump(mode="json"))
        except Exception:
            rejected += 1

    return {
        "valid_observations": valid_obs,
        "valid_count": len(valid_obs),
        "rejected_count": rejected,
        "date_min": valid_obs[0]["observation_date"] if valid_obs else None,
        "date_max": valid_obs[-1]["observation_date"] if valid_obs else None,
    }


@tool("normalize_and_persist_prices")
def normalize_and_persist_prices_tool(
    commodity_key: str,
    source_key: str,
    valid_observations: List[Dict[str, Any]],
    job_id: str,
) -> Dict[str, int]:
    """Deduplicate and persist validated commodity observations into PostgreSQL `commodity_intel.commodity_prices`."""
    if not valid_observations:
        return {"inserted": 0, "updated": 0, "skipped": 0}

    now = _utc_now()
    freqs = {o["frequency"] for o in valid_observations}

    with engine.begin() as conn:
        existing_rows = conn.execute(
            select(
                commodity_prices.c.source_key,
                commodity_prices.c.commodity_key,
                commodity_prices.c.frequency,
                commodity_prices.c.observation_date,
                commodity_prices.c.original_unit,
                commodity_prices.c.normalized_value,
            ).where(
                and_(
                    commodity_prices.c.source_key == source_key,
                    commodity_prices.c.commodity_key == commodity_key,
                    commodity_prices.c.frequency.in_(freqs),
                )
            )
        ).fetchall()

        existing_map = {
            (
                r.source_key,
                r.commodity_key,
                r.frequency,
                r.observation_date,
                r.original_unit,
            ): Decimal(str(r.normalized_value))
            for r in existing_rows
        }

        inserted = 0
        updated = 0
        skipped = 0
        to_upsert: List[Dict[str, Any]] = []

        for item in valid_observations:
            obs_date = (
                date.fromisoformat(item["observation_date"])
                if isinstance(item["observation_date"], str)
                else item["observation_date"]
            )
            norm_val = Decimal(str(item["normalized_value"]))
            orig_val = Decimal(str(item["original_value"]))
            key_tuple = (
                item["source_key"],
                item["commodity_key"],
                item["frequency"],
                obs_date,
                item["original_unit"],
            )

            prev_val = existing_map.get(key_tuple)
            if prev_val is not None:
                if prev_val.quantize(Decimal("0.0001")) == norm_val.quantize(
                    Decimal("0.0001")
                ):
                    skipped += 1
                    continue
                updated += 1
            else:
                inserted += 1

            to_upsert.append(
                {
                    "source_key": item["source_key"],
                    "commodity_key": item["commodity_key"],
                    "commodity_name": item["commodity_name"],
                    "series_code": item["series_code"],
                    "frequency": item["frequency"],
                    "observation_date": obs_date,
                    "period_label": item["period_label"],
                    "original_value": orig_val,
                    "original_unit": item["original_unit"],
                    "original_currency": item["original_currency"],
                    "normalized_value": norm_val,
                    "normalized_unit": item["normalized_unit"],
                    "normalized_currency": item["normalized_currency"],
                    "source_url": item["source_url"],
                    "retrieval_timestamp": now,
                    "job_id": job_id,
                    "raw_metadata": item.get("raw_metadata") or {},
                }
            )

        # Upsert changed or new observations cleanly in chunks
        chunk_size = 500
        for i in range(0, len(to_upsert), chunk_size):
            chunk = to_upsert[i : i + chunk_size]
            stmt = pg_insert(commodity_prices).values(chunk)
            stmt = stmt.on_conflict_do_update(
                constraint="uq_commodity_price_observation",
                set_={
                    "original_value": stmt.excluded.original_value,
                    "normalized_value": stmt.excluded.normalized_value,
                    "source_url": stmt.excluded.source_url,
                    "retrieval_timestamp": stmt.excluded.retrieval_timestamp,
                    "job_id": stmt.excluded.job_id,
                    "raw_metadata": stmt.excluded.raw_metadata,
                },
            )
            conn.execute(stmt)

    return {"inserted": inserted, "updated": updated, "skipped": skipped}


# ---------------------------------------------------------------------------
# LangGraph StateGraph Definition
# ---------------------------------------------------------------------------


class AgentTraceEvent(TypedDict):
    timestamp: str
    node: str
    commodity_key: Optional[str]
    stage: str
    message: str
    duration_ms: Optional[float]


class CommodityAgentState(TypedDict):
    job_id: str
    commodity_keys: Optional[List[str]]
    source_keys: Optional[List[str]]
    include_non_automated: bool
    frequency: str
    date_from_iso: Optional[str]
    date_to_iso: Optional[str]
    items: List[Dict[str, Any]]
    current_index: int
    current_fetch: Optional[Dict[str, Any]]
    current_validated: Optional[Dict[str, Any]]
    completed_count: int
    total_fetched: int
    total_inserted: int
    total_updated: int
    total_skipped: int
    failed_count: int
    blocked_count: int
    succeeded_count: int
    trace: Annotated[List[AgentTraceEvent], operator.add]


def _append_job_trace_db(
    job_id: str,
    *,
    stage: Optional[str] = None,
    status: Optional[str] = None,
    event: Optional[AgentTraceEvent] = None,
    totals: Optional[Dict[str, Any]] = None,
) -> None:
    with engine.begin() as conn:
        row = conn.execute(
            select(retrieval_jobs.c.agent_trace).where(retrieval_jobs.c.job_id == job_id)
        ).first()
        current_trace = list(row.agent_trace) if row and row.agent_trace else []
        if event:
            current_trace.append(dict(event))
        updates: Dict[str, Any] = {"agent_trace": current_trace}
        if stage is not None:
            updates["current_stage"] = stage
        if status is not None:
            updates["status"] = status
        if totals:
            updates.update(totals)
        conn.execute(
            retrieval_jobs.update()
            .where(retrieval_jobs.c.job_id == job_id)
            .values(**updates)
        )


def _update_job_item_db(
    job_id: str,
    commodity_key: str,
    **fields: Any,
) -> None:
    fields["updated_at"] = _utc_now()
    with engine.begin() as conn:
        conn.execute(
            retrieval_job_items.update()
            .where(
                and_(
                    retrieval_job_items.c.job_id == job_id,
                    retrieval_job_items.c.commodity_key == commodity_key,
                )
            )
            .values(**fields)
        )


def _node_plan_mappings(state: CommodityAgentState) -> Dict[str, Any]:
    job_id = state["job_id"]
    now_iso = _utc_now().isoformat() + "Z"

    res = read_commodity_mappings_tool.invoke(
        {
            "commodity_keys": state.get("commodity_keys"),
            "source_keys": state.get("source_keys"),
            "include_non_automated": state.get("include_non_automated", False),
        }
    )
    items = res.get("items") or []

    # Persist per-commodity queue rows cleanly
    with engine.begin() as conn:
        existing_items = conn.execute(
            select(retrieval_job_items.c.item_id).where(retrieval_job_items.c.job_id == job_id)
        ).fetchall()
        if not existing_items and items:
            conn.execute(
                retrieval_job_items.insert(),
                [
                    {
                        "job_id": job_id,
                        "commodity_key": item["commodity_key"],
                        "commodity_name": item["commodity_name"],
                        "source_key": item["source_key"],
                        "status": "ready",
                        "stage": "Ready",
                        "records_fetched": 0,
                        "records_inserted": 0,
                        "records_updated": 0,
                        "records_skipped": 0,
                        "updated_at": _utc_now(),
                    }
                    for item in items
                ],
            )

    event: AgentTraceEvent = {
        "timestamp": now_iso,
        "node": "plan_mappings",
        "commodity_key": None,
        "stage": "Running",
        "message": f"Planned {len(items)} commodity benchmark retrieval task(s).",
    }
    _append_job_trace_db(
        job_id,
        stage="Running",
        status="running",
        event=event,
        totals={"total_items": len(items), "started_at": _utc_now()},
    )
    return {"items": items, "current_index": 0, "trace": [event]}


def _node_fetch_source(state: CommodityAgentState) -> Dict[str, Any]:
    job_id = state["job_id"]
    items = state["items"]
    idx = state["current_index"]
    item = items[idx]
    ckey = item["commodity_key"]
    now_iso = _utc_now().isoformat() + "Z"

    adapter_info = identify_source_adapter_tool.invoke({"commodity_key": ckey})
    _update_job_item_db(job_id, ckey, status="running", stage="Fetching")
    _append_job_trace_db(
        job_id,
        stage="Fetching",
        event={
            "timestamp": now_iso,
            "node": "fetch_source",
            "commodity_key": ckey,
            "stage": "Fetching",
            "message": f"Fetching `{ckey}` via `{adapter_info.get('source_key', item['source_key'])}` adapter.",
        },
    )

    t_fetch = time.perf_counter()
    fetch_payload = fetch_commodity_source_tool.invoke(
        {
            "commodity_key": ckey,
            "date_from_iso": state.get("date_from_iso"),
            "date_to_iso": state.get("date_to_iso"),
            "frequency": state.get("frequency", "monthly"),
        }
    )
    fetch_ms = round((time.perf_counter() - t_fetch) * 1000.0, 1)
    event: AgentTraceEvent = {
        "timestamp": _utc_now().isoformat() + "Z",
        "node": "fetch_source",
        "commodity_key": ckey,
        "stage": "Fetching",
        "duration_ms": fetch_ms,
        "message": (
            f"Adapter returned status=`{fetch_payload.get('status')}`, "
            f"records={fetch_payload.get('records_fetched', 0)} ({fetch_ms}ms)"
            + (
                f", note={fetch_payload.get('error_message')}"
                if fetch_payload.get("error_message")
                else ""
            )
        ),
    }
    _append_job_trace_db(job_id, event=event)
    return {"current_fetch": fetch_payload, "trace": [event]}


def _node_validate_and_persist(state: CommodityAgentState) -> Dict[str, Any]:
    job_id = state["job_id"]
    item = state["items"][state["current_index"]]
    ckey = item["commodity_key"]
    skey = item["source_key"]
    fetch_payload = state.get("current_fetch") or {}
    fetch_status = fetch_payload.get("status", "failed")

    if fetch_status in {"blocked", "requires_credentials", "failed"}:
        final_item_status = (
            "blocked" if fetch_status in {"blocked", "requires_credentials"} else "failed"
        )
        cls_tag = fetch_payload.get("classification") or fetch_payload.get("error_code")
        raw_err_msg = fetch_payload.get("error_message") or "Source retrieval unsuccessful."
        err_msg = (
            f"[{cls_tag}] {raw_err_msg}"
            if cls_tag and f"[{cls_tag}]" not in raw_err_msg and cls_tag not in raw_err_msg
            else raw_err_msg
        )
        _update_job_item_db(
            job_id,
            ckey,
            status=final_item_status,
            stage="Failed" if final_item_status == "failed" else "Blocked",
            error_detail=err_msg,
            actual_frequency=fetch_payload.get("actual_frequency"),
        )
        with engine.begin() as conn:
            conn.execute(
                source_registry.update()
                .where(source_registry.c.source_key == skey)
                .values(
                    last_status=fetch_status,
                    last_checked_at=_utc_now(),
                    last_message=err_msg[:500],
                )
            )
        event: AgentTraceEvent = {
            "timestamp": _utc_now().isoformat() + "Z",
            "node": "validate_and_persist",
            "commodity_key": ckey,
            "stage": final_item_status.capitalize(),
            "message": err_msg,
        }
        next_idx = state["current_index"] + 1
        completed = state["completed_count"] + 1
        blocked_inc = 1 if fetch_status in {"blocked", "requires_credentials"} else 0
        failed_inc = 1 if fetch_status == "failed" else 0
        _append_job_trace_db(
            job_id,
            event=event,
            totals={"completed_items": completed},
        )
        return {
            "current_index": next_idx,
            "completed_count": completed,
            "blocked_count": state["blocked_count"] + blocked_inc,
            "failed_count": state["failed_count"] + failed_inc,
            "trace": [event],
        }

    # Parsing & Validating stage
    _update_job_item_db(job_id, ckey, stage="Validating")
    _append_job_trace_db(job_id, stage="Validating")

    validated = parse_and_validate_observations_tool.invoke(
        {"fetch_payload": fetch_payload}
    )
    valid_obs = validated.get("valid_observations") or []

    # Saving stage
    _update_job_item_db(job_id, ckey, stage="Saving")
    _append_job_trace_db(job_id, stage="Saving")

    persist_stats = normalize_and_persist_prices_tool.invoke(
        {
            "commodity_key": ckey,
            "source_key": skey,
            "valid_observations": valid_obs,
            "job_id": job_id,
        }
    )

    date_span = (
        f"{validated['date_min']} .. {validated['date_max']}"
        if validated.get("date_min")
        else None
    )
    warn_text = "; ".join(
        [
            w
            for w in (
                [fetch_payload.get("frequency_note")]
                + list(fetch_payload.get("warnings") or [])
            )
            if w
        ]
    )

    _update_job_item_db(
        job_id,
        ckey,
        status="completed",
        stage="Completed",
        records_fetched=len(valid_obs),
        records_inserted=persist_stats["inserted"],
        records_updated=persist_stats["updated"],
        records_skipped=persist_stats["skipped"],
        actual_frequency=fetch_payload.get("actual_frequency"),
        date_range_actual=date_span,
        error_detail=warn_text or None,
    )

    ingestion_mode = fetch_payload.get("ingestion_method")
    cls_tag = fetch_payload.get("classification")
    mode_suffix = f" via {ingestion_mode}" if ingestion_mode else ""
    cls_prefix = f"[{cls_tag}] " if cls_tag else ""
    with engine.begin() as conn:
        conn.execute(
            source_registry.update()
            .where(source_registry.c.source_key == skey)
            .values(
                last_status="active",
                last_checked_at=_utc_now(),
                last_message=(
                    f"{cls_prefix}Last sync{mode_suffix}: {len(valid_obs)} obs ({date_span or 'no dates in window'})"
                ),
            )
        )

    event = {
        "timestamp": _utc_now().isoformat() + "Z",
        "node": "validate_and_persist",
        "commodity_key": ckey,
        "stage": "Completed",
        "message": (
            f"Saved `{ckey}`: fetched={len(valid_obs)}, inserted={persist_stats['inserted']}, "
            f"updated={persist_stats['updated']}, skipped_duplicates={persist_stats['skipped']}."
        ),
    }

    completed = state["completed_count"] + 1
    tot_fetched = state["total_fetched"] + len(valid_obs)
    tot_ins = state["total_inserted"] + persist_stats["inserted"]
    tot_upd = state["total_updated"] + persist_stats["updated"]
    tot_skip = state["total_skipped"] + persist_stats["skipped"]

    _append_job_trace_db(
        job_id,
        event=event,
        totals={
            "completed_items": completed,
            "records_fetched": tot_fetched,
            "records_inserted": tot_ins,
            "records_updated": tot_upd,
            "records_skipped": tot_skip,
        },
    )

    return {
        "current_index": state["current_index"] + 1,
        "completed_count": completed,
        "total_fetched": tot_fetched,
        "total_inserted": tot_ins,
        "total_updated": tot_upd,
        "total_skipped": tot_skip,
        "succeeded_count": state["succeeded_count"] + 1,
        "trace": [event],
    }


def _route_after_item(state: CommodityAgentState) -> str:
    if state["current_index"] < len(state["items"]):
        return "fetch_source"
    return "refresh_kb"


def _route_after_plan(state: CommodityAgentState) -> str:
    if state["items"]:
        return "fetch_source"
    return "refresh_kb"


def _node_refresh_kb(state: CommodityAgentState) -> Dict[str, Any]:
    job_id = state["job_id"]
    _append_job_trace_db(job_id, stage="Indexing")
    t_kb = time.perf_counter()
    indexed_docs = 0
    try:
        from commodity_rag import rebuild_knowledge_base

        kb_res = rebuild_knowledge_base()
        indexed_docs = int(kb_res.get("documents_indexed", 0))
    except Exception as exc:
        logger.warning("KB refresh after agent job failed non-fatally: %s", exc)

    kb_ms = round((time.perf_counter() - t_kb) * 1000.0, 1)
    event: AgentTraceEvent = {
        "timestamp": _utc_now().isoformat() + "Z",
        "node": "refresh_kb",
        "commodity_key": None,
        "stage": "Indexing",
        "duration_ms": kb_ms,
        "message": f"Synchronized {indexed_docs} grounded RAG knowledge base documents ({kb_ms}ms).",
    }
    _append_job_trace_db(job_id, event=event)
    return {"trace": [event]}


def _node_complete_job(state: CommodityAgentState) -> Dict[str, Any]:
    job_id = state["job_id"]
    succ = state["succeeded_count"]
    fail = state["failed_count"] + state["blocked_count"]

    if succ > 0 and fail == 0:
        final_status = "completed"
        final_stage = "Completed"
    elif succ > 0 and fail > 0:
        final_status = "partial_success"
        final_stage = "Partial success"
    elif len(state["items"]) == 0:
        final_status = "failed"
        final_stage = "Failed"
    else:
        final_status = "failed"
        final_stage = "Failed"

    event: AgentTraceEvent = {
        "timestamp": _utc_now().isoformat() + "Z",
        "node": "complete_job",
        "commodity_key": None,
        "stage": final_stage,
        "message": (
            f"Job finished with status=`{final_status}`: "
            f"succeeded={succ}, blocked_or_failed={fail}, "
            f"inserted={state['total_inserted']}, updated={state['total_updated']}, "
            f"skipped={state['total_skipped']}."
        ),
    }

    _append_job_trace_db(
        job_id,
        stage=final_stage,
        status=final_status,
        event=event,
        totals={
            "finished_at": _utc_now(),
            "error_message": (
                None
                if final_status == "completed"
                else f"{fail} commodity series reported blocked, credentials required, or fetch errors."
            ),
        },
    )
    return {"trace": [event]}


def build_commodity_agent_graph():
    """Compile the LangGraph StateGraph for Commodity Intelligence orchestration."""
    graph = StateGraph(CommodityAgentState)
    graph.add_node("plan_mappings", _node_plan_mappings)
    graph.add_node("fetch_source", _node_fetch_source)
    graph.add_node("validate_and_persist", _node_validate_and_persist)
    graph.add_node("refresh_kb", _node_refresh_kb)
    graph.add_node("complete_job", _node_complete_job)

    graph.add_edge(START, "plan_mappings")
    graph.add_conditional_edges(
        "plan_mappings",
        _route_after_plan,
        {"fetch_source": "fetch_source", "refresh_kb": "refresh_kb"},
    )
    graph.add_edge("fetch_source", "validate_and_persist")
    graph.add_conditional_edges(
        "validate_and_persist",
        _route_after_item,
        {"fetch_source": "fetch_source", "refresh_kb": "refresh_kb"},
    )
    graph.add_edge("refresh_kb", "complete_job")
    graph.add_edge("complete_job", END)
    return graph.compile()


COMMODITY_AGENT_APP = build_commodity_agent_graph()


# ---------------------------------------------------------------------------
# Background Job Manager & Concurrency Control
# ---------------------------------------------------------------------------


class DuplicateJobConflictError(RuntimeError):
    """Raised when attempting to launch an overlapping active retrieval job."""


class CommodityAgentJobManager:
    def __init__(self, max_workers: int = 2) -> None:
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers, thread_name_prefix="commodity-agent"
        )

    def _find_conflicting_active_job(
        self, requested_commodities: Optional[List[str]]
    ) -> Optional[str]:
        req_set = set(requested_commodities or [])
        with engine.connect() as conn:
            active_rows = conn.execute(
                select(
                    retrieval_jobs.c.job_id,
                    retrieval_jobs.c.requested_scope,
                    retrieval_jobs.c.requested_commodities,
                ).where(retrieval_jobs.c.status.in_(["queued", "running"]))
            ).fetchall()

        for row in active_rows:
            existing_comms = set(row.requested_commodities or [])
            if not req_set or not existing_comms or req_set.intersection(existing_comms):
                return str(row.job_id)
        return None

    def start_job(
        self,
        *,
        scope: str = "all_supported",
        commodity_keys: Optional[List[str]] = None,
        source_keys: Optional[List[str]] = None,
        include_non_automated: bool = False,
        frequency: str = "monthly",
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        run_async: bool = True,
    ) -> Dict[str, Any]:
        with self._lock:
            conflict_id = self._find_conflicting_active_job(commodity_keys)
            if conflict_id:
                raise DuplicateJobConflictError(
                    f"An active retrieval job (`{conflict_id}`) is already running for overlapping commodities."
                )

            job_id = str(uuid.uuid4())
            now = _utc_now()
            init_trace = [
                {
                    "timestamp": now.isoformat() + "Z",
                    "node": "queue",
                    "commodity_key": None,
                    "stage": "Ready",
                    "message": "Retrieval job created and queued for LangGraph execution.",
                }
            ]
            with engine.begin() as conn:
                conn.execute(
                    retrieval_jobs.insert().values(
                        job_id=job_id,
                        requested_scope=scope,
                        requested_commodities=list(commodity_keys or []),
                        requested_sources=list(source_keys or []),
                        frequency=frequency,
                        date_from=date_from,
                        date_to=date_to,
                        status="queued",
                        current_stage="Ready",
                        total_items=0,
                        completed_items=0,
                        records_fetched=0,
                        records_inserted=0,
                        records_updated=0,
                        records_skipped=0,
                        agent_trace=init_trace,
                        created_at=now,
                    )
                )

        initial_state: CommodityAgentState = {
            "job_id": job_id,
            "commodity_keys": commodity_keys,
            "source_keys": source_keys,
            "include_non_automated": include_non_automated,
            "frequency": frequency,
            "date_from_iso": date_from.isoformat() if date_from else None,
            "date_to_iso": date_to.isoformat() if date_to else None,
            "items": [],
            "current_index": 0,
            "current_fetch": None,
            "current_validated": None,
            "completed_count": 0,
            "total_fetched": 0,
            "total_inserted": 0,
            "total_updated": 0,
            "total_skipped": 0,
            "failed_count": 0,
            "blocked_count": 0,
            "succeeded_count": 0,
            "trace": [],
        }

        if run_async:
            self._executor.submit(self._run_graph_safe, job_id, initial_state)
        else:
            self._run_graph_safe(job_id, initial_state)

        return self.get_job_status(job_id)

    @staticmethod
    def _run_graph_safe(job_id: str, initial_state: CommodityAgentState) -> None:
        try:
            COMMODITY_AGENT_APP.invoke(initial_state)
        except Exception as exc:
            logger.exception("Unhandled error inside LangGraph job %s", job_id)
            _append_job_trace_db(
                job_id,
                stage="Failed",
                status="failed",
                event={
                    "timestamp": _utc_now().isoformat() + "Z",
                    "node": "runtime",
                    "commodity_key": None,
                    "stage": "Failed",
                    "message": str(exc),
                },
                totals={
                    "finished_at": _utc_now(),
                    "error_message": str(exc),
                },
            )

    @staticmethod
    def get_job_status(job_id: str) -> Dict[str, Any]:
        with engine.connect() as conn:
            job = conn.execute(
                select(retrieval_jobs).where(retrieval_jobs.c.job_id == job_id)
            ).mappings().first()
            if not job:
                raise KeyError(f"Job not found: {job_id}")
            items = conn.execute(
                select(retrieval_job_items)
                .where(retrieval_job_items.c.job_id == job_id)
                .order_by(retrieval_job_items.c.item_id.asc())
            ).mappings().all()

        return {
            **{k: v for k, v in job.items()},
            "items": [dict(i) for i in items],
        }


JOB_MANAGER = CommodityAgentJobManager()
