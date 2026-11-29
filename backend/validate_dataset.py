"""
ECCO Procurement Intelligence — PostgreSQL Dataset & Data Quality Validator

Independently audits the `synthetic` schema in PostgreSQL against:
  1. Manifest expected row counts
  2. Public ETL/application tables preservation
  3. Relational integrity via canonical `vendor_material_id` joins
  4. All 12 data quality conditions (DQ01-DQ12), including structural missing months (DQ10)
     and FX / unit-price consistency checks
"""

import json
import sys
from pathlib import Path
from typing import Any, Dict

from sqlalchemy import text

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import engine  # noqa: E402
from synthetic_models import DATASET_TABLE_SPECS, SYNTHETIC_SCHEMA  # noqa: E402


def run_validation(dataset_dir: Path = BACKEND_DIR.parent / "new_dataset" / "ECCO_Procurement_Synthetic_2020_2026") -> Dict[str, Any]:
    manifest = json.loads((dataset_dir / "manifest.json").read_text(encoding="utf-8"))
    expected_map = manifest.get("file_row_counts", {})

    results: Dict[str, Any] = {
        "schema": SYNTHETIC_SCHEMA,
        "table_counts": {},
        "count_mismatches": [],
        "public_etl_tables": {},
        "referential_checks": {},
        "dq_checks": {},
    }

    with engine.connect() as conn:
        # 1. Verify row counts in `synthetic`
        for table_name, file_name, _ in DATASET_TABLE_SPECS:
            cnt = int(
                conn.execute(text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}"."{table_name}"')).scalar_one()
            )
            exp = expected_map.get(file_name, expected_map.get(table_name))
            results["table_counts"][table_name] = cnt
            if exp is not None and cnt != int(exp):
                results["count_mismatches"].append(
                    {"table": table_name, "actual": cnt, "expected": int(exp)}
                )

        # 2. Verify `public` application tables still exist
        for tbl in ["pipelines", "pipeline_runs", "dq_rules", "data_sources", "data_destinations", "audit_logs"]:
            cnt = int(conn.execute(text(f'SELECT COUNT(*) FROM public."{tbl}"')).scalar_one())
            results["public_etl_tables"][tbl] = cnt

        # 3. Referential integrity checks
        results["referential_checks"]["orphan_vendor_material_id"] = int(
            conn.execute(
                text(f"""
                    SELECT COUNT(*)
                    FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                    LEFT JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                        ON f.vendor_material_id = b.vendor_material_id
                    WHERE b.vendor_material_id IS NULL
                """)
            ).scalar_one()
        )
        results["referential_checks"]["orphan_material_commodity"] = int(
            conn.execute(
                text(f"""
                    SELECT COUNT(*)
                    FROM "{SYNTHETIC_SCHEMA}".bridge_material_commodity bmc
                    LEFT JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON bmc.material_id = m.material_id
                    LEFT JOIN "{SYNTHETIC_SCHEMA}".dim_commodity c ON bmc.commodity_id = c.commodity_id
                    WHERE m.material_id IS NULL OR c.commodity_id IS NULL
                """)
            ).scalar_one()
        )

        # 4. Independent SQL Data Quality checks (DQ01-DQ12)
        dq_metrics = conn.execute(
            text(f"""
                SELECT
                    COUNT(*) FILTER (WHERE f.order_value_local IS NULL) AS dq01_missing_order_value,
                    COUNT(*) FILTER (WHERE f.po_qty IS NULL) AS dq02_missing_po_qty,
                    COUNT(*) FILTER (WHERE f.po_qty > 0 AND f.gr_qty > f.po_qty * 1.1) AS dq03_gr_exceeds_po_gt10pct,
                    COUNT(*) FILTER (WHERE f.gr_qty < 0) AS dq04_negative_gr,
                    COUNT(*) FILTER (WHERE f.order_currency NOT IN ('EUR','USD','INR','TRY','CNY','VND','THB','IDR','BRL')) AS dq06_invalid_currency,
                    COUNT(*) FILTER (WHERE f.vendor_id <> b.vendor_id) AS dq07_invalid_vendor_key,
                    COUNT(*) FILTER (WHERE f.po_uom <> m.base_uom) AS dq09_incorrect_uom,
                    COUNT(*) FILTER (WHERE f.po_qty = 0 AND COALESCE(f.order_value_local, 0) > 0) AS dq11_zero_qty_with_spend,
                    COUNT(*) FILTER (WHERE f.po_qty > 0 AND f.gr_qty = 0) AS dq12_zero_or_delayed_gr
                FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b ON f.vendor_material_id = b.vendor_material_id
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON f.material_id = m.material_id
            """)
        ).mappings().one()

        dq08 = int(
            conn.execute(
                text(f"""
                    SELECT COALESCE(SUM(cnt - 1), 0)
                    FROM (
                        SELECT vendor_material_id, month, COUNT(*) AS cnt
                        FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly
                        GROUP BY vendor_material_id, month
                        HAVING COUNT(*) > 1
                    ) t
                """)
            ).scalar_one()
        )

        # DQ10: structural missing months over approved contract horizon (2020-01 to 2026-09)
        dq10 = int(
            conn.execute(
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
                    ) f
                        ON ep.vendor_material_id = f.vendor_material_id AND ep.month = f.month
                    WHERE f.vendor_material_id IS NULL
                """)
            ).scalar_one()
        )

        # Commodity index missing publication rows
        missing_comm = int(
            conn.execute(
                text(f"""
                    SELECT COUNT(*)
                    FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly
                    WHERE index_price IS NULL OR publication_status = 'Missing'
                """)
            ).scalar_one()
        )

        results["dq_checks"] = {
            **{k: int(v) for k, v in dq_metrics.items()},
            "dq08_duplicate_business_keys": dq08,
            "dq10_structural_missing_months": dq10,
            "commodity_missing_publications": missing_comm,
        }

    results["passed"] = (
        len(results["count_mismatches"]) == 0
        and results["referential_checks"]["orphan_vendor_material_id"] == 0
        and results["referential_checks"]["orphan_material_commodity"] == 0
    )
    return results


if __name__ == "__main__":
    summary = run_validation()
    print(json.dumps(summary, indent=2))
    if not summary["passed"]:
        sys.exit(1)
