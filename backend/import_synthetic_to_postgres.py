"""
ECCO Procurement Intelligence — Staging-Validated PostgreSQL Dataset Importer

Imports the ECCO_Procurement_Synthetic_2020_2026 package into the isolated
`synthetic` PostgreSQL schema using:
  1. CSV presence, header, and data-type validation
  2. High-throughput PostgreSQL COPY loading into `synthetic_staging`
  3. Staging row-count verification against `manifest.json` and relational checks
  4. Atomic transactional replacement of `synthetic` tables (never modifying `public`)
  5. Optional regeneration of PostgreSQL-backed procurement & forecast reports
"""

import argparse
import csv
import json
import logging
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import engine  # noqa: E402
from synthetic_models import (  # noqa: E402
    DATASET_DISCLAIMER,
    DATASET_PROVENANCE,
    DATASET_TABLE_SPECS,
    STAGING_SCHEMA,
    SYNTHETIC_SCHEMA,
    build_synthetic_metadata,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ecco.importer")

DEFAULT_DATASET_DIR = (
    BACKEND_DIR.parent / "new_dataset" / "ECCO_Procurement_Synthetic_2020_2026"
)


def resolve_dataset_dir(cli_path: Optional[str] = None) -> Path:
    if cli_path:
        return Path(cli_path).expanduser().resolve()
    env_path = os.getenv("ECCO_DATASET_DIR")
    if env_path:
        return Path(env_path).expanduser().resolve()
    return DEFAULT_DATASET_DIR.resolve()


def _manifest_expected_count(manifest: Dict[str, Any], file_name: str, table_name: str) -> Optional[int]:
    counts = manifest.get("file_row_counts", {})
    if file_name in counts:
        return int(counts[file_name])
    if table_name in counts:
        return int(counts[table_name])
    return None


def validate_csv_files(dataset_dir: Path) -> Tuple[Dict[str, Any], Dict[str, int]]:
    """
    Validate manifest.json, presence of all CSV files, exact column headers,
    and basic row integrity prior to database staging.
    """
    if not dataset_dir.is_dir():
        raise FileNotFoundError(f"Dataset directory does not exist: {dataset_dir}")

    manifest_path = dataset_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing manifest.json in {dataset_dir}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    csv_row_counts: Dict[str, int] = {}

    logger.info("Validating CSV structure and headers in %s", dataset_dir)
    for table_name, file_name, expected_cols in DATASET_TABLE_SPECS:
        file_path = dataset_dir / file_name
        if not file_path.is_file():
            raise FileNotFoundError(f"Required dataset CSV missing: {file_path}")

        with file_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            try:
                header = next(reader)
            except StopIteration as exc:
                raise ValueError(f"CSV file is empty: {file_name}") from exc

            if header != expected_cols:
                raise ValueError(
                    f"Schema mismatch in {file_name}: expected {expected_cols}, found {header}"
                )

            row_count = 0
            expected_len = len(expected_cols)
            for row_idx, row in enumerate(reader, start=2):
                if len(row) != expected_len:
                    raise ValueError(
                        f"Malformed row {row_idx} in {file_name}: expected {expected_len} columns, got {len(row)}"
                    )
                row_count += 1

        expected_count = _manifest_expected_count(manifest, file_name, table_name)
        if expected_count is not None and row_count != expected_count:
            raise ValueError(
                f"Row count mismatch in {file_name}: CSV has {row_count:,}, manifest expects {expected_count:,}"
            )
        csv_row_counts[table_name] = row_count
        logger.info("  [VALID] %-36s (%s rows)", file_name, f"{row_count:,}")

    return manifest, csv_row_counts


def _copy_csv_into_staging(raw_conn: Any, schema: str, table_name: str, cols: List[str], file_path: Path) -> None:
    """Stream CSV file into PostgreSQL via psycopg3 COPY FROM STDIN."""
    col_list = ", ".join(f'"{c}"' for c in cols)
    copy_sql = (
        f'COPY "{schema}"."{table_name}" ({col_list}) '
        f"FROM STDIN WITH (FORMAT CSV, HEADER true, NULL '')"
    )
    with raw_conn.cursor() as cur:
        with cur.copy(copy_sql) as copy:
            with file_path.open("r", encoding="utf-8-sig", newline="") as f:
                while True:
                    chunk = f.read(1024 * 1024)
                    if not chunk:
                        break
                    copy.write(chunk)


def validate_staging_integrity(conn: Any, manifest: Dict[str, Any], csv_row_counts: Dict[str, int]) -> Dict[str, Any]:
    """
    Run SQL validation checks on `synthetic_staging` prior to atomic swap.
    Intentionally injected DQ anomalies (DQ01-DQ12) are audited and logged,
    never silently deleted.
    """
    logger.info("Validating staging row counts & relational integrity in `%s`...", STAGING_SCHEMA)

    for table_name, file_name, _ in DATASET_TABLE_SPECS:
        actual = conn.execute(
            text(f'SELECT COUNT(*) FROM "{STAGING_SCHEMA}"."{table_name}"')
        ).scalar_one()
        expected = csv_row_counts[table_name]
        if actual != expected:
            raise RuntimeError(
                f"Staging row count mismatch for {table_name}: loaded {actual:,}, expected {expected:,}"
            )

    # Canonical join check: every procurement row must link to bridge_vendor_material
    orphan_vm = conn.execute(
        text(f"""
            SELECT COUNT(*)
            FROM "{STAGING_SCHEMA}".fact_procurement_monthly f
            LEFT JOIN "{STAGING_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
            WHERE b.vendor_material_id IS NULL
        """)
    ).scalar_one()
    if orphan_vm > 0:
        raise RuntimeError(
            f"Referential integrity failure: {orphan_vm} procurement rows lack a valid vendor_material_id."
        )

    # Check material/plant FK completeness
    orphan_mat = conn.execute(
        text(f"""
            SELECT COUNT(*)
            FROM "{STAGING_SCHEMA}".fact_procurement_monthly f
            LEFT JOIN "{STAGING_SCHEMA}".dim_material m ON f.material_id = m.material_id
            WHERE m.material_id IS NULL
        """)
    ).scalar_one()
    if orphan_mat > 0:
        raise RuntimeError(f"Referential integrity failure: {orphan_mat} orphan material_id rows.")

    # Audit intentionally injected DQ conditions (preserved intentionally)
    dq_audit = conn.execute(
        text(f"""
            SELECT
                COUNT(*) FILTER (WHERE f.vendor_id <> b.vendor_id) AS dq07_vendor_mismatch,
                COUNT(*) FILTER (WHERE f.order_currency NOT IN ('EUR','USD','INR','TRY','CNY','VND','THB','IDR','BRL')) AS dq06_invalid_currency,
                COUNT(*) FILTER (WHERE f.order_value_local IS NULL) AS dq01_missing_value,
                COUNT(*) FILTER (WHERE f.po_qty IS NULL) AS dq02_missing_po_qty,
                COUNT(*) FILTER (WHERE f.gr_qty < 0) AS dq04_negative_gr,
                COUNT(*) FILTER (WHERE f.po_qty = 0 AND COALESCE(f.order_value_local, 0) > 0) AS dq11_zero_qty_spend
            FROM "{STAGING_SCHEMA}".fact_procurement_monthly f
            JOIN "{STAGING_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
        """)
    ).mappings().one()

    dup_keys = conn.execute(
        text(f"""
            SELECT COALESCE(SUM(cnt - 1), 0)
            FROM (
                SELECT vendor_material_id, month, COUNT(*) AS cnt
                FROM "{STAGING_SCHEMA}".fact_procurement_monthly
                GROUP BY vendor_material_id, month
                HAVING COUNT(*) > 1
            ) d
        """)
    ).scalar_one()

    audit_summary = {
        **{k: int(v) for k, v in dq_audit.items()},
        "dq08_duplicate_business_keys": int(dup_keys),
    }
    logger.info("  [OK] Staging integrity passed. Preserved DQ audit summary: %s", audit_summary)
    return audit_summary


def import_synthetic_dataset(
    dataset_dir: Optional[Path] = None,
    validate_only: bool = False,
    generate_reports: bool = True,
) -> Dict[str, Any]:
    """
    Execute the full staging-validated import pipeline into PostgreSQL `synthetic` schema.
    """
    t0 = time.perf_counter()
    resolved_dir = dataset_dir or resolve_dataset_dir()
    manifest, csv_row_counts = validate_csv_files(resolved_dir)

    staging_meta = build_synthetic_metadata(STAGING_SCHEMA, enforce_constraints=False)
    target_meta = build_synthetic_metadata(SYNTHETIC_SCHEMA, enforce_constraints=True)

    # Step 1: Prepare staging schema & bulk load via COPY
    logger.info("Preparing staging schema `%s`...", STAGING_SCHEMA)
    with engine.begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{STAGING_SCHEMA}" CASCADE;'))
        conn.execute(text(f'CREATE SCHEMA "{STAGING_SCHEMA}";'))
    staging_meta.create_all(bind=engine)

    raw_conn = engine.raw_connection()
    try:
        for table_name, file_name, cols in DATASET_TABLE_SPECS:
            file_path = resolved_dir / file_name
            t_tbl = time.perf_counter()
            _copy_csv_into_staging(raw_conn, STAGING_SCHEMA, table_name, cols, file_path)
            raw_conn.commit()
            logger.info(
                "  [COPY] %-36s -> %s.%s (%s rows, %.2fs)",
                file_name,
                STAGING_SCHEMA,
                table_name,
                f"{csv_row_counts[table_name]:,}",
                time.perf_counter() - t_tbl,
            )
    except Exception:
        raw_conn.rollback()
        raise
    finally:
        raw_conn.close()

    # Step 2: Validate staging integrity
    with engine.connect() as conn:
        dq_audit = validate_staging_integrity(conn, manifest, csv_row_counts)

    if validate_only:
        logger.info("Validation-only mode complete; dropping staging schema.")
        with engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{STAGING_SCHEMA}" CASCADE;'))
        return {
            "status": "validated_only",
            "dataset_dir": str(resolved_dir),
            "row_counts": csv_row_counts,
            "dq_audit": dq_audit,
            "elapsed_seconds": round(time.perf_counter() - t0, 2),
        }

    # Step 3: Atomic transactional replacement into `synthetic` schema
    # Note: public.* tables are untouched.
    logger.info("Atomically replacing `%s` schema from validated staging...", SYNTHETIC_SCHEMA)
    with engine.begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{SYNTHETIC_SCHEMA}" CASCADE;'))
        conn.execute(text(f'CREATE SCHEMA "{SYNTHETIC_SCHEMA}";'))
        target_meta.create_all(bind=conn)

        for table_name, _, cols in DATASET_TABLE_SPECS:
            col_list = ", ".join(f'"{c}"' for c in cols)
            conn.execute(
                text(
                    f'INSERT INTO "{SYNTHETIC_SCHEMA}"."{table_name}" ({col_list}) '
                    f'SELECT {col_list} FROM "{STAGING_SCHEMA}"."{table_name}";'
                )
            )

        conn.execute(
            text(f"""
                INSERT INTO "{SYNTHETIC_SCHEMA}".dataset_manifest (
                    id, dataset_name, period_start, period_end,
                    sku_count, vendor_count, relationship_count, commodity_count,
                    synthetic, seed, provenance, disclaimer,
                    file_row_counts, issue_counts, imported_at
                ) VALUES (
                    1, :dataset_name, :period_start, :period_end,
                    :sku_count, :vendor_count, :relationship_count, :commodity_count,
                    :synthetic, :seed, :provenance, :disclaimer,
                    CAST(:file_row_counts AS json), CAST(:issue_counts AS json), :imported_at
                )
            """),
            {
                "dataset_name": resolved_dir.name,
                "period_start": manifest["period_start"],
                "period_end": manifest["period_end"],
                "sku_count": int(manifest["sku_count"]),
                "vendor_count": int(manifest["vendor_count"]),
                "relationship_count": int(manifest["vendor_sku_plant_relationships"]),
                "commodity_count": int(manifest["commodity_count"]),
                "synthetic": bool(manifest.get("synthetic", True)),
                "seed": int(manifest["seed"]) if manifest.get("seed") is not None else None,
                "provenance": DATASET_PROVENANCE,
                "disclaimer": DATASET_DISCLAIMER,
                "file_row_counts": json.dumps(csv_row_counts),
                "issue_counts": json.dumps(manifest.get("issue_counts", {})),
                "imported_at": datetime.now(timezone.utc),
            },
        )

        # Clean up staging inside the same commit
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{STAGING_SCHEMA}" CASCADE;'))

    # Step 4: Verify committed row counts in `synthetic`
    verified_counts: Dict[str, int] = {}
    with engine.connect() as conn:
        for table_name, _, _ in DATASET_TABLE_SPECS:
            cnt = conn.execute(
                text(f'SELECT COUNT(*) FROM "{SYNTHETIC_SCHEMA}"."{table_name}"')
            ).scalar_one()
            verified_counts[table_name] = int(cnt)
            if cnt != csv_row_counts[table_name]:
                raise RuntimeError(
                    f"Post-commit count mismatch on {SYNTHETIC_SCHEMA}.{table_name}: {cnt} != {csv_row_counts[table_name]}"
                )

    logger.info(
        "PostgreSQL schema `%s` populated and verified (%s total rows across %d tables) in %.2fs.",
        SYNTHETIC_SCHEMA,
        f"{sum(verified_counts.values()):,}",
        len(verified_counts),
        time.perf_counter() - t0,
    )

    report_summary = None
    if generate_reports:
        try:
            from report_generator import generate_all_reports  # noqa: E402
            report_summary = generate_all_reports()
        except ImportError:
            logger.warning("report_generator module not found yet; skipping report generation.")

    return {
        "status": "imported",
        "schema": SYNTHETIC_SCHEMA,
        "dataset_dir": str(resolved_dir),
        "row_counts": verified_counts,
        "dq_audit": dq_audit,
        "reports": report_summary,
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }


def main():
    parser = argparse.ArgumentParser(
        description="Import ECCO Procurement Synthetic 2020-2026 dataset into PostgreSQL."
    )
    parser.add_argument(
        "--dataset-dir",
        type=str,
        default=None,
        help="Path to the extracted dataset directory (defaults to new_dataset/ECCO_Procurement_Synthetic_2020_2026).",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Validate CSVs and staging integrity without modifying the `synthetic` schema.",
    )
    parser.add_argument(
        "--skip-reports",
        action="store_true",
        help="Skip analytical CSV/forecast report generation after import.",
    )
    args = parser.parse_args()

    result = import_synthetic_dataset(
        dataset_dir=resolve_dataset_dir(args.dataset_dir),
        validate_only=args.validate_only,
        generate_reports=not args.skip_reports,
    )
    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
