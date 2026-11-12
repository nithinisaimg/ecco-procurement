
import sqlite3
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Query


router = APIRouter(
    prefix="/api/v1/synthetic",
    tags=["Synthetic Dataset Analytics"],
)

DB_PATH = Path(__file__).resolve().parent / "synthetic_ecco.db"


def get_sqlite_conn():
    """Create a connection to the separate synthetic SQLite database."""
    if not DB_PATH.is_file():
        raise HTTPException(
            status_code=503,
            detail=(
                "Synthetic dataset SQLite database not found. "
                "Please ensure the dataset is available."
            ),
        )

    try:
        conn = sqlite3.connect(DB_PATH, timeout=30)
        conn.row_factory = sqlite3.Row
        return conn
    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to connect to synthetic database: {exc}",
        )


def rows_to_dict(rows):
    """Convert SQLite rows into JSON-serializable dictionaries."""
    return [dict(row) for row in rows]


@router.get("/meta")
def get_synthetic_meta():
    """Dataset provenance and row counts for demonstration dataset."""
    conn = get_sqlite_conn()

    try:
        tables = [
            "dim_plant",
            "dim_purchasing_org",
            "dim_commodity",
            "dim_vendor",
            "dim_material",
            "bridge_vendor_material",
            "bridge_material_commodity",
            "fact_commodity_monthly",
            "fact_fx_monthly",
            "fact_procurement_monthly",
            "fact_vendor_performance_quarterly",
            "data_quality_issue_register",
            "data_dictionary",
        ]

        row_counts = {}

        for table in tables:
            result = conn.execute(
                f'SELECT COUNT(*) FROM "{table}"'
            )
            row_counts[table] = result.fetchone()[0]

        return {
            "synthetic": True,
            "provenance": (
                "ECCO_Procurement_Synthetic_2020_2026 "
                "Demonstration Package"
            ),
            "disclaimer": (
                "This is fully synthetic demonstration data for "
                "testing ETL, joins, and analytics. It does not "
                "represent actual ECCO transaction or supplier data."
            ),
            "period_start": "2020-01-01",
            "period_end": "2026-09-01",
            "total_months": 81,
            "sku_count": 1200,
            "vendor_count": 95,
            "plant_count": 6,
            "commodity_count": 13,
            "row_counts": row_counts,
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to read synthetic metadata: {exc}",
        )
    finally:
        conn.close()


@router.get("/procurement-monthly")
def get_synthetic_procurement_monthly(
    year: Optional[int] = Query(
        None,
        description="Filter by year (2020-2026)",
    ),
    plant_id: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
):
    """Aggregated monthly procurement spend, PO and GR quantities."""
    conn = get_sqlite_conn()

    try:
        where_clauses = ["is_zero_activity = 0"]
        params = []

        if year is not None:
            where_clauses.append("substr(month, 1, 4) = ?")
            params.append(str(year))

        if plant_id:
            where_clauses.append("plant_id = ?")
            params.append(plant_id)

        where_sql = " AND ".join(where_clauses)

        sql = f"""
            SELECT
                month,
                ROUND(
                    SUM(COALESCE(order_value_eur, 0)), 2
                ) AS total_spend_eur,
                ROUND(
                    SUM(COALESCE(po_qty, 0)), 0
                ) AS total_po_qty,
                ROUND(
                    SUM(COALESCE(gr_qty, 0)), 0
                ) AS total_gr_qty,
                COUNT(DISTINCT material_id) AS active_materials,
                COUNT(DISTINCT vendor_id) AS active_vendors,
                COUNT(*) AS line_count
            FROM fact_procurement_monthly
            WHERE {where_sql}
            GROUP BY month
            ORDER BY month ASC
            LIMIT ?
        """

        params.append(limit)

        rows = conn.execute(sql, params).fetchall()

        return {
            "dataset": "synthetic_demonstration",
            "rows_returned": len(rows),
            "data": rows_to_dict(rows),
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve synthetic procurement data: {exc}",
        )
    finally:
        conn.close()


@router.get("/plants")
def get_synthetic_plants():
    """Synthetic plant dimension with aggregated procurement footprint."""
    conn = get_sqlite_conn()

    try:
        sql = """
            SELECT
                p.plant_id,
                p.plant_name,
                p.country_code,
                NULL AS region,
                ROUND(
                    COALESCE(SUM(f.order_value_eur), 0), 2
                ) AS total_spend_eur,
                ROUND(
                    COALESCE(SUM(f.po_qty), 0), 0
                ) AS total_po_qty,
                COUNT(DISTINCT f.vendor_id) AS vendor_count,
                COUNT(DISTINCT f.material_id) AS material_count
            FROM dim_plant p
            LEFT JOIN fact_procurement_monthly f
                ON p.plant_id = f.plant_id
                AND f.is_zero_activity = 0
            GROUP BY
                p.plant_id,
                p.plant_name,
                p.country_code
            ORDER BY total_spend_eur DESC
        """

        rows = conn.execute(sql).fetchall()

        return {
            "data": rows_to_dict(rows)
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve synthetic plant data: {exc}",
        )
    finally:
        conn.close()


@router.get("/vendors-performance")
def get_synthetic_vendor_performance(
    limit: int = Query(25, ge=1, le=100),
):
    """Quarterly vendor performance rankings from synthetic data."""
    conn = get_sqlite_conn()

    try:
        sql = """
            SELECT
                v.vendor_id,
                v.vendor_name,
                v.vendor_country AS country_code,
                v.vendor_tier AS tier,
                ROUND(
                    AVG(vp.on_time_delivery_pct), 1
                ) AS avg_on_time_delivery_pct,
                ROUND(
                    AVG(vp.defect_rate_pct), 2
                ) AS avg_defect_rate_pct,
                ROUND(
                    AVG(vp.avg_actual_lead_days), 1
                ) AS avg_lead_days,
                SUM(vp.delivery_lines) AS total_delivery_lines
            FROM dim_vendor v
            JOIN fact_vendor_performance_quarterly vp
                ON v.vendor_id = vp.vendor_id
            GROUP BY
                v.vendor_id,
                v.vendor_name,
                v.vendor_country,
                v.vendor_tier
            ORDER BY total_delivery_lines DESC
            LIMIT ?
        """

        rows = conn.execute(sql, [limit]).fetchall()

        return {
            "data": rows_to_dict(rows)
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve vendor performance: {exc}",
        )
    finally:
        conn.close()


@router.get("/commodities")
def get_synthetic_commodities():
    """Synthetic commodity index list and latest available prices."""
    conn = get_sqlite_conn()

    try:
        sql = """
            SELECT
                c.commodity_id,
                c.commodity_name,
                c.index_unit AS unit,
                c.source_label,
                c.source_type,
                ROUND(fc.index_price, 2) AS latest_index_value,
                fc.index_currency,
                fc.month AS latest_month,
                fc.benchmark_region,
                fc.publication_status
            FROM dim_commodity c
            LEFT JOIN fact_commodity_monthly fc
                ON c.commodity_id = fc.commodity_id
                AND fc.month = (
                    SELECT MAX(f2.month)
                    FROM fact_commodity_monthly f2
                    WHERE f2.commodity_id = c.commodity_id
                )
            ORDER BY c.commodity_name
        """

        rows = conn.execute(sql).fetchall()

        return {
            "data": rows_to_dict(rows)
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve synthetic commodities: {exc}",
        )
    finally:
        conn.close()


@router.get("/data-quality")
def get_synthetic_data_quality():
    """
    Data quality issue register breakdown.

    The actual source schema does not contain severity,
    target_column, or suggested_remediation columns.
    """
    conn = get_sqlite_conn()

    try:
        summary_sql = """
            SELECT
                issue_code,
                description AS issue_name,
                NULL AS severity,
                table_name AS target_table,
                NULL AS target_column,
                COUNT(*) AS occurrence_count
            FROM data_quality_issue_register
            GROUP BY
                issue_code,
                description,
                table_name
            ORDER BY occurrence_count DESC
        """

        summary_rows = conn.execute(
            summary_sql
        ).fetchall()

        sample_sql = """
            SELECT
                record_id,
                issue_code,
                description AS issue_name,
                NULL AS severity,
                table_name AS target_table,
                description,
                recommended_handling AS suggested_remediation
            FROM data_quality_issue_register
            ORDER BY issue_code, issue_id
            LIMIT 50
        """

        sample_rows = conn.execute(
            sample_sql
        ).fetchall()

        total_issues = conn.execute(
            """
            SELECT COUNT(*)
            FROM data_quality_issue_register
            """
        ).fetchone()[0]

        return {
            "total_issues_in_register": total_issues,
            "disclaimer": (
                "These issue types are deliberately injected test "
                "conditions in the synthetic package, not a full "
                "production data-quality scanner report."
            ),
            "by_code": rows_to_dict(summary_rows),
            "sample_issues": rows_to_dict(sample_rows),
        }

    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve synthetic data quality: {exc}",
        )
    finally:
        conn.close()
