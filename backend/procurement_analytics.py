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
    if _overview_cache["key"] == cache_key and _overview_cache["payload"] is not None:
        return _overview_cache["payload"]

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
    _overview_cache["key"] = cache_key
    _overview_cache["payload"] = payload
    return payload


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
