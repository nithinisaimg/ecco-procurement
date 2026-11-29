"""
ECCO Procurement Intelligence — PostgreSQL Synthetic Dataset Analytics API

Replaces the legacy SQLite `synthetic_ecco.db` dependency by querying the
authoritative PostgreSQL `synthetic` schema directly via SQLAlchemy.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from database import get_db
from synthetic_models import (
    DATASET_DISCLAIMER,
    DATASET_PROVENANCE,
    DATASET_TABLE_SPECS,
    DQ_RULE_CATALOG,
    SYNTHETIC_SCHEMA,
)

router = APIRouter(
    prefix="/api/v1/synthetic",
    tags=["Synthetic Dataset Analytics"],
)


def _ensure_synthetic_ready(db: Session) -> None:
    exists = db.execute(
        text(
            "SELECT to_regclass(:tbl) IS NOT NULL"
        ),
        {"tbl": f"{SYNTHETIC_SCHEMA}.fact_procurement_monthly"},
    ).scalar_one()
    if not exists:
        raise HTTPException(
            status_code=503,
            detail=(
                "PostgreSQL `synthetic` schema is not populated yet. "
                "Run `python backend/import_synthetic_to_postgres.py` first."
            ),
        )


@router.get("/meta")
def get_synthetic_meta(db: Session = Depends(get_db)):
    """Dataset provenance and live PostgreSQL row counts for the synthetic package."""
    _ensure_synthetic_ready(db)

    manifest_row = db.execute(
        text(f"""
            SELECT period_start, period_end, sku_count, vendor_count,
                   relationship_count, commodity_count, synthetic, provenance, disclaimer
            FROM "{SYNTHETIC_SCHEMA}".dataset_manifest
            ORDER BY id DESC
            LIMIT 1
        """)
    ).mappings().first()

    row_counts = {}
    for table_name, _, _ in DATASET_TABLE_SPECS:
        cnt = db.execute(
            text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}"."{table_name}"')
        ).scalar_one()
        row_counts[table_name] = int(cnt)

    plant_count = int(
        db.execute(text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}".dim_plant')).scalar_one()
    )

    return {
        "synthetic": bool(manifest_row["synthetic"]) if manifest_row else True,
        "provenance": manifest_row["provenance"] if manifest_row else DATASET_PROVENANCE,
        "disclaimer": manifest_row["disclaimer"] if manifest_row else DATASET_DISCLAIMER,
        "period_start": str(manifest_row["period_start"]) if manifest_row else "2020-01-01",
        "period_end": str(manifest_row["period_end"]) if manifest_row else "2026-09-01",
        "total_months": 81,
        "sku_count": int(manifest_row["sku_count"]) if manifest_row else row_counts.get("dim_material", 1200),
        "vendor_count": int(manifest_row["vendor_count"]) if manifest_row else row_counts.get("dim_vendor", 95),
        "plant_count": plant_count,
        "commodity_count": int(manifest_row["commodity_count"]) if manifest_row else row_counts.get("dim_commodity", 13),
        "row_counts": row_counts,
        "storage_engine": "PostgreSQL (synthetic schema)",
    }


@router.get("/procurement-monthly")
def get_synthetic_procurement_monthly(
    year: Optional[int] = Query(
        None,
        description="Filter by year (2020-2026)",
    ),
    plant_id: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    """Aggregated monthly procurement spend, PO and GR quantities from PostgreSQL."""
    _ensure_synthetic_ready(db)

    filters = ["d.is_zero_activity = 0"]
    params: dict = {"limit": limit}

    if year is not None:
        filters.append("EXTRACT(YEAR FROM d.month)::int = :year")
        params["year"] = year

    if plant_id:
        filters.append("d.plant_id = :plant_id")
        params["plant_id"] = plant_id

    where_sql = " AND ".join(filters)

    sql = text(f"""
        WITH dedup_proc AS (
            SELECT DISTINCT ON (f.vendor_material_id, f.month)
                f.month,
                f.plant_id,
                f.material_id,
                b.vendor_id,
                f.order_value_eur,
                f.po_qty,
                f.gr_qty,
                f.is_zero_activity
            FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
            JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
            ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
        )
        SELECT
            to_char(d.month, 'YYYY-MM-DD') AS month,
            ROUND(SUM(COALESCE(d.order_value_eur, 0))::numeric, 2)::float AS total_spend_eur,
            ROUND(SUM(COALESCE(d.po_qty, 0))::numeric, 0)::float AS total_po_qty,
            ROUND(SUM(d.gr_qty)::numeric, 0)::float AS total_gr_qty,
            COUNT(DISTINCT d.material_id)::int AS active_materials,
            COUNT(DISTINCT d.vendor_id)::int AS active_vendors,
            COUNT(*)::int AS line_count
        FROM dedup_proc d
        WHERE {where_sql}
        GROUP BY d.month
        ORDER BY d.month ASC
        LIMIT :limit
    """)

    rows = db.execute(sql, params).mappings().all()

    return {
        "dataset": "synthetic_demonstration",
        "rows_returned": len(rows),
        "data": [dict(r) for r in rows],
    }


@router.get("/plants")
def get_synthetic_plants(db: Session = Depends(get_db)):
    """Synthetic plant dimension with aggregated PostgreSQL procurement footprint."""
    _ensure_synthetic_ready(db)

    sql = text(f"""
        WITH dedup_proc AS (
            SELECT DISTINCT ON (f.vendor_material_id, f.month)
                f.plant_id,
                b.vendor_id,
                f.material_id,
                f.order_value_eur,
                f.po_qty,
                f.is_zero_activity
            FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
            JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
            ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
        )
        SELECT
            p.plant_id,
            p.plant_name,
            p.country_code,
            po.purch_org_name AS region,
            ROUND(COALESCE(SUM(d.order_value_eur), 0)::numeric, 2)::float AS total_spend_eur,
            ROUND(COALESCE(SUM(d.po_qty), 0)::numeric, 0)::float AS total_po_qty,
            COUNT(DISTINCT d.vendor_id)::int AS vendor_count,
            COUNT(DISTINCT d.material_id)::int AS material_count
        FROM "{SYNTHETIC_SCHEMA}".dim_plant p
        LEFT JOIN "{SYNTHETIC_SCHEMA}".dim_purchasing_org po
            ON p.purch_org_id = po.purch_org_id
        LEFT JOIN dedup_proc d
            ON p.plant_id = d.plant_id
            AND d.is_zero_activity = 0
        GROUP BY p.plant_id, p.plant_name, p.country_code, po.purch_org_name
        ORDER BY total_spend_eur DESC
    """)

    rows = db.execute(sql).mappings().all()
    return {"data": [dict(r) for r in rows]}


@router.get("/vendors-performance")
def get_synthetic_vendor_performance(
    limit: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Quarterly vendor performance rankings weighted by delivery_lines."""
    _ensure_synthetic_ready(db)

    sql = text(f"""
        WITH vpq AS (
            SELECT
                vendor_id,
                plant_id,
                quarter_start,
                AVG(delivery_lines)::numeric AS delivery_lines,
                AVG(on_time_delivery_pct)::numeric AS otif,
                AVG(defect_rate_pct)::numeric AS defect_pct,
                AVG(avg_actual_lead_days)::numeric AS lead_days
            FROM "{SYNTHETIC_SCHEMA}".fact_vendor_performance_quarterly
            GROUP BY vendor_id, plant_id, quarter_start
        )
        SELECT
            v.vendor_id,
            v.vendor_name,
            v.vendor_country AS country_code,
            v.vendor_tier AS tier,
            ROUND((SUM(vpq.otif * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 1)::float AS avg_on_time_delivery_pct,
            ROUND((SUM(vpq.defect_pct * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 2)::float AS avg_defect_rate_pct,
            ROUND((SUM(vpq.lead_days * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 1)::float AS avg_lead_days,
            ROUND(SUM(vpq.delivery_lines))::bigint AS total_delivery_lines
        FROM "{SYNTHETIC_SCHEMA}".dim_vendor v
        JOIN vpq ON v.vendor_id = vpq.vendor_id
        GROUP BY v.vendor_id, v.vendor_name, v.vendor_country, v.vendor_tier
        ORDER BY total_delivery_lines DESC
        LIMIT :limit
    """)

    rows = db.execute(sql, {"limit": limit}).mappings().all()
    return {"data": [dict(r) for r in rows]}


@router.get("/commodities")
def get_synthetic_commodities(db: Session = Depends(get_db)):
    """Synthetic commodity index list and latest published benchmark prices."""
    _ensure_synthetic_ready(db)

    sql = text(f"""
        SELECT
            c.commodity_id,
            c.commodity_name,
            c.index_unit AS unit,
            c.source_label,
            c.source_type,
            ROUND(fc.index_price::numeric, 2)::float AS latest_index_value,
            fc.index_currency,
            to_char(fc.month, 'YYYY-MM-DD') AS latest_month,
            fc.benchmark_region,
            fc.publication_status
        FROM "{SYNTHETIC_SCHEMA}".dim_commodity c
        LEFT JOIN "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
            ON c.commodity_id = fc.commodity_id
            AND fc.month = (
                SELECT MAX(f2.month)
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly f2
                WHERE f2.commodity_id = c.commodity_id
                  AND f2.index_price IS NOT NULL
            )
        ORDER BY c.commodity_name ASC
    """)

    rows = db.execute(sql).mappings().all()
    return {"data": [dict(r) for r in rows]}


@router.get("/data-quality")
def get_synthetic_data_quality(db: Session = Depends(get_db)):
    """
    Data quality issue register breakdown enriched with rule metadata
    plus independent structural missing-month (DQ10) detection from PostgreSQL.
    """
    _ensure_synthetic_ready(db)

    summary_rows = db.execute(
        text(f"""
            SELECT
                issue_code,
                description,
                table_name,
                COUNT(*)::int AS occurrence_count
            FROM "{SYNTHETIC_SCHEMA}".data_quality_issue_register
            GROUP BY issue_code, description, table_name
            ORDER BY occurrence_count DESC
        """)
    ).mappings().all()

    by_code = []
    seen_codes = set()
    for row in summary_rows:
        code = row["issue_code"]
        seen_codes.add(code)
        meta = DQ_RULE_CATALOG.get(code, {})
        by_code.append({
            "issue_code": code,
            "issue_name": meta.get("issue_name", row["description"]),
            "severity": meta.get("severity", "WARNING"),
            "target_table": meta.get("target_table", row["table_name"].replace(".csv", "")),
            "target_column": meta.get("target_column", "multiple"),
            "occurrence_count": int(row["occurrence_count"]),
        })

    # Add structural DQ10 detection (missing months across expected approved contract panel)
    dq10_count = int(
        db.execute(
            text(f"""
                WITH months AS (
                    SELECT generate_series('2020-01-01'::date, '2026-09-01'::date, interval '1 month')::date AS m
                ),
                expected_panel AS (
                    SELECT b.vendor_material_id, m.m AS month
                    FROM "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                    CROSS JOIN months m
                    WHERE m.m >= b.approved_from
                      AND (b.approved_to IS NULL OR m.m <= date_trunc('month', b.approved_to)::date)
                )
                SELECT COUNT(*)
                FROM expected_panel ep
                LEFT JOIN (
                    SELECT DISTINCT vendor_material_id, month
                    FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly
                ) f ON ep.vendor_material_id = f.vendor_material_id AND ep.month = f.month
                WHERE f.vendor_material_id IS NULL
            """)
        ).scalar_one()
    )

    if "DQ10" not in seen_codes:
        dq10_meta = DQ_RULE_CATALOG["DQ10"]
        by_code.append({
            "issue_code": "DQ10",
            "issue_name": dq10_meta["issue_name"],
            "severity": dq10_meta["severity"],
            "target_table": dq10_meta["target_table"],
            "target_column": dq10_meta["target_column"],
            "occurrence_count": dq10_count,
        })

    sample_rows = db.execute(
        text(f"""
            SELECT
                record_id,
                issue_code,
                table_name,
                business_key,
                description,
                recommended_handling
            FROM "{SYNTHETIC_SCHEMA}".data_quality_issue_register
            ORDER BY issue_code, issue_id
            LIMIT 60
        """)
    ).mappings().all()

    sample_issues = []
    for row in sample_rows:
        code = row["issue_code"]
        meta = DQ_RULE_CATALOG.get(code, {})
        sample_issues.append({
            "record_id": row["record_id"],
            "issue_code": code,
            "issue_name": meta.get("issue_name", row["description"]),
            "severity": meta.get("severity", "WARNING"),
            "target_table": meta.get("target_table", row["table_name"].replace(".csv", "")),
            "business_key": row["business_key"],
            "description": f"{row['description']} ({row['business_key']})",
            "suggested_remediation": row["recommended_handling"],
        })

    total_register = int(
        db.execute(
            text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}".data_quality_issue_register')
        ).scalar_one()
    )

    return {
        "total_issues_in_register": total_register,
        "structural_missing_months_dq10": dq10_count,
        "disclaimer": (
            "These 12 issue types (DQ01-DQ12) include deliberately injected row-level "
            "anomalies in the issue register plus structural missing-month panel gaps (DQ10), "
            "all audited directly from PostgreSQL without silent auto-deletion."
        ),
        "by_code": by_code,
        "sample_issues": sample_issues,
    }
