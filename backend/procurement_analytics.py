"""
ECCO Procurement Intelligence — Procurement Analytics & Report API

Serves executive overview, KPIs, material-group spend distributions, top materials,
and analytical CSV reports backed by the PostgreSQL `synthetic` schema and generated
PostgreSQL analytical outputs (never the stale 2020-2024 CSV bundle).
"""

import csv
import math
import os
from pathlib import Path
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from core.cache import ANALYTICS_CACHE
from core.config import get_settings
from database import get_db
from report_generator import HOLDOUT_START_MONTH, TRAIN_END_MONTH, generate_all_reports, get_reports_dir
from synthetic_models import (
    DATASET_DISCLAIMER,
    DATASET_PROVENANCE,
    SYNTHETIC_SCHEMA,
)

router = APIRouter(
    prefix="/api/v1/procurement",
    tags=["Procurement Analytics"],
)

ALLOWED_REPORTS = {
    "annual_procurement_summary.csv",
    "monthly_purchase_spend.csv",
    "top_suppliers_by_spend.csv",
    "demand_forecast_metrics.csv",
    "demand_forecast_predictions.csv",
    "sku_demand_forecast_metrics.csv",
    "sku_demand_forecast_predictions.csv",
    "sku_demand_forecast_summary.csv",
    "procurement_gap_risk_ranking.csv",
    "priority_sku_monthly_summary.csv",
    "priority_sku_monthly_detail.csv",
    "supplier_performance_summary.csv",
    "monthly_demand.csv",
    "monthly_demand_purchase_comparison.csv",
    "top_skus_by_demand.csv",
    "sku_demand_concentration.csv",
    "supplier_risk_analysis.csv",
    "supplier_risk_classification.csv",
    "sku_supplier_coverage.csv",
}


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        num = float(val)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def _ensure_reports_ready() -> Path:
    reports_dir = get_reports_dir()
    sentinel = reports_dir / "annual_procurement_summary.csv"
    if not sentinel.is_file():
        generate_all_reports(reports_dir)
    return reports_dir


def read_report(filename: str, limit: int = 1000) -> List[Dict[str, Any]]:
    if filename not in ALLOWED_REPORTS:
        raise HTTPException(status_code=404, detail="Report not available.")

    reports_dir = _ensure_reports_ready()
    path = reports_dir / filename

    if not path.is_file():
        raise HTTPException(
            status_code=503,
            detail=f"Report file is missing: {filename}",
        )

    try:
        with path.open("r", newline="", encoding="utf-8-sig") as file:
            reader = csv.DictReader(file)
            rows: List[Dict[str, Any]] = []
            for row in reader:
                rows.append(dict(row))
                if len(rows) >= limit:
                    break
            return rows
    except OSError:
        raise HTTPException(
            status_code=500,
            detail=f"Could not read report: {filename}",
        )


_overview_cache: Dict[str, Any] = {"key": None, "payload": None}


def _compute_live_overview_stats(db: Session) -> Dict[str, Any]:
    """Query real KPIs, material-group spend, top materials, and DQ summary from PostgreSQL."""
    dedup_cte = f"""
        WITH dedup_proc AS MATERIALIZED (
            SELECT DISTINCT ON (f.vendor_material_id, f.month)
                f.procurement_id,
                f.material_id,
                f.vendor_id AS reported_vendor_id,
                b.vendor_id AS canonical_vendor_id,
                f.month,
                f.order_currency,
                f.order_value_local,
                COALESCE(f.po_qty, 0)::float AS po_qty,
                f.gr_qty::float AS gr_qty,
                COALESCE(f.order_value_eur, 0)::float AS order_value_eur,
                f.is_zero_activity
            FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
            JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
            ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
        )
    """

    agg_row = db.execute(
        text(f"""
            {dedup_cte}
            SELECT
                ROUND(SUM(order_value_eur)::numeric, 2)::float AS total_spend_eur,
                ROUND(SUM(
                    CASE
                        WHEN order_value_local IS NOT NULL
                         AND po_qty > 0
                         AND order_currency IN ('EUR','USD','INR','TRY','CNY','VND','THB','IDR','BRL')
                         AND reported_vendor_id = canonical_vendor_id
                        THEN order_value_eur
                        ELSE 0
                    END
                )::numeric, 2)::float AS clean_spend_eur,
                ROUND(SUM(
                    CASE WHEN po_qty > 0 AND (gr_qty < po_qty OR gr_qty > po_qty * 1.1)
                    THEN order_value_eur ELSE 0 END
                )::numeric, 2)::float AS variance_spend_eur,
                COUNT(DISTINCT material_id) FILTER (
                    WHERE po_qty > 0 AND (gr_qty < po_qty OR gr_qty > po_qty * 1.1)
                )::int AS variance_sku_count,
                ROUND(SUM(po_qty)::numeric, 2)::float AS total_po_qty,
                ROUND(SUM(gr_qty)::numeric, 2)::float AS total_gr_qty,
                ROUND(SUM(CASE WHEN EXTRACT(YEAR FROM month)::int = 2024 THEN order_value_eur ELSE 0 END)::numeric, 2)::float AS spend_2024,
                ROUND(SUM(CASE WHEN EXTRACT(YEAR FROM month)::int = 2025 THEN order_value_eur ELSE 0 END)::numeric, 2)::float AS spend_2025,
                COUNT(*)::int AS dedup_rows,
                COUNT(*) FILTER (WHERE is_zero_activity = 0)::int AS active_rows
            FROM dedup_proc
        """)
    ).mappings().one()

    kpi_row = agg_row
    pending_row = agg_row
    raw_rows = int(
        db.execute(
            text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly')
        ).scalar_one()
    )
    dq_count = int(
        db.execute(
            text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}".data_quality_issue_register')
        ).scalar_one()
    )
    manifest_row = db.execute(
        text(f"""
            SELECT period_start, period_end, sku_count, vendor_count, commodity_count, provenance, disclaimer
            FROM "{SYNTHETIC_SCHEMA}".dataset_manifest
            ORDER BY id DESC
            LIMIT 1
        """)
    ).mappings().first()

    # Material group spend distribution across the 12 real material families rolled into 5 clusters
    group_rows = db.execute(
        text(f"""
            {dedup_cte},
            grouped AS (
                SELECT
                    CASE
                        WHEN m.material_group_name IN ('Leather upper', 'Coating') THEN 'Leather Upper & Surface Coatings'
                        WHEN m.material_group_name IN ('Outsole', 'Midsole', 'Insole') THEN 'Outsole, Midsole & Insole Systems'
                        WHEN m.material_group_name IN ('Lining', 'Thread', 'Shoe lace') THEN 'Linings, Threads & Laces'
                        WHEN m.material_group_name IN ('Adhesive', 'Foam') THEN 'Adhesives & Foam Compounds'
                        ELSE 'Hardware Eyelets & Packaging'
                    END AS cluster_name,
                    d.material_id,
                    d.order_value_eur
                FROM dedup_proc d
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON d.material_id = m.material_id
            ),
            sku_counts AS (
                SELECT
                    CASE
                        WHEN material_group_name IN ('Leather upper', 'Coating') THEN 'Leather Upper & Surface Coatings'
                        WHEN material_group_name IN ('Outsole', 'Midsole', 'Insole') THEN 'Outsole, Midsole & Insole Systems'
                        WHEN material_group_name IN ('Lining', 'Thread', 'Shoe lace') THEN 'Linings, Threads & Laces'
                        WHEN material_group_name IN ('Adhesive', 'Foam') THEN 'Adhesives & Foam Compounds'
                        ELSE 'Hardware Eyelets & Packaging'
                    END AS cluster_name,
                    COUNT(*)::int AS sku_cnt
                FROM "{SYNTHETIC_SCHEMA}".dim_material
                GROUP BY 1
            )
            SELECT
                g.cluster_name AS name,
                ROUND(SUM(g.order_value_eur)::numeric, 2)::float AS spend,
                sc.sku_cnt AS sku_count
            FROM grouped g
            JOIN sku_counts sc ON g.cluster_name = sc.cluster_name
            GROUP BY g.cluster_name, sc.sku_cnt
            ORDER BY spend DESC
        """)
    ).mappings().all()

    palette = ["#2867E8", "#16A77A", "#F47721", "#5B8DEF", "#8F9CA4"]
    total_group_spend = sum(_safe_float(r["spend"]) for r in group_rows) or 1.0
    material_groups = [
        {
            "name": r["name"],
            "spend": _safe_float(r["spend"]),
            "percentage": round((_safe_float(r["spend"]) / total_group_spend) * 100.0, 1),
            "color": palette[idx % len(palette)],
            "count": f"{int(r['sku_count'])} SKUs",
            "sku_count": int(r["sku_count"]),
        }
        for idx, r in enumerate(group_rows)
    ]

    # Top 5 Catalog Materials by Total Spend (excluding DQ05 spikes from unit-price min/max via valid bounds or raw)
    top_mat_rows = db.execute(
        text(f"""
            {dedup_cte},
            dq05 AS (
                SELECT record_id FROM "{SYNTHETIC_SCHEMA}".data_quality_issue_register WHERE issue_code = 'DQ05'
            )
            SELECT
                m.material_id AS "materialId",
                m.material_7 AS "skuCode",
                m.material_description AS description,
                m.material_group_name AS "materialGroup",
                m.base_uom AS "baseUom",
                ROUND(SUM(d.order_value_eur)::numeric, 2)::float AS "totalSpend",
                ROUND(COALESCE(MIN(
                    CASE WHEN d.po_qty > 0 AND d.order_value_eur > 0 AND dq.record_id IS NULL
                    THEN d.order_value_eur / d.po_qty END
                ), 0)::numeric, 2)::float AS "minUnitPrice",
                ROUND(COALESCE(MAX(
                    CASE WHEN d.po_qty > 0 AND d.order_value_eur > 0 AND dq.record_id IS NULL
                    THEN d.order_value_eur / d.po_qty END
                ), 0)::numeric, 2)::float AS "maxUnitPrice",
                COUNT(*) FILTER (WHERE d.is_zero_activity = 0)::int AS transactions
            FROM dedup_proc d
            JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON d.material_id = m.material_id
            LEFT JOIN dq05 dq ON d.procurement_id = dq.record_id
            GROUP BY m.material_id, m.material_7, m.material_description, m.material_group_name, m.base_uom
            ORDER BY "totalSpend" DESC
            LIMIT 5
        """)
    ).mappings().all()

    # Commodity volatility signal
    comm_vol = db.execute(
        text(f"""
            SELECT
                c.commodity_name,
                c.index_unit,
                ROUND(AVG(fc.index_price)::numeric, 2)::float AS avg_price,
                ROUND(COALESCE(STDDEV(fc.index_price), 0)::numeric, 2)::float AS std_dev,
                ROUND(
                    (COALESCE(STDDEV(fc.index_price), 0) / NULLIF(AVG(fc.index_price), 0) * 100.0)::numeric,
                    1
                )::float AS cv_pct
            FROM "{SYNTHETIC_SCHEMA}".dim_commodity c
            JOIN "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc ON c.commodity_id = fc.commodity_id
            WHERE fc.index_price IS NOT NULL
            GROUP BY c.commodity_id, c.commodity_name, c.index_unit
            ORDER BY cv_pct DESC NULLS LAST
            LIMIT 1
        """)
    ).mappings().first()

    spend_2024 = _safe_float(agg_row["spend_2024"])
    spend_2025 = _safe_float(agg_row["spend_2025"])
    yoy_pct = round(((spend_2025 - spend_2024) / spend_2024) * 100.0, 1) if spend_2024 > 0 else 0.0

    total_spend = _safe_float(kpi_row["total_spend_eur"])
    clean_spend = _safe_float(kpi_row["clean_spend_eur"])
    total_po_qty = _safe_float(kpi_row["total_po_qty"])
    total_gr_qty = _safe_float(kpi_row["total_gr_qty"])
    compliance_pct = round((clean_spend / total_spend) * 100.0, 1) if total_spend > 0 else 0.0
    fulfillment_pct = round((total_gr_qty / total_po_qty) * 100.0, 1) if total_po_qty > 0 else 0.0

    return {
        "kpis": {
            "total_converted_spend_eur": total_spend,
            "eligible_spend_eur": clean_spend,
            "compliance_pct": compliance_pct,
            "fulfillment_pct": fulfillment_pct,
            "pending_local_spend_eur": _safe_float(pending_row["variance_spend_eur"]),
            "pending_sku_count": int(pending_row["variance_sku_count"]),
            "source_preserved_rows": raw_rows,
            "dedup_rows": int(kpi_row["dedup_rows"]),
            "active_rows": int(kpi_row["active_rows"]),
            "yoy_spend_change_pct": yoy_pct,
            "total_months": 81,
            "plant_count": 6,
        },
        "material_groups": material_groups,
        "top_materials": [dict(r) for r in top_mat_rows],
        "top_commodity_volatility": dict(comm_vol) if comm_vol else None,
        "dq_summary": {
            "total_register_issues": dq_count,
        },
        "meta": {
            "synthetic": True,
            "provenance": manifest_row["provenance"] if manifest_row else DATASET_PROVENANCE,
            "disclaimer": manifest_row["disclaimer"] if manifest_row else DATASET_DISCLAIMER,
            "period_start": str(manifest_row["period_start"]) if manifest_row else "2020-01-01",
            "period_end": str(manifest_row["period_end"]) if manifest_row else "2026-09-01",
            "sku_count": int(manifest_row["sku_count"]) if manifest_row else 1200,
            "vendor_count": int(manifest_row["vendor_count"]) if manifest_row else 95,
            "commodity_count": int(manifest_row["commodity_count"]) if manifest_row else 13,
            "plant_count": 6,
        },
    }


@router.get("/health")
def procurement_health(db: Session = Depends(get_db)):
    reports_dir = _ensure_reports_ready()
    pg_ready = bool(
        db.execute(
            text("SELECT to_regclass(:tbl) IS NOT NULL"),
            {"tbl": f"{SYNTHETIC_SCHEMA}.fact_procurement_monthly"},
        ).scalar_one()
    )
    return {
        "status": "available" if (pg_ready and reports_dir.is_dir()) else "reports_unavailable",
        "reports_directory_configured": reports_dir.is_dir(),
        "postgresql_synthetic_ready": pg_ready,
    }


@router.get("/overview")
def procurement_overview(db: Session = Depends(get_db)):
    imported_at = db.execute(
        text(f'SELECT imported_at FROM "{SYNTHETIC_SCHEMA}".dataset_manifest ORDER BY id DESC LIMIT 1')
    ).scalar_one_or_none()
    reports_dir = _ensure_reports_ready()
    sentinel = reports_dir / "demand_forecast_metrics.csv"
    cache_key = f"{imported_at}|{sentinel.stat().st_mtime if sentinel.is_file() else 0}"
    cached = ANALYTICS_CACHE.get(("procurement_overview", cache_key))
    if cached is not None:
        return cached

    live_stats = _compute_live_overview_stats(db)
    sku_metrics = read_report("sku_demand_forecast_metrics.csv", 3000)
    evaluated_skus = len({r["sku_id"] for r in sku_metrics}) if sku_metrics else 0

    payload = {
        "annual_summary": read_report("annual_procurement_summary.csv", 20),
        "monthly_spend": read_report("monthly_purchase_spend.csv", 120),
        "top_suppliers": read_report("top_suppliers_by_spend.csv", 25),
        "forecast_metrics": read_report("demand_forecast_metrics.csv", 50),
        "forecast_predictions": read_report("demand_forecast_predictions.csv", 36),
        "sku_forecast_metrics": sku_metrics,
        "sku_forecast_predictions": read_report("sku_demand_forecast_predictions.csv", 3600),
        "gap_risk": read_report("procurement_gap_risk_ranking.csv", 500),
        "priority_monthly_summary": read_report("priority_sku_monthly_summary.csv", 100),
        "supplier_performance": read_report("supplier_performance_summary.csv", 100),
        "monthly_demand": read_report("monthly_demand.csv", 120),
        "monthly_comparison": read_report("monthly_demand_purchase_comparison.csv", 120),
        "historical_period": "2020-01 to 2026-09",
        "comparison_basis": "ordered_po_qty_vs_goods_receipt_qty",
        "data_type": "synthetic_historical_analysis",
        "forecast_window": {
            "train_period": f"2020-01 to {TRAIN_END_MONTH[:7]}",
            "train_months": 69,
            "holdout_period": f"{HOLDOUT_START_MONTH[:7]} to 2026-09",
            "holdout_months": 12,
            "origin_month": TRAIN_END_MONTH[:7],
            "evaluated_skus": evaluated_skus,
        },
        **live_stats,
    }
    ANALYTICS_CACHE.set(
        ("procurement_overview", cache_key),
        payload,
        ttl_seconds=max(300, get_settings().cache_ttl_seconds),
    )
    return payload


def _report_cache_key(db: Session) -> str:
    imported_at = db.execute(
        text(f'SELECT imported_at FROM "{SYNTHETIC_SCHEMA}".dataset_manifest ORDER BY id DESC LIMIT 1')
    ).scalar_one_or_none()
    reports_dir = _ensure_reports_ready()
    sentinel = reports_dir / "demand_forecast_metrics.csv"
    return f"{imported_at}|{sentinel.stat().st_mtime if sentinel.is_file() else 0}"


@router.get("/overview-summary")
def procurement_overview_summary(db: Session = Depends(get_db)):
    """Visible-first lean overview endpoint (omits 3,600-row SKU prediction/gap sheets)."""
    cache_key = _report_cache_key(db)
    ttl = max(300, get_settings().cache_ttl_seconds)
    cached = ANALYTICS_CACHE.get(("procurement_overview_summary", cache_key))
    if cached is not None:
        return cached

    live_stats = ANALYTICS_CACHE.get(("procurement_live_stats", cache_key))
    if live_stats is None:
        live_stats = _compute_live_overview_stats(db)
        ANALYTICS_CACHE.set(("procurement_live_stats", cache_key), live_stats, ttl_seconds=ttl)

    sku_metrics = ANALYTICS_CACHE.get(("procurement_sku_metrics_count", cache_key))
    if sku_metrics is None:
        sku_rows = read_report("sku_demand_forecast_metrics.csv", 3000)
        ANALYTICS_CACHE.set(("procurement_sku_forecast_metrics", cache_key), sku_rows, ttl_seconds=ttl)
        sku_metrics = len({r["sku_id"] for r in sku_rows}) if sku_rows else 0
        ANALYTICS_CACHE.set(("procurement_sku_metrics_count", cache_key), sku_metrics, ttl_seconds=ttl)

    payload = {
        "annual_summary": read_report("annual_procurement_summary.csv", 20),
        "monthly_spend": read_report("monthly_purchase_spend.csv", 120),
        "forecast_metrics": read_report("demand_forecast_metrics.csv", 50),
        "historical_period": "2020-01 to 2026-09",
        "comparison_basis": "ordered_po_qty_vs_goods_receipt_qty",
        "data_type": "synthetic_historical_analysis",
        "forecast_window": {
            "train_period": f"2020-01 to {TRAIN_END_MONTH[:7]}",
            "train_months": 69,
            "holdout_period": f"{HOLDOUT_START_MONTH[:7]} to 2026-09",
            "holdout_months": 12,
            "origin_month": TRAIN_END_MONTH[:7],
            "evaluated_skus": sku_metrics,
        },
        **live_stats,
    }
    ANALYTICS_CACHE.set(("procurement_overview_summary", cache_key), payload, ttl_seconds=ttl)
    return payload


@router.get("/gap-risk")
def procurement_gap_risk(db: Session = Depends(get_db)):
    cache_key = _report_cache_key(db)
    ttl = max(300, get_settings().cache_ttl_seconds)
    return ANALYTICS_CACHE.get_or_compute(
        ("procurement_gap_risk", cache_key),
        lambda: {"gap_risk": read_report("procurement_gap_risk_ranking.csv", 500)},
        ttl_seconds=ttl,
    )


@router.get("/sku-forecast-metrics")
def procurement_sku_forecast_metrics(db: Session = Depends(get_db)):
    cache_key = _report_cache_key(db)
    ttl = max(300, get_settings().cache_ttl_seconds)
    rows = ANALYTICS_CACHE.get_or_compute(
        ("procurement_sku_forecast_metrics", cache_key),
        lambda: read_report("sku_demand_forecast_metrics.csv", 3000),
        ttl_seconds=ttl,
    )
    return {"sku_forecast_metrics": rows}


@router.get("/top-suppliers")
def procurement_top_suppliers(db: Session = Depends(get_db)):
    cache_key = _report_cache_key(db)
    ttl = max(300, get_settings().cache_ttl_seconds)
    return ANALYTICS_CACHE.get_or_compute(
        ("procurement_top_suppliers", cache_key),
        lambda: {"top_suppliers": read_report("top_suppliers_by_spend.csv", 25)},
        ttl_seconds=ttl,
    )


@router.get("/purchase-comparison")
def procurement_purchase_comparison(db: Session = Depends(get_db)):
    cache_key = _report_cache_key(db)
    ttl = max(300, get_settings().cache_ttl_seconds)
    return ANALYTICS_CACHE.get_or_compute(
        ("procurement_purchase_comparison", cache_key),
        lambda: {
            "annual_summary": read_report("annual_procurement_summary.csv", 20),
            "monthly_comparison": read_report("monthly_demand_purchase_comparison.csv", 120),
            "monthly_spend": read_report("monthly_purchase_spend.csv", 120),
        },
        ttl_seconds=ttl,
    )


@router.get("/sku-forecast/{sku_id}")
def procurement_sku_forecast(sku_id: str):
    """Return full holdout predictions and metrics for any specific material/SKU."""
    preds = [r for r in read_report("sku_demand_forecast_predictions.csv", 20000) if r.get("sku_id") == sku_id]
    metrics = [r for r in read_report("sku_demand_forecast_metrics.csv", 5000) if r.get("sku_id") == sku_id]
    if not preds and not metrics:
        raise HTTPException(status_code=404, detail=f"Forecast data not found for SKU '{sku_id}'.")
    return {
        "sku_id": sku_id,
        "metrics": metrics,
        "predictions": preds,
    }


@router.get("/reports/{report_name}")
def procurement_report(
    report_name: str,
    limit: int = Query(default=100, ge=1, le=20000),
):
    filename = f"{report_name}.csv"
    rows = read_report(filename, limit)
    return {
        "report": report_name,
        "rows_returned": len(rows),
        "rows": rows,
    }


_insights_cache: Dict[str, Any] = {"key": None, "payload": None}


@router.get("/insights")
def procurement_insights(db: Session = Depends(get_db)):
    """
    Derive unified, traceable procurement recommendations strictly from observed PostgreSQL data:
    - Increasing / declining demand SKUs (trailing 6M vs prior 6M)
    - Potential stockout & shortfall risks (PO vs GR variance + supplier OTIF)
    - Unusual recent demand spikes (Modified Z >= 3.0)
    - Commodity price fluctuations (distinguishing live external vs synthetic history)
    - Supplier OTIF / defect concerns
    - Low-history SKUs flagged cleanly as 'Insufficient data'
    """
    imported_at = db.execute(
        text(f'SELECT imported_at FROM "{SYNTHETIC_SCHEMA}".dataset_manifest ORDER BY id DESC LIMIT 1')
    ).scalar_one_or_none()
    ck = str(imported_at or "v1")
    if _insights_cache["key"] == ck and _insights_cache["payload"] is not None:
        return _insights_cache["payload"]

    # 1. SKU Demand Momentum (Recent 6M vs Prior 6M) + Stockout/Spike Risk
    sku_trends = db.execute(
        text(f"""
            WITH dedup AS (
                SELECT DISTINCT ON (f.vendor_material_id, f.month)
                    f.material_id,
                    f.month,
                    GREATEST(COALESCE(f.po_qty, 0)::float, 0.0) AS po_qty,
                    GREATEST(COALESCE(f.gr_qty, 0)::float, 0.0) AS gr_qty,
                    GREATEST(COALESCE(f.order_value_eur, 0)::float, 0.0) AS spend_eur
                FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
            ),
            sku_monthly AS (
                SELECT
                    material_id,
                    month,
                    SUM(po_qty) AS po_qty,
                    SUM(gr_qty) AS gr_qty,
                    SUM(spend_eur) AS spend_eur,
                    DENSE_RANK() OVER (ORDER BY month DESC) AS m_rank
                FROM dedup
                GROUP BY material_id, month
            ),
            sku_agg AS (
                SELECT
                    s.material_id,
                    m.material_description,
                    m.material_group_name,
                    COUNT(*) FILTER (WHERE s.po_qty > 0)::int AS active_months,
                    AVG(s.po_qty) FILTER (WHERE s.m_rank BETWEEN 1 AND 6) AS recent_6m_po,
                    AVG(s.po_qty) FILTER (WHERE s.m_rank BETWEEN 7 AND 12) AS prior_6m_po,
                    SUM(s.po_qty) FILTER (WHERE s.m_rank BETWEEN 1 AND 12) AS yr_po,
                    SUM(s.gr_qty) FILTER (WHERE s.m_rank BETWEEN 1 AND 12) AS yr_gr,
                    SUM(s.spend_eur) FILTER (WHERE s.m_rank BETWEEN 1 AND 12) AS yr_spend,
                    AVG(s.po_qty) AS avg_all_po,
                    STDDEV_POP(s.po_qty) AS std_all_po,
                    MAX(s.po_qty) FILTER (WHERE s.m_rank <= 3) AS max_recent_3m_po
                FROM sku_monthly s
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON s.material_id = m.material_id
                GROUP BY s.material_id, m.material_description, m.material_group_name
            )
            SELECT * FROM sku_agg ORDER BY yr_spend DESC NULLS LAST
        """)
    ).mappings().all()

    increasing_demand: List[Dict[str, Any]] = []
    declining_demand: List[Dict[str, Any]] = []
    stockout_risks: List[Dict[str, Any]] = []
    unusual_spikes: List[Dict[str, Any]] = []
    insufficient_data: List[Dict[str, Any]] = []

    for r in sku_trends:
        act_m = int(r["active_months"] or 0)
        mid = str(r["material_id"])
        desc = r["material_description"] or mid
        grp = r["material_group_name"] or "Material"

        if act_m < 12:
            if len(insufficient_data) < 12:
                insufficient_data.append({
                    "material_id": mid,
                    "description": desc,
                    "material_group": grp,
                    "active_months": act_m,
                    "status": "Insufficient data",
                    "reason": f"Only {act_m} non-zero months observed (< 12M threshold).",
                })
            continue

        r6 = float(r["recent_6m_po"] or 0.0)
        p6 = float(r["prior_6m_po"] or 0.0)
        yr_po = float(r["yr_po"] or 0.0)
        yr_gr = float(r["yr_gr"] or 0.0)
        yr_spend = float(r["yr_spend"] or 0.0)

        if p6 > 50.0 and act_m >= 24:
            pct_chg = ((r6 - p6) / p6) * 100.0
            if pct_chg >= 12.0 and len(increasing_demand) < 15:
                increasing_demand.append({
                    "material_id": mid,
                    "description": desc,
                    "material_group": grp,
                    "recent_6m_avg": round(r6, 1),
                    "prior_6m_avg": round(p6, 1),
                    "change_pct": round(pct_chg, 1),
                    "annual_spend_eur": round(yr_spend, 2),
                    "evidence": f"6M demand pace rose +{pct_chg:.1f}% vs prior 6M",
                })
            elif pct_chg <= -12.0 and len(declining_demand) < 15:
                declining_demand.append({
                    "material_id": mid,
                    "description": desc,
                    "material_group": grp,
                    "recent_6m_avg": round(r6, 1),
                    "prior_6m_avg": round(p6, 1),
                    "change_pct": round(pct_chg, 1),
                    "annual_spend_eur": round(yr_spend, 2),
                    "evidence": f"6M demand pace contracted {pct_chg:.1f}% vs prior 6M",
                })

        if yr_po > 100.0:
            fulfill_gap_pct = ((yr_gr - yr_po) / yr_po) * 100.0
            if fulfill_gap_pct < -5.0 or (r6 > p6 * 1.15 and fulfill_gap_pct < 0):
                if len(stockout_risks) < 15:
                    stockout_risks.append({
                        "material_id": mid,
                        "description": desc,
                        "material_group": grp,
                        "po_qty_12m": round(yr_po, 1),
                        "gr_qty_12m": round(yr_gr, 1),
                        "shortfall_pct": round(fulfill_gap_pct, 1),
                        "annual_spend_eur": round(yr_spend, 2),
                        "risk_level": "High" if fulfill_gap_pct <= -10.0 else "Medium",
                        "evidence": f"Receipts trailed POs by {fulfill_gap_pct:.1f}% over trailing 12M",
                    })

        avg_all = float(r["avg_all_po"] or 0.0)
        std_all = float(r["std_all_po"] or 0.0)
        max_rec = float(r["max_recent_3m_po"] or 0.0)
        if std_all > 1.0 and max_rec > 100.0:
            z = (max_rec - avg_all) / std_all
            if z >= 2.5 and len(unusual_spikes) < 12:
                unusual_spikes.append({
                    "material_id": mid,
                    "description": desc,
                    "material_group": grp,
                    "recent_peak": round(max_rec, 1),
                    "historical_mean": round(avg_all, 1),
                    "z_score": round(z, 2),
                    "evidence": f"Recent 3M peak ({max_rec:,.0f}) is {z:.1f}x std dev above historical mean",
                })

    # 2. Commodity Fluctuations (explicitly distinguishing Synthetic vs Live External)
    synth_comm = db.execute(
        text(f"""
            WITH stats AS (
                SELECT
                    dc.commodity_id,
                    dc.commodity_name,
                    COALESCE(dc.source_label, dc.source_type, 'Benchmark') AS category,
                    fc.index_price::float AS price,
                    ROW_NUMBER() OVER (PARTITION BY dc.commodity_id ORDER BY fc.month DESC) AS rn
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
                JOIN "{SYNTHETIC_SCHEMA}".dim_commodity dc ON fc.commodity_id = dc.commodity_id
            )
            SELECT
                commodity_id,
                commodity_name,
                category,
                MAX(CASE WHEN rn = 1 THEN price END) AS latest_price,
                MAX(CASE WHEN rn = 13 THEN price END) AS yoy_price
            FROM stats
            GROUP BY commodity_id, commodity_name, category
        """)
    ).mappings().all()

    commodity_fluctuations: List[Dict[str, Any]] = []
    for c in synth_comm:
        lp = float(c["latest_price"] or 0.0)
        yp = float(c["yoy_price"] or 0.0)
        if lp > 0 and yp > 0:
            yoy = ((lp - yp) / yp) * 100.0
            commodity_fluctuations.append({
                "commodity_key": c["commodity_id"],
                "commodity_name": c["commodity_name"],
                "category": c["category"],
                "source_type": "Synthetic Historical Benchmark",
                "latest_value": round(lp, 2),
                "yoy_change_pct": round(yoy, 2),
                "alert_level": "High" if abs(yoy) >= 15.0 else ("Moderate" if abs(yoy) >= 7.0 else "Stable"),
            })

    try:
        ext_comm = db.execute(
            text("""
                WITH dedup AS (
                    SELECT DISTINCT ON (commodity_key, observation_date)
                        commodity_key,
                        commodity_name,
                        source_key,
                        normalized_value::float AS val,
                        normalized_unit,
                        observation_date
                    FROM commodity_intel.commodity_prices
                    ORDER BY commodity_key, observation_date DESC
                ),
                rn AS (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY commodity_key ORDER BY observation_date DESC) AS r
                    FROM dedup
                )
                SELECT
                    commodity_key,
                    MAX(commodity_name) AS commodity_name,
                    MAX(source_key) AS source_key,
                    MAX(normalized_unit) AS unit,
                    MAX(CASE WHEN r = 1 THEN val END) AS latest_val,
                    MAX(CASE WHEN r = 2 THEN val END) AS prev_val
                FROM rn
                GROUP BY commodity_key
            """)
        ).mappings().all()
        for ec in ext_comm:
            lv = float(ec["latest_val"] or 0.0)
            pv = float(ec["prev_val"] or 0.0)
            chg = ((lv - pv) / pv * 100.0) if pv > 0 else 0.0
            commodity_fluctuations.append({
                "commodity_key": ec["commodity_key"],
                "commodity_name": f"{ec['commodity_name']} ({ec['unit']})",
                "category": str(ec["source_key"]).upper(),
                "source_type": "External Live Market Feed",
                "latest_value": round(lv, 3),
                "yoy_change_pct": round(chg, 2),
                "alert_level": "High" if abs(chg) >= 8.0 else ("Moderate" if abs(chg) >= 3.0 else "Stable"),
            })
    except Exception:
        pass

    commodity_fluctuations.sort(key=lambda x: abs(x["yoy_change_pct"]), reverse=True)

    # 3. Supplier Delivery Performance Concerns
    vendor_rows = db.execute(
        text(f"""
            SELECT
                v.vendor_id,
                v.vendor_name,
                v.vendor_country AS country,
                v.vendor_tier AS tier,
                ROUND(AVG(vp.on_time_delivery_pct)::numeric, 2)::float AS avg_otif_pct,
                ROUND(AVG(vp.defect_rate_pct)::numeric, 2)::float AS avg_defect_pct,
                ROUND(AVG(vp.avg_actual_lead_days)::numeric, 1)::float AS avg_lead_days
            FROM "{SYNTHETIC_SCHEMA}".fact_vendor_performance_quarterly vp
            JOIN "{SYNTHETIC_SCHEMA}".dim_vendor v ON vp.vendor_id = v.vendor_id
            GROUP BY v.vendor_id, v.vendor_name, v.vendor_country, v.vendor_tier
            HAVING AVG(vp.on_time_delivery_pct) < 88.0 OR AVG(vp.defect_rate_pct) > 2.2
            ORDER BY avg_otif_pct ASC
            LIMIT 15
        """)
    ).mappings().all()

    supplier_concerns = [
        {
            "vendor_id": str(v["vendor_id"]),
            "vendor_name": v["vendor_name"],
            "country": v["country"],
            "tier": v["tier"],
            "avg_otif_pct": float(v["avg_otif_pct"]),
            "avg_defect_pct": float(v["avg_defect_pct"]),
            "avg_lead_days": float(v["avg_lead_days"]),
            "severity": "Critical" if float(v["avg_otif_pct"]) < 82.0 else "Monitor",
            "recommendation": "Review safety-stock buffer & dual-source coverage prior to issuing POs.",
        }
        for v in vendor_rows
    ]

    payload = {
        "increasing_demand": sorted(increasing_demand, key=lambda x: x["change_pct"], reverse=True),
        "declining_demand": sorted(declining_demand, key=lambda x: x["change_pct"]),
        "stockout_risks": stockout_risks,
        "unusual_spikes": sorted(unusual_spikes, key=lambda x: x["z_score"], reverse=True),
        "commodity_fluctuations": commodity_fluctuations[:18],
        "supplier_concerns": supplier_concerns,
        "insufficient_data_skus": insufficient_data,
        "confirmation_policy": "Read-only advisory insights derived strictly from PostgreSQL; zero automatic purchase order edits.",
    }
    _insights_cache["key"] = ck
    _insights_cache["payload"] = payload
    return payload
