"""
ECCO Procurement Intelligence — Commodity Intelligence & RAG FastAPI Router

Exposes `/api/v1/commodity-intel/*` endpoints covering:
- Normalized & raw commodity mapping exploration, search, filter, detail inspection
- External source registry & ingestion capability inspection
- LangGraph async commodity agent execution, live job polling, and error audit
- Commodity market prices, KPI analytics, multi-commodity comparison, and CSV export
- Separate hybrid RAG knowledge base query & index inspection
"""

from __future__ import annotations

import csv
import io
import math
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, asc, desc, func, or_, select, text

from core.jobs import JOB_MANAGER as CORE_JOB_MANAGER
from core.security import sanitize_csv_cell

from commodity_agent import DuplicateJobConflictError, JOB_MANAGER
from commodity_intel_models import (
    COMMODITY_INTEL_SCHEMA,
    commodity_prices,
    import_batches,
    kb_documents,
    normalized_mappings,
    raw_mapping_rows,
    retrieval_job_items,
    retrieval_jobs,
    source_registry,
)
from commodity_mapping_importer import (
    ensure_commodity_intel_schema,
    import_commodity_mapping_csv,
)
from commodity_rag import evaluate_rag_system, query_commodity_rag, rebuild_knowledge_base
from commodity_sources import SunsirsAdapter, list_all_commodity_specs
from commodity_sources.sunsirs import ALTERNATIVE_PUBLIC_BENCHMARKS
from database import engine

router = APIRouter(
    prefix="/api/v1/commodity-intel",
    tags=["Commodity Intelligence & RAG"],
)


class AgentRunRequest(BaseModel):
    scope: str = Field(
        default="all_supported",
        description="single | selected | all_supported | include_restricted",
    )
    commodity_keys: Optional[List[str]] = Field(default=None)
    source_keys: Optional[List[str]] = Field(default=None)
    include_non_automated: bool = Field(default=False)
    frequency: str = Field(default="monthly", pattern="^(daily|weekly|monthly)$")
    date_from: Optional[date] = Field(default=None)
    date_to: Optional[date] = Field(default=None)


class RagQueryRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=2000)
    top_k: int = Field(default=8, ge=1, le=20)
    source_key: Optional[str] = Field(default=None)
    doc_type: Optional[str] = Field(default=None)
    date_from: Optional[date] = Field(default=None)
    date_to: Optional[date] = Field(default=None)


class ImportReloadRequest(BaseModel):
    force: bool = Field(default=True)


def _derive_status_classification(
    source_key: str,
    last_status: str,
    last_message: Optional[str],
    records_imported: int,
    ingestion_method: str,
) -> str:
    msg = (last_message or "").upper()
    for code in (
        "SSL_CERTIFICATE_ERROR",
        "CONNECTION_TIMEOUT",
        "HTTP_ERROR",
        "ANTIBOT_CHALLENGE",
        "DATA_NOT_FOUND",
        "API_ACCESS_REQUIRED",
        "CSV_FALLBACK_ACTIVE",
        "INGESTION_SUCCESS",
        "INGESTION_FAILED",
        "CONNECTED",
    ):
        if f"[{code}]" in msg or code in msg:
            return code
    if last_status == "active" or records_imported > 0:
        return "CSV_FALLBACK_ACTIVE" if ingestion_method == "licensed_csv_export" else "INGESTION_SUCCESS"
    if last_status == "requires_credentials":
        return "API_ACCESS_REQUIRED"
    if last_status == "blocked":
        if source_key == "sunsirs" and ("HW_CHECK" in msg or "NOINDEX" in msg):
            return "ANTIBOT_CHALLENGE"
        return "ANTIBOT_CHALLENGE" if source_key == "sunsirs" else "BLOCKED"
    if last_status == "failed":
        return "INGESTION_FAILED"
    if last_status == "ready":
        return "READY"
    return (last_status or "UNKNOWN").upper()


def _enrich_sources_with_telemetry(
    conn: Any, raw_sources: List[Any]
) -> List[Dict[str, Any]]:
    """Attach live DB observation counts, sync timestamps, ingestion method, and error telemetry."""
    if not raw_sources:
        return []

    price_agg_rows = conn.execute(
        select(
            commodity_prices.c.source_key,
            func.count(commodity_prices.c.price_id).label("records_imported"),
            func.max(commodity_prices.c.retrieval_timestamp).label("last_success_ts"),
            func.max(commodity_prices.c.source_url).label("sample_source_url"),
        ).group_by(commodity_prices.c.source_key)
    ).mappings().all()
    price_by_src = {r["source_key"]: r for r in price_agg_rows}

    item_rows = conn.execute(
        select(
            retrieval_job_items.c.source_key,
            retrieval_job_items.c.status,
            retrieval_job_items.c.error_detail,
            retrieval_job_items.c.updated_at,
        ).order_by(retrieval_job_items.c.updated_at.desc())
    ).mappings().all()

    latest_attempt_by_src: Dict[str, Any] = {}
    latest_success_item_by_src: Dict[str, Any] = {}
    latest_error_item_by_src: Dict[str, Any] = {}
    for it in item_rows:
        sk = it["source_key"]
        if sk not in latest_attempt_by_src:
            latest_attempt_by_src[sk] = it
        if it["status"] == "completed" and sk not in latest_success_item_by_src:
            latest_success_item_by_src[sk] = it
        if it["status"] in {"blocked", "failed", "requires_credentials"} and sk not in latest_error_item_by_src:
            latest_error_item_by_src[sk] = it

    stored_keys = {
        r[0]
        for r in conn.execute(
            select(func.distinct(commodity_prices.c.commodity_key))
        ).fetchall()
    }
    sunsirs_cfg = SunsirsAdapter.inspect_configuration()
    wb_alt_keys = sorted(
        {k for keys in ALTERNATIVE_PUBLIC_BENCHMARKS.values() for k in keys if k in stored_keys}
    )

    enriched: List[Dict[str, Any]] = []
    for raw in raw_sources:
        s = {k: v for k, v in raw.items()}
        sk = s["source_key"]
        pinfo = price_by_src.get(sk)
        records_imported = int(pinfo["records_imported"]) if pinfo else 0
        last_success_dt = (pinfo["last_success_ts"] if pinfo else None) or (
            latest_success_item_by_src[sk]["updated_at"]
            if sk in latest_success_item_by_src
            else None
        )
        attempt_it = latest_attempt_by_src.get(sk)
        last_attempt_dt = s.get("last_checked_at") or (attempt_it["updated_at"] if attempt_it else None)
        if attempt_it and s.get("last_checked_at") and attempt_it["updated_at"] > s["last_checked_at"]:
            last_attempt_dt = attempt_it["updated_at"]

        last_status = str(s.get("last_status") or "ready")
        is_automated = bool(s.get("is_automated"))
        if sk == "sunsirs" and sunsirs_cfg["is_automated"]:
            is_automated = True

        sample_url = str(pinfo["sample_source_url"] or "") if pinfo else ""
        if sk in {"world_bank", "fred", "anrpc"}:
            method = "public_live_feed"
        elif sk == "sunsirs":
            if sunsirs_cfg["official_api_configured"]:
                method = "official_api"
            elif sunsirs_cfg["export_dir_exists"] and sunsirs_cfg["export_csv_count"] > 0:
                method = "licensed_csv_export"
            elif records_imported > 0 and sample_url and "sunsirs.com" in sample_url.lower():
                method = "direct_web"
            elif records_imported > 0 and sample_url and not sample_url.startswith("http"):
                method = "licensed_csv_export"
            elif records_imported > 0:
                method = "official_api"
            elif wb_alt_keys:
                method = "alternative_benchmark_proxy"
            else:
                method = "blocked"
        elif sk == "icis_ihs":
            method = "official_api" if last_status == "active" else "requires_credentials"
        else:
            method = "none"

        last_error: Optional[str] = None
        if last_status in {"blocked", "failed", "requires_credentials"}:
            last_error = (
                (latest_error_item_by_src[sk]["error_detail"] if sk in latest_error_item_by_src else None)
                or s.get("last_message")
            )

        classification = _derive_status_classification(
            sk, last_status, last_error or s.get("last_message"), records_imported, method
        )

        enriched.append(
            {
                **s,
                "is_automated": is_automated,
                "total_mapped_spend": float(s.get("total_mapped_spend") or 0),
                "last_checked_at": (
                    s["last_checked_at"].isoformat() if s.get("last_checked_at") else None
                ),
                "records_imported": records_imported,
                "last_successful_sync_at": (
                    last_success_dt.isoformat() if last_success_dt else None
                ),
                "last_attempted_sync_at": (
                    last_attempt_dt.isoformat() if last_attempt_dt else None
                ),
                "current_ingestion_method": method,
                "status_classification": classification,
                "last_error": last_error,
                "alternative_benchmarks": wb_alt_keys if sk == "sunsirs" else [],
            }
        )
    return enriched


def _ensure_ready() -> None:
    with engine.connect() as conn:
        exists = conn.execute(
            text("SELECT to_regclass(:t) IS NOT NULL"),
            {"t": f"{COMMODITY_INTEL_SCHEMA}.normalized_mappings"},
        ).scalar_one()
    if not exists:
        ensure_commodity_intel_schema()
        import_commodity_mapping_csv(force=True)
        rebuild_knowledge_base()


@router.get("/overview")
def get_commodity_intel_overview() -> Dict[str, Any]:
    _ensure_ready()
    with engine.connect() as conn:
        batch = (
            conn.execute(
                select(import_batches)
                .order_by(import_batches.c.batch_id.desc())
                .limit(1)
            )
            .mappings()
            .first()
        )
        totals = conn.execute(
            select(
                func.count(normalized_mappings.c.mapping_id).label("total_materials"),
                func.coalesce(func.sum(normalized_mappings.c.spend_amount), 0).label("total_spend"),
                func.count(normalized_mappings.c.mapping_id)
                .filter(normalized_mappings.c.is_top_100.is_(True))
                .label("top100_count"),
                func.coalesce(
                    func.sum(normalized_mappings.c.spend_amount).filter(
                        normalized_mappings.c.is_top_100.is_(True)
                    ),
                    0,
                ).label("top100_spend"),
                func.count(normalized_mappings.c.mapping_id)
                .filter(
                    normalized_mappings.c.source_key.in_(["world_bank", "fred", "anrpc"])
                )
                .label("automated_materials"),
                func.coalesce(
                    func.sum(normalized_mappings.c.spend_amount).filter(
                        normalized_mappings.c.source_key.in_(["world_bank", "fred", "anrpc"])
                    ),
                    0,
                ).label("automated_spend"),
            )
        ).mappings().first()

        price_stats = conn.execute(
            select(
                func.count(commodity_prices.c.price_id).label("total_price_obs"),
                func.count(func.distinct(commodity_prices.c.commodity_key)).label("tracked_series"),
                func.min(commodity_prices.c.observation_date).label("min_date"),
                func.max(commodity_prices.c.observation_date).label("max_date"),
            )
        ).mappings().first()

        kb_cnt = conn.execute(
            select(func.count()).select_from(kb_documents)
        ).scalar_one()

        sources = _enrich_sources_with_telemetry(
            conn,
            conn.execute(
                select(source_registry).order_by(source_registry.c.mapped_material_count.desc())
            )
            .mappings()
            .all(),
        )

        # Filter dropdown values
        commodities = [
            {
                "value": r[0],
                "label": f"{r[0]} ({r[1]})",
                "count": int(r[1]),
            }
            for r in conn.execute(
                select(
                    normalized_mappings.c.normalized_commodity_name,
                    func.count(normalized_mappings.c.mapping_id),
                )
                .where(normalized_mappings.c.normalized_commodity_name.isnot(None))
                .group_by(normalized_mappings.c.normalized_commodity_name)
                .order_by(func.count(normalized_mappings.c.mapping_id).desc())
            ).fetchall()
        ]
        material_groups = [
            r[0]
            for r in conn.execute(
                select(normalized_mappings.c.material_group_name)
                .where(normalized_mappings.c.material_group_name.isnot(None))
                .distinct()
                .order_by(normalized_mappings.c.material_group_name.asc())
            ).fetchall()
        ]
        category_managers = [
            r[0]
            for r in conn.execute(
                select(normalized_mappings.c.category_manager)
                .where(normalized_mappings.c.category_manager.isnot(None))
                .distinct()
                .order_by(normalized_mappings.c.category_manager.asc())
            ).fetchall()
        ]
        suppliers = [
            r[0]
            for r in conn.execute(
                select(normalized_mappings.c.supplier_name)
                .where(normalized_mappings.c.supplier_name.isnot(None))
                .distinct()
                .order_by(normalized_mappings.c.supplier_name.asc())
                .limit(200)
            ).fetchall()
        ]

        latest_job = (
            conn.execute(
                select(retrieval_jobs)
                .order_by(retrieval_jobs.c.created_at.desc())
                .limit(1)
            )
            .mappings()
            .first()
        )

    return {
        "kpis": {
            "total_materials": int(totals["total_materials"] or 0),
            "total_spend": float(totals["total_spend"] or 0),
            "top100_count": int(totals["top100_count"] or 0),
            "top100_spend": float(totals["top100_spend"] or 0),
            "automated_materials": int(totals["automated_materials"] or 0),
            "automated_spend": float(totals["automated_spend"] or 0),
            "total_price_observations": int(price_stats["total_price_obs"] or 0),
            "tracked_series_count": int(price_stats["tracked_series"] or 0),
            "price_min_date": (
                price_stats["min_date"].isoformat() if price_stats["min_date"] else None
            ),
            "price_max_date": (
                price_stats["max_date"].isoformat() if price_stats["max_date"] else None
            ),
            "kb_documents_count": int(kb_cnt or 0),
        },
        "import_audit": (
            {
                "batch_id": batch["batch_id"],
                "filename": batch["filename"],
                "encoding_used": batch["encoding_used"],
                "raw_rows_loaded": batch["raw_rows_loaded"],
                "normalized_rows_loaded": batch["normalized_rows_loaded"],
                "blank_rows_skipped": batch["blank_rows_skipped"],
                "imported_at": batch["imported_at"].isoformat(),
                "validation_report": batch["validation_report"],
            }
            if batch
            else None
        ),
        "sources": sources,
        "latest_job": (
            {
                "job_id": latest_job["job_id"],
                "status": latest_job["status"],
                "current_stage": latest_job["current_stage"],
                "created_at": latest_job["created_at"].isoformat(),
                "finished_at": (
                    latest_job["finished_at"].isoformat()
                    if latest_job["finished_at"]
                    else None
                ),
                "records_fetched": latest_job["records_fetched"],
                "records_inserted": latest_job["records_inserted"],
            }
            if latest_job
            else None
        ),
        "filters": {
            "commodities": commodities,
            "material_groups": material_groups,
            "category_managers": category_managers,
            "suppliers": suppliers,
        },
    }


@router.get("/mappings")
def list_commodity_mappings(
    search: Optional[str] = Query(default=None),
    commodity: Optional[str] = Query(default=None),
    material_group: Optional[str] = Query(default=None),
    category_manager: Optional[str] = Query(default=None),
    supplier: Optional[str] = Query(default=None),
    source_key: Optional[str] = Query(default=None),
    top_100_only: bool = Query(default=False),
    sort_by: str = Query(default="ranking"),
    sort_dir: str = Query(default="asc"),
    limit: int = Query(default=25, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
) -> Dict[str, Any]:
    _ensure_ready()

    conditions = []
    if search and search.strip():
        like = f"%{search.strip()}%"
        conditions.append(
            or_(
                normalized_mappings.c.material_key.ilike(like),
                normalized_mappings.c.material_description.ilike(like),
                normalized_mappings.c.material_group_raw.ilike(like),
                normalized_mappings.c.supplier_raw.ilike(like),
                normalized_mappings.c.normalized_commodity_name.ilike(like),
                normalized_mappings.c.commodities_composition.ilike(like),
                normalized_mappings.c.index_reference.ilike(like),
                normalized_mappings.c.comments.ilike(like),
            )
        )
    if commodity and commodity != "all":
        conditions.append(
            or_(
                normalized_mappings.c.normalized_commodity_name == commodity,
                normalized_mappings.c.commodity_series_key == commodity,
                normalized_mappings.c.commodity_to_use == commodity,
            )
        )
    if material_group and material_group != "all":
        conditions.append(normalized_mappings.c.material_group_name == material_group)
    if category_manager and category_manager != "all":
        conditions.append(normalized_mappings.c.category_manager == category_manager)
    if supplier and supplier != "all":
        conditions.append(normalized_mappings.c.supplier_name.ilike(f"%{supplier}%"))
    if source_key and source_key != "all":
        conditions.append(normalized_mappings.c.source_key == source_key)
    if top_100_only:
        conditions.append(normalized_mappings.c.is_top_100.is_(True))

    sort_col_map = {
        "ranking": normalized_mappings.c.ranking,
        "spend_amount": normalized_mappings.c.spend_amount,
        "spend_pct": normalized_mappings.c.spend_pct,
        "material_key": normalized_mappings.c.material_key,
        "source_key": normalized_mappings.c.source_key,
    }
    sort_col = sort_col_map.get(sort_by, normalized_mappings.c.ranking)
    order_expr = (
        desc(sort_col).nulls_last()
        if sort_dir.lower() == "desc"
        else asc(sort_col).nulls_last()
    )

    with engine.connect() as conn:
        count_stmt = select(func.count(normalized_mappings.c.mapping_id))
        if conditions:
            count_stmt = count_stmt.where(and_(*conditions))
        total = int(conn.execute(count_stmt).scalar_one())

        data_stmt = (
            select(normalized_mappings)
            .where(and_(*conditions) if conditions else True)
            .order_by(order_expr, normalized_mappings.c.spend_amount.desc().nulls_last())
            .limit(limit)
            .offset(offset)
        )
        rows = [dict(r) for r in conn.execute(data_stmt).mappings().all()]

    for r in rows:
        r["spend_amount"] = float(r["spend_amount"]) if r["spend_amount"] is not None else None
        r["spend_pct"] = float(r["spend_pct"]) if r["spend_pct"] is not None else None
        r["summary_callout_spend"] = (
            float(r["summary_callout_spend"])
            if r["summary_callout_spend"] is not None
            else None
        )
        r["summary_callout_pct"] = (
            float(r["summary_callout_pct"])
            if r["summary_callout_pct"] is not None
            else None
        )
        r["created_at"] = r["created_at"].isoformat() if r["created_at"] else None

    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": rows,
    }


@router.get("/mappings/{material_key}")
def get_commodity_mapping_detail(material_key: str) -> Dict[str, Any]:
    _ensure_ready()
    with engine.connect() as conn:
        norm = (
            conn.execute(
                select(normalized_mappings).where(
                    or_(
                        normalized_mappings.c.material_key == material_key,
                        normalized_mappings.c.material_id == material_key,
                    )
                )
            )
            .mappings()
            .first()
        )
        if not norm:
            raise HTTPException(
                status_code=404, detail=f"Material `{material_key}` not found."
            )

        raw = (
            conn.execute(
                select(raw_mapping_rows).where(
                    raw_mapping_rows.c.raw_row_id == norm["raw_row_id"]
                )
            )
            .mappings()
            .first()
        )
        src_row = (
            conn.execute(
                select(source_registry).where(
                    source_registry.c.source_key == norm["source_key"]
                )
            )
            .mappings()
            .first()
        )
        enriched_src_list = _enrich_sources_with_telemetry(conn, [src_row]) if src_row else []
        src = enriched_src_list[0] if enriched_src_list else None

        series_key = norm["commodity_series_key"]
        price_history: List[Dict[str, Any]] = []
        last_job_item: Optional[Dict[str, Any]] = None
        if series_key:
            price_rows = (
                conn.execute(
                    select(commodity_prices)
                    .where(commodity_prices.c.commodity_key == series_key)
                    .order_by(commodity_prices.c.observation_date.desc())
                    .limit(36)
                )
                .mappings()
                .all()
            )
            price_history = [
                {
                    "observation_date": pr["observation_date"].isoformat(),
                    "period_label": pr["period_label"],
                    "frequency": pr["frequency"],
                    "original_value": float(pr["original_value"]),
                    "original_unit": pr["original_unit"],
                    "normalized_value": float(pr["normalized_value"]),
                    "normalized_unit": pr["normalized_unit"],
                    "source_url": pr["source_url"],
                }
                for pr in reversed(price_rows)
            ]
            j_item = (
                conn.execute(
                    select(retrieval_job_items)
                    .where(retrieval_job_items.c.commodity_key == series_key)
                    .order_by(retrieval_job_items.c.updated_at.desc())
                    .limit(1)
                )
                .mappings()
                .first()
            )
            if j_item:
                last_job_item = {
                    **{k: v for k, v in j_item.items()},
                    "updated_at": j_item["updated_at"].isoformat(),
                }

    norm_dict = {k: v for k, v in norm.items()}
    norm_dict["spend_amount"] = (
        float(norm_dict["spend_amount"]) if norm_dict["spend_amount"] is not None else None
    )
    norm_dict["spend_pct"] = (
        float(norm_dict["spend_pct"]) if norm_dict["spend_pct"] is not None else None
    )
    norm_dict["created_at"] = (
        norm_dict["created_at"].isoformat() if norm_dict["created_at"] else None
    )

    return {
        "normalized": norm_dict,
        "raw_trace": (
            {
                "raw_row_id": raw["raw_row_id"],
                "csv_row_number": raw["csv_row_number"],
                "raw_payload": raw["raw_payload"],
                "imported_at": raw["imported_at"].isoformat(),
            }
            if raw
            else None
        ),
        "source": src,
        "latest_retrieval": last_job_item,
        "price_history": price_history,
    }


@router.get("/sources")
def list_commodity_sources() -> Dict[str, Any]:
    _ensure_ready()
    specs = list_all_commodity_specs()
    with engine.connect() as conn:
        sources = _enrich_sources_with_telemetry(
            conn,
            conn.execute(
                select(source_registry).order_by(source_registry.c.mapped_material_count.desc())
            )
            .mappings()
            .all(),
        )
        price_counts = conn.execute(
            select(
                commodity_prices.c.commodity_key,
                commodity_prices.c.frequency,
                func.count(commodity_prices.c.price_id).label("obs_count"),
                func.min(commodity_prices.c.observation_date).label("min_date"),
                func.max(commodity_prices.c.observation_date).label("max_date"),
            ).group_by(commodity_prices.c.commodity_key, commodity_prices.c.frequency)
        ).mappings().all()

        mat_counts = {
            r[0]: (int(r[1]), float(r[2] or 0))
            for r in conn.execute(
                select(
                    normalized_mappings.c.commodity_series_key,
                    func.count(normalized_mappings.c.mapping_id),
                    func.coalesce(func.sum(normalized_mappings.c.spend_amount), 0),
                )
                .where(normalized_mappings.c.commodity_series_key.isnot(None))
                .group_by(normalized_mappings.c.commodity_series_key)
            ).fetchall()
        }

    obs_by_key: Dict[str, List[Dict[str, Any]]] = {}
    for row in price_counts:
        obs_by_key.setdefault(row["commodity_key"], []).append(
            {
                "frequency": row["frequency"],
                "obs_count": int(row["obs_count"]),
                "min_date": row["min_date"].isoformat(),
                "max_date": row["max_date"].isoformat(),
            }
        )

    series_catalog = []
    for sp in specs:
        cnt, spend = mat_counts.get(sp.commodity_key, (0, 0.0))
        series_catalog.append(
            {
                "commodity_key": sp.commodity_key,
                "commodity_name": sp.commodity_name,
                "source_key": sp.source_key,
                "series_code": sp.series_code,
                "native_frequency": sp.native_frequency,
                "supported_frequencies": sp.supported_frequencies,
                "default_unit": sp.default_unit,
                "currency": sp.currency,
                "is_automated": sp.source_key in {"world_bank", "fred", "anrpc"}
                or (sp.source_key == "sunsirs" and SunsirsAdapter.is_configured()),
                "mapped_material_count": cnt,
                "mapped_spend": spend,
                "notes": sp.notes,
                "stored_series": obs_by_key.get(sp.commodity_key, []),
            }
        )

    return {
        "sources": sources,
        "series_catalog": series_catalog,
    }


@router.post("/import/reload")
def reload_mapping_csv(
    req: ImportReloadRequest,
) -> Dict[str, Any]:
    res = import_commodity_mapping_csv(force=req.force)
    kb = rebuild_knowledge_base()
    return {"import_result": res, "kb_result": kb}


@router.get("/prices/summary")
def get_commodity_prices_summary() -> Dict[str, Any]:
    _ensure_ready()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                f"""
                WITH dedup AS (
                    SELECT DISTINCT ON (commodity_key, frequency, observation_date)
                        commodity_key,
                        commodity_name,
                        source_key,
                        series_code,
                        frequency,
                        observation_date,
                        period_label,
                        original_value,
                        original_unit,
                        original_currency,
                        normalized_value,
                        normalized_unit,
                        normalized_currency,
                        source_url,
                        retrieval_timestamp
                    FROM {COMMODITY_INTEL_SCHEMA}.commodity_prices
                    ORDER BY commodity_key, frequency, observation_date,
                        CASE WHEN original_unit IN ('USD/kg', 'index_2010_100', 'index_1982_100') THEN 0 ELSE 1 END
                )
                SELECT
                    commodity_key,
                    commodity_name,
                    source_key,
                    series_code,
                    frequency,
                    normalized_unit,
                    normalized_currency,
                    observation_date,
                    normalized_value,
                    original_value,
                    original_unit,
                    source_url,
                    retrieval_timestamp
                FROM dedup
                ORDER BY commodity_key, frequency, observation_date ASC
                """
            )
        ).mappings().all()

    grouped: Dict[tuple, List[Dict[str, Any]]] = {}
    for r in rows:
        grouped.setdefault((r["commodity_key"], r["frequency"]), []).append(dict(r))

    summaries: List[Dict[str, Any]] = []
    for (ckey, freq), pts in grouped.items():
        vals = [float(p["normalized_value"]) for p in pts]
        latest = pts[-1]
        first = pts[0]
        prev = pts[-2] if len(pts) >= 2 else None
        yoy_pt = pts[-13] if (freq == "monthly" and len(pts) >= 13) else None

        lv = float(latest["normalized_value"])
        pv = float(prev["normalized_value"]) if prev else None
        yv = float(yoy_pt["normalized_value"]) if yoy_pt else None
        mean_v = sum(vals) / len(vals)
        std_v = math.sqrt(sum((v - mean_v) ** 2 for v in vals) / len(vals)) if len(vals) > 1 else 0.0
        cv_pct = (std_v / mean_v * 100.0) if mean_v else 0.0

        summaries.append(
            {
                "commodity_key": ckey,
                "commodity_name": latest["commodity_name"],
                "source_key": latest["source_key"],
                "series_code": latest["series_code"],
                "frequency": freq,
                "unit": latest["normalized_unit"],
                "currency": latest["normalized_currency"],
                "latest_date": latest["observation_date"].isoformat(),
                "latest_value": round(lv, 4),
                "original_latest_value": float(latest["original_value"]),
                "original_unit": latest["original_unit"],
                "mom_change_pct": round((lv - pv) / pv * 100.0, 2) if pv else None,
                "yoy_change_pct": round((lv - yv) / yv * 100.0, 2) if yv else None,
                "period_min": round(min(vals), 4),
                "period_max": round(max(vals), 4),
                "volatility_cv_pct": round(cv_pct, 2),
                "observations_count": len(pts),
                "first_date": first["observation_date"].isoformat(),
                "source_url": latest["source_url"],
                "last_retrieved_at": latest["retrieval_timestamp"].isoformat(),
            }
        )

    summaries.sort(key=lambda x: (x["source_key"], x["commodity_key"], x["frequency"]))
    return {"summaries": summaries}


def _query_commodity_prices(
    *,
    commodity_keys: Optional[str] = None,
    source_key: Optional[str] = None,
    frequency: Optional[str] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
) -> Dict[str, Any]:
    _ensure_ready()
    keys_list = (
        [k.strip() for k in commodity_keys.split(",") if k.strip()]
        if commodity_keys
        else []
    )

    where_sql = " AND ".join(
        [
            "TRUE",
            *(["commodity_key = ANY(:keys)"] if keys_list else []),
            *(["source_key = :source_key"] if source_key else []),
            *(["frequency = :frequency"] if frequency else []),
            *(["observation_date >= :date_from"] if date_from else []),
            *(["observation_date <= :date_to"] if date_to else []),
        ]
    )

    params: Dict[str, Any] = {}
    if keys_list:
        params["keys"] = keys_list
    if source_key:
        params["source_key"] = source_key
    if frequency:
        params["frequency"] = frequency
    if date_from:
        params["date_from"] = date_from
    if date_to:
        params["date_to"] = date_to

    with engine.connect() as conn:
        rows = conn.execute(
            text(
                f"""
                SELECT DISTINCT ON (commodity_key, frequency, observation_date)
                    price_id,
                    source_key,
                    commodity_key,
                    commodity_name,
                    series_code,
                    frequency,
                    observation_date,
                    period_label,
                    original_value,
                    original_unit,
                    original_currency,
                    normalized_value,
                    normalized_unit,
                    normalized_currency,
                    source_url,
                    retrieval_timestamp
                FROM {COMMODITY_INTEL_SCHEMA}.commodity_prices
                WHERE {where_sql}
                ORDER BY commodity_key, frequency, observation_date ASC,
                    CASE WHEN original_unit IN ('USD/kg', 'index_2010_100', 'index_1982_100') THEN 0 ELSE 1 END
                """
            ),
            params,
        ).mappings().all()

    series_points: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        sid = f"{r['commodity_key']}::{r['frequency']}"
        series_points.setdefault(sid, []).append(dict(r))

    flat_observations: List[Dict[str, Any]] = []
    chart_timeline: Dict[str, Dict[str, Any]] = {}
    series_meta: List[Dict[str, Any]] = []

    for sid, pts in series_points.items():
        base_val = float(pts[0]["normalized_value"]) if pts else 1.0
        first = pts[0]
        latest = pts[-1]
        series_meta.append(
            {
                "series_id": sid,
                "commodity_key": first["commodity_key"],
                "commodity_name": first["commodity_name"],
                "source_key": first["source_key"],
                "frequency": first["frequency"],
                "unit": first["normalized_unit"],
                "base_date": first["observation_date"].isoformat(),
                "latest_date": latest["observation_date"].isoformat(),
                "latest_value": float(latest["normalized_value"]),
                "count": len(pts),
            }
        )
        for p in pts:
            dt_iso = p["observation_date"].isoformat()
            nv = float(p["normalized_value"])
            rebased = round((nv / base_val) * 100.0, 2) if base_val else 100.0
            row_out = {
                "price_id": int(p["price_id"]),
                "source_key": p["source_key"],
                "commodity_key": p["commodity_key"],
                "commodity_name": p["commodity_name"],
                "series_code": p["series_code"],
                "frequency": p["frequency"],
                "observation_date": dt_iso,
                "period_label": p["period_label"],
                "original_value": float(p["original_value"]),
                "original_unit": p["original_unit"],
                "normalized_value": nv,
                "normalized_unit": p["normalized_unit"],
                "rebased_index_100": rebased,
                "source_url": p["source_url"],
            }
            flat_observations.append(row_out)

            bucket = chart_timeline.setdefault(dt_iso, {"date": dt_iso})
            bucket[p["commodity_key"]] = nv
            bucket[f"{p['commodity_key']}__idx"] = rebased

    timeline_sorted = [chart_timeline[d] for d in sorted(chart_timeline.keys())]
    return {
        "series_meta": series_meta,
        "timeline": timeline_sorted,
        "observations": flat_observations,
    }


@router.get("/prices")
def get_commodity_prices(
    commodity_keys: Optional[str] = Query(
        default=None, description="Comma-separated commodity_key list"
    ),
    source_key: Optional[str] = Query(default=None),
    frequency: Optional[str] = Query(default=None),
    date_from: Optional[date] = Query(default=None),
    date_to: Optional[date] = Query(default=None),
) -> Dict[str, Any]:
    return _query_commodity_prices(
        commodity_keys=commodity_keys,
        source_key=source_key,
        frequency=frequency,
        date_from=date_from,
        date_to=date_to,
    )


@router.get("/prices/export")
def export_commodity_prices_csv(
    commodity_keys: Optional[str] = Query(default=None),
    source_key: Optional[str] = Query(default=None),
    frequency: Optional[str] = Query(default=None),
    date_from: Optional[date] = Query(default=None),
    date_to: Optional[date] = Query(default=None),
) -> StreamingResponse:
    data = _query_commodity_prices(
        commodity_keys=commodity_keys,
        source_key=source_key,
        frequency=frequency,
        date_from=date_from,
        date_to=date_to,
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "source_key",
            "commodity_key",
            "commodity_name",
            "series_code",
            "frequency",
            "observation_date",
            "period_label",
            "original_value",
            "original_unit",
            "normalized_value",
            "normalized_unit",
            "rebased_index_100",
            "source_url",
        ]
    )
    for row in data["observations"]:
        writer.writerow(
            [
                sanitize_csv_cell(row["source_key"]),
                sanitize_csv_cell(row["commodity_key"]),
                sanitize_csv_cell(row["commodity_name"]),
                sanitize_csv_cell(row["series_code"]),
                sanitize_csv_cell(row["frequency"]),
                sanitize_csv_cell(row["observation_date"]),
                sanitize_csv_cell(row["period_label"]),
                row["original_value"],
                sanitize_csv_cell(row["original_unit"]),
                row["normalized_value"],
                sanitize_csv_cell(row["normalized_unit"]),
                row["rebased_index_100"],
                sanitize_csv_cell(row["source_url"]),
            ]
        )
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=ecco_commodity_prices_export.csv"
        },
    )


@router.post("/agent/run", status_code=202)
def run_commodity_agent(
    req: AgentRunRequest,
) -> Dict[str, Any]:
    _ensure_ready()
    try:
        job = JOB_MANAGER.start_job(
            scope=req.scope,
            commodity_keys=req.commodity_keys,
            source_keys=req.source_keys,
            include_non_automated=req.include_non_automated
            or req.scope == "include_restricted",
            frequency=req.frequency,
            date_from=req.date_from,
            date_to=req.date_to,
            run_async=True,
        )
        return _serialize_job(job)
    except DuplicateJobConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.get("/agent/jobs")
def list_agent_jobs(limit: int = Query(default=20, ge=1, le=100)) -> Dict[str, Any]:
    _ensure_ready()
    with engine.connect() as conn:
        jobs = (
            conn.execute(
                select(retrieval_jobs)
                .order_by(retrieval_jobs.c.created_at.desc())
                .limit(limit)
            )
            .mappings()
            .all()
        )
        job_ids = [j["job_id"] for j in jobs]
        items_by_job: Dict[str, List[Dict[str, Any]]] = {}
        if job_ids:
            items = (
                conn.execute(
                    select(retrieval_job_items)
                    .where(retrieval_job_items.c.job_id.in_(job_ids))
                    .order_by(retrieval_job_items.c.item_id.asc())
                )
                .mappings()
                .all()
            )
            for it in items:
                items_by_job.setdefault(it["job_id"], []).append(
                    {
                        **{k: v for k, v in it.items()},
                        "updated_at": it["updated_at"].isoformat(),
                    }
                )

    return {
        "jobs": [
            _serialize_job({**dict(j), "items": items_by_job.get(j["job_id"], [])})
            for j in jobs
        ]
    }


@router.get("/agent/jobs/{job_id}")
def get_agent_job_detail(job_id: str) -> Dict[str, Any]:
    _ensure_ready()
    try:
        job = JOB_MANAGER.get_job_status(job_id)
        return _serialize_job(job)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Job `{job_id}` not found.")


@router.post("/rag/query")
def query_commodity_knowledge_base(req: RagQueryRequest) -> Dict[str, Any]:
    _ensure_ready()
    try:
        return query_commodity_rag(
            req.question,
            top_k=req.top_k,
            source_key=req.source_key,
            doc_type=req.doc_type,
            date_from=req.date_from,
            date_to=req.date_to,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/rag/evaluate")
def evaluate_commodity_rag_endpoint() -> Dict[str, Any]:
    _ensure_ready()
    return evaluate_rag_system()


@router.post("/rag/rebuild")
def rebuild_commodity_kb_endpoint(
    run_async: bool = Query(default=False),
) -> Dict[str, Any]:
    _ensure_ready()
    if run_async:
        return CORE_JOB_MANAGER.submit(
            job_type="rag_rebuild",
            params={"trigger": "api"},
            fn=rebuild_knowledge_base,
            requested_by="workspace",
        )
    return rebuild_knowledge_base()


@router.get("/rag/documents")
def list_kb_documents(
    doc_type: Optional[str] = Query(default=None),
    limit: int = Query(default=30, ge=1, le=200),
) -> Dict[str, Any]:
    _ensure_ready()
    with engine.connect() as conn:
        stmt = select(
            kb_documents.c.doc_id,
            kb_documents.c.doc_type,
            kb_documents.c.title,
            kb_documents.c.source_key,
            kb_documents.c.commodity_key,
            kb_documents.c.material_key,
            kb_documents.c.observation_date,
            kb_documents.c.updated_at,
        )
        if doc_type:
            stmt = stmt.where(kb_documents.c.doc_type == doc_type)
        rows = (
            conn.execute(stmt.order_by(kb_documents.c.doc_type, kb_documents.c.title).limit(limit))
            .mappings()
            .all()
        )
        type_counts = [
            {"doc_type": r[0], "count": int(r[1])}
            for r in conn.execute(
                select(kb_documents.c.doc_type, func.count(kb_documents.c.doc_id))
                .group_by(kb_documents.c.doc_type)
                .order_by(func.count(kb_documents.c.doc_id).desc())
            ).fetchall()
        ]
    return {
        "type_counts": type_counts,
        "documents": [
            {
                **{k: v for k, v in r.items()},
                "observation_date": (
                    r["observation_date"].isoformat() if r["observation_date"] else None
                ),
                "updated_at": r["updated_at"].isoformat(),
            }
            for r in rows
        ],
    }


def _serialize_job(job: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(job)
    for k in ("date_from", "date_to", "created_at", "started_at", "finished_at"):
        if out.get(k) is not None and hasattr(out[k], "isoformat"):
            out[k] = out[k].isoformat()
    serialized_items = []
    for it in out.get("items") or []:
        it_d = dict(it)
        if it_d.get("updated_at") is not None and hasattr(it_d["updated_at"], "isoformat"):
            it_d["updated_at"] = it_d["updated_at"].isoformat()
        serialized_items.append(it_d)
    out["items"] = serialized_items
    return out
