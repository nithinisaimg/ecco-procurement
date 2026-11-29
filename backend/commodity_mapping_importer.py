"""
ECCO Procurement Intelligence — Commodity Mapping CSV Importer & Normalizer

Reads `commodity_mapping/ECCO Raw Material Commodity Mapping (Top Spend 2020 Rank).csv`,
handles Windows-1252 encoding, trailing blank rows, missing Material 7 identifiers,
hyphenated/formatted numbers, and summary callout rows cleanly.

Stores:
1. Verbatim source rows in `commodity_intel.raw_mapping_rows`
2. Cleaned, typed, normalized records in `commodity_intel.normalized_mappings`
3. Full audit & validation diagnostics in `commodity_intel.import_batches`
4. Source metadata & counts in `commodity_intel.source_registry`
"""

from __future__ import annotations

import csv
import hashlib
import os
import re
from collections import Counter
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from commodity_intel_models import (
    COMMODITY_INTEL_SCHEMA,
    DEFAULT_SOURCE_CATALOG,
    commodity_intel_metadata,
    import_batches,
    normalized_mappings,
    raw_mapping_rows,
    source_registry,
)
from database import engine

DEFAULT_CSV_RELATIVE_PATH = (
    Path("commodity_mapping")
    / "ECCO Raw Material Commodity Mapping (Top Spend 2020 Rank).csv"
)

_CODE_NAME_RE = re.compile(r"^\s*([A-Za-z0-9_-]+)\s{2,}(.+?)\s*$")
_CODE_NAME_FALLBACK_RE = re.compile(r"^\s*(\d{4,10})\s+(.+?)\s*$")


def resolve_mapping_csv_path(csv_path: Optional[str] = None) -> Path:
    if csv_path:
        p = Path(csv_path).expanduser().resolve()
        if p.exists():
            return p
        raise FileNotFoundError(f"Commodity mapping CSV not found: {p}")

    project_root = Path(__file__).resolve().parent.parent
    candidates = [
        project_root / DEFAULT_CSV_RELATIVE_PATH,
        Path.cwd() / DEFAULT_CSV_RELATIVE_PATH,
        Path.cwd().parent / DEFAULT_CSV_RELATIVE_PATH,
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate.resolve()
    raise FileNotFoundError(
        f"Could not locate `{DEFAULT_CSV_RELATIVE_PATH}` in {candidates}"
    )


def ensure_commodity_intel_schema() -> None:
    """Create the isolated `commodity_intel` schema, tables, and search indexes."""
    with engine.begin() as conn:
        conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {COMMODITY_INTEL_SCHEMA}"))
    commodity_intel_metadata.create_all(bind=engine)
    with engine.begin() as conn:
        conn.execute(
            text(
                f"""
                CREATE INDEX IF NOT EXISTS ix_kb_documents_fts
                ON {COMMODITY_INTEL_SCHEMA}.kb_documents
                USING GIN (
                    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
                )
                """
            )
        )
        conn.execute(
            text(
                f"""
                CREATE INDEX IF NOT EXISTS ix_normalized_mappings_fts
                ON {COMMODITY_INTEL_SCHEMA}.normalized_mappings
                USING GIN (
                    to_tsvector(
                        'english',
                        coalesce(material_id, '') || ' ' ||
                        coalesce(material_description, '') || ' ' ||
                        coalesce(supplier_name, '') || ' ' ||
                        coalesce(material_group_name, '') || ' ' ||
                        coalesce(normalized_commodity_name, '')
                    )
                )
                """
            )
        )


def seed_source_registry() -> None:
    """Upsert baseline source registry definitions without clobbering live status metrics."""
    with engine.begin() as conn:
        for src in DEFAULT_SOURCE_CATALOG:
            stmt = pg_insert(source_registry).values(**src)
            stmt = stmt.on_conflict_do_update(
                index_elements=["source_key"],
                set_={
                    "source_name": stmt.excluded.source_name,
                    "adapter_type": stmt.excluded.adapter_type,
                    "base_url": stmt.excluded.base_url,
                    "access_mode": stmt.excluded.access_mode,
                    "is_automated": stmt.excluded.is_automated,
                    "supported_frequencies": stmt.excluded.supported_frequencies,
                    "default_frequency": stmt.excluded.default_frequency,
                    "requires_env_key": stmt.excluded.requires_env_key,
                    "notes": stmt.excluded.notes,
                },
            )
            conn.execute(stmt)


def _compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _read_csv_with_encoding(path: Path) -> Tuple[List[str], List[List[str]], str]:
    raw_bytes = path.read_bytes()
    used_encoding = "cp1252"
    text_content: Optional[str] = None
    for enc in ("utf-8-sig", "cp1252", "latin1"):
        try:
            text_content = raw_bytes.decode(enc)
            used_encoding = enc
            break
        except UnicodeDecodeError:
            continue
    if text_content is None:
        text_content = raw_bytes.decode("cp1252", errors="replace")
        used_encoding = "cp1252-replace"

    rows = list(csv.reader(text_content.splitlines()))
    if not rows:
        raise ValueError(f"CSV file is empty: {path}")
    headers = [
        (h.strip() if h.strip() else f"Unnamed: {idx}")
        for idx, h in enumerate(rows[0])
    ]
    return headers, rows[1:], used_encoding


def _clean_str(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    s = val.strip()
    return s if s else None


def _parse_number(val: Optional[str]) -> Optional[Decimal]:
    s = _clean_str(val)
    if not s or s in {"-", "--", "N/A", "n/a", "NA"}:
        return None
    cleaned = s.replace(",", "").replace("%", "").replace("€", "").replace("$", "").strip()
    if not cleaned or cleaned == "-":
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _parse_int(val: Optional[str]) -> Optional[int]:
    dec = _parse_number(val)
    if dec is None:
        return None
    try:
        return int(dec)
    except Exception:
        return None


def _split_code_name(raw_val: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    s = _clean_str(raw_val)
    if not s:
        return None, None
    m = _CODE_NAME_RE.match(s)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    m2 = _CODE_NAME_FALLBACK_RE.match(s)
    if m2:
        return m2.group(1).strip(), m2.group(2).strip()
    return None, s


def _normalize_source_and_commodity(
    website_raw: Optional[str],
    commodity_to_use: Optional[str],
    index_ref: Optional[str],
    comments: Optional[str],
) -> Tuple[str, Optional[str], Optional[str], Optional[str], bool, List[str]]:
    """
    Determine authoritative source_key, website URL, normalized commodity name,
    canonical series key, discontinued flag, and data-quality flags.
    """
    flags: List[str] = []
    web = (website_raw or "").strip()
    comm = (commodity_to_use or "").strip()
    idx_ref = (index_ref or "").strip()
    comm_lower = comm.lower()
    web_lower = web.lower()
    idx_lower = idx_ref.lower()
    comments_lower = (comments or "").lower()

    is_discontinued = "stop buying" in comments_lower or web == "-"

    source_key = "unmapped"
    website_url: Optional[str] = None
    norm_name: Optional[str] = comm or None
    series_key: Optional[str] = None

    if "worldbank.org" in web_lower:
        source_key = "world_bank"
        website_url = "https://www.worldbank.org/en/research/commodity-markets"
        if comm_lower == "energy":
            norm_name = "Energy Index (World Bank Pink Sheet)"
            series_key = "wb_energy_index"
        elif "cotton" in comm_lower:
            norm_name = "Cotton A Index (World Bank Pink Sheet)"
            series_key = "wb_cotton_a_index"
        else:
            norm_name = f"{comm} (World Bank Pink Sheet)" if comm else "World Bank Commodity"
            series_key = f"wb_{re.sub(r'[^a-z0-9]+', '_', comm_lower).strip('_')}"
    elif "fred" in web_lower or "wpu09120325" in web_lower:
        source_key = "fred"
        website_url = "https://fred.stlouisfed.org/series/WPU09120325"
        norm_name = "Corrugated Recyclable Paper PPI (FRED WPU09120325)"
        series_key = "fred_wpu09120325"
    elif "anrpc" in web_lower:
        source_key = "anrpc"
        website_url = "https://www.anrpc.org/anrpc-daily-price"
        if "rss3" in comm_lower:
            norm_name = "Natural Rubber Bangkok RSS3 (ANRPC)"
            series_key = "anrpc_rss3"
        elif "smr20" in comm_lower:
            norm_name = "Natural Rubber SMR20 (ANRPC)"
            series_key = "anrpc_smr20"
        else:
            norm_name = f"Natural Rubber ({comm}) (ANRPC)" if comm else "Natural Rubber (ANRPC)"
            series_key = "anrpc_rss3"
    elif "sunsirs.com" in web_lower:
        source_key = "sunsirs"
        website_url = "http://www.sunsirs.com/uk/sdetail-month--.html"
        slug = re.sub(r"[^a-z0-9]+", "_", comm_lower).strip("_") or "commodity"
        norm_name = f"{comm} (SunSirs)" if comm else "SunSirs Commodity"
        series_key = f"sunsirs_{slug}"
    elif web == "-":
        source_key = "discontinued"
        is_discontinued = True
        norm_name = "Discontinued Material"
        flags.append("discontinued_material")
    else:
        # No explicit Website URL — inspect Index reference & comments cleanly
        if is_discontinued:
            source_key = "discontinued"
            flags.append("discontinued_material")
        elif "sunsirs" in idx_lower:
            source_key = "sunsirs"
            website_url = "http://www.sunsirs.com/uk/sdetail-month--.html"
            flags.append("inferred_source_from_index_column")
            if "polyester" in idx_lower:
                norm_name = "Polyester FDY (SunSirs)"
                series_key = "sunsirs_polyester_fdy"
            elif "polyamide" in idx_lower or "fdy" in idx_lower:
                norm_name = "Polyamide / Synthetic FDY (SunSirs)"
                series_key = "sunsirs_polyamide_fdy"
            else:
                norm_name = "SunSirs Reference (Unverified SKU)"
                series_key = "sunsirs_unverified"
        elif "rubber" in idx_lower and ("sgp" in idx_lower or "mys" in idx_lower):
            source_key = "anrpc"
            website_url = "https://www.anrpc.org/anrpc-daily-price"
            flags.append("inferred_source_from_index_column")
            norm_name = "Natural Rubber SGP/MYS Proxy (ANRPC)"
            series_key = "anrpc_smr20"
        elif "world bank" in idx_lower:
            source_key = "world_bank"
            website_url = "https://www.worldbank.org/en/research/commodity-markets"
            flags.append("inferred_source_from_index_column")
            norm_name = "World Bank Benchmark (Tentative)"
            series_key = "wb_tentative"
        elif "icis" in idx_lower or "ihs" in idx_lower:
            source_key = "icis_ihs"
            flags.append("requires_subscription_index")
            norm_name = idx_ref
            series_key = "icis_ihs_benchmark"
        else:
            source_key = "unmapped"
            flags.append("missing_website")

    if is_discontinued and "discontinued_material" not in flags:
        flags.append("discontinued_material")

    return source_key, website_url, norm_name, series_key, is_discontinued, flags


def import_commodity_mapping_csv(
    csv_path: Optional[str] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """
    Load the ECCO Raw Material Commodity Mapping CSV into PostgreSQL `commodity_intel`.
    Preserves raw CSV rows in `raw_mapping_rows` and loads cleaned records into
    `normalized_mappings`, logging full validation metrics in `import_batches`.
    """
    ensure_commodity_intel_schema()
    seed_source_registry()

    resolved_path = resolve_mapping_csv_path(csv_path)
    file_sha = _compute_sha256(resolved_path)

    with engine.connect() as conn:
        existing_batch = conn.execute(
            select(import_batches)
            .where(import_batches.c.file_sha256 == file_sha)
            .order_by(import_batches.c.batch_id.desc())
            .limit(1)
        ).mappings().first()
        norm_count = conn.execute(
            select(func.count()).select_from(normalized_mappings)
        ).scalar_one()

    if existing_batch and norm_count > 0 and not force:
        return {
            "status": "already_imported",
            "batch_id": existing_batch["batch_id"],
            "file_sha256": file_sha,
            "normalized_rows_loaded": norm_count,
            "validation_report": existing_batch["validation_report"],
        }

    headers, data_rows, encoding_used = _read_csv_with_encoding(resolved_path)
    total_csv_rows = len(data_rows)

    non_empty_indexed: List[Tuple[int, List[str]]] = []
    blank_rows_skipped = 0
    for idx, row in enumerate(data_rows, start=1):
        padded = row + [""] * max(0, len(headers) - len(row))
        if all(not (cell or "").strip() for cell in padded):
            blank_rows_skipped += 1
            continue
        non_empty_indexed.append((idx, padded[: len(headers)]))

    def _row_dict(padded: List[str]) -> Dict[str, str]:
        return {headers[i]: padded[i] for i in range(len(headers))}

    # Identify Grand Total / summary row & compute total spend baseline
    reported_grand_total: Optional[Decimal] = None
    computed_all_spend = Decimal("0")
    material_rows: List[Tuple[int, List[str], bool]] = []
    for csv_row_num, padded in non_empty_indexed:
        d = _row_dict(padded)
        mat7 = (_clean_str(d.get("Material 7")) or "")
        is_summary = mat7.lower() in {"grand total", "total"}
        if is_summary:
            reported_grand_total = _parse_number(d.get("Sum of Order val."))
        else:
            amt = _parse_number(d.get("Sum of Order val."))
            if amt is not None:
                computed_all_spend += amt
        material_rows.append((csv_row_num, padded, is_summary))

    grand_total_basis = (
        reported_grand_total
        if reported_grand_total and reported_grand_total > 0
        else computed_all_spend
    )

    # Validation counters
    seen_material_ids: Counter[str] = Counter()
    missing_material_id_count = 0
    missing_order_val_count = 0
    zero_or_dash_order_val_count = 0
    discontinued_count = 0
    summary_rows_flagged = 0
    source_counter: Counter[str] = Counter()
    dq_counter: Counter[str] = Counter()
    summary_callouts: List[Dict[str, Any]] = []

    raw_records: List[Dict[str, Any]] = []
    prep_norm_records: List[Dict[str, Any]] = []
    now = datetime.utcnow()

    for csv_row_num, padded, is_summary in material_rows:
        d = _row_dict(padded)
        raw_rec = {
            "csv_row_number": csv_row_num,
            "is_summary_row": is_summary,
            "raw_material_7": _clean_str(d.get("Material 7")),
            "raw_material_group": _clean_str(d.get("Material Group")),
            "raw_sum_order_val": _clean_str(d.get("Sum of Order val.")),
            "raw_supplier": _clean_str(d.get("Supplier")),
            "raw_ranking": _clean_str(d.get("Ranking")),
            "raw_material_description": _clean_str(d.get("Material Description")),
            "raw_material_content": _clean_str(d.get("Material Content")),
            "raw_commodities_composition": _clean_str(
                d.get("Commodities that made up the material")
            ),
            "raw_index_reference": _clean_str(d.get("Index that we can refer to?")),
            "raw_category_manager": _clean_str(d.get("Category Manager")),
            "raw_comments": _clean_str(d.get("Comments")),
            "raw_website": _clean_str(d.get("Website")),
            "raw_commodity_to_use": _clean_str(d.get("Commodity to use")),
            "raw_unnamed_13": _clean_str(d.get("Unnamed: 13")),
            "raw_spend": _clean_str(d.get("Spend")),
            "raw_spend_pct": _clean_str(d.get("% of Overall Spend")),
            "raw_payload": d,
            "imported_at": now,
        }
        raw_records.append(raw_rec)

        if is_summary:
            summary_rows_flagged += 1
            continue

        mat_id = _clean_str(d.get("Material 7"))
        flags: List[str] = []
        if not mat_id:
            missing_material_id_count += 1
            has_missing_id = True
            mat_key = f"MISSING-ID-ROW-{csv_row_num}"
            flags.append("missing_material_id")
        else:
            has_missing_id = False
            seen_material_ids[mat_id] += 1
            if seen_material_ids[mat_id] > 1:
                mat_key = f"{mat_id}-ROW-{csv_row_num}"
                flags.append("duplicate_material_id")
            else:
                mat_key = mat_id

        mg_code, mg_name = _split_code_name(d.get("Material Group"))
        sup_id, sup_name = _split_code_name(d.get("Supplier"))
        ranking = _parse_int(d.get("Ranking"))

        raw_ord_str = _clean_str(d.get("Sum of Order val."))
        spend_amount = _parse_number(raw_ord_str)
        if raw_ord_str == "-":
            zero_or_dash_order_val_count += 1
            flags.append("hyphen_zero_order_val")
        elif spend_amount is None:
            missing_order_val_count += 1
            flags.append("missing_order_val")

        spend_pct: Optional[Decimal] = None
        if spend_amount is not None and grand_total_basis and grand_total_basis > 0:
            spend_pct = (spend_amount / grand_total_basis * Decimal("100")).quantize(
                Decimal("0.0001")
            )

        callout_label = _clean_str(d.get("Unnamed: 13"))
        callout_spend = _parse_number(d.get("Spend"))
        callout_pct = _parse_number(d.get("% of Overall Spend"))
        if callout_label or callout_spend or callout_pct:
            summary_callouts.append(
                {
                    "csv_row_number": csv_row_num,
                    "label": callout_label,
                    "spend": float(callout_spend) if callout_spend is not None else None,
                    "pct": float(callout_pct) if callout_pct is not None else None,
                }
            )

        (
            source_key,
            website_url,
            norm_commodity_name,
            commodity_series_key,
            is_discontinued,
            src_flags,
        ) = _normalize_source_and_commodity(
            website_raw=d.get("Website"),
            commodity_to_use=d.get("Commodity to use"),
            index_ref=d.get("Index that we can refer to?"),
            comments=d.get("Comments"),
        )
        flags.extend(src_flags)
        if not _clean_str(d.get("Material Description")):
            flags.append("missing_material_description")

        if is_discontinued:
            discontinued_count += 1
        source_counter[source_key] += 1
        for fl in flags:
            dq_counter[fl] += 1

        prep_norm_records.append(
            {
                "_csv_row_number": csv_row_num,
                "material_key": mat_key,
                "material_id": mat_id,
                "has_missing_material_id": has_missing_id,
                "material_group_raw": _clean_str(d.get("Material Group")),
                "material_group_code": mg_code,
                "material_group_name": mg_name,
                "supplier_raw": _clean_str(d.get("Supplier")),
                "supplier_id": sup_id,
                "supplier_name": sup_name,
                "ranking": ranking,
                "material_description": _clean_str(d.get("Material Description")),
                "material_content": _clean_str(d.get("Material Content")),
                "commodities_composition": _clean_str(
                    d.get("Commodities that made up the material")
                ),
                "index_reference": _clean_str(d.get("Index that we can refer to?")),
                "category_manager": _clean_str(d.get("Category Manager")),
                "comments": _clean_str(d.get("Comments")),
                "website_raw": _clean_str(d.get("Website")),
                "website_url": website_url,
                "source_key": source_key,
                "commodity_to_use": _clean_str(d.get("Commodity to use")),
                "normalized_commodity_name": norm_commodity_name,
                "commodity_series_key": commodity_series_key,
                "spend_amount": spend_amount,
                "spend_pct": spend_pct,
                "summary_callout_label": callout_label,
                "summary_callout_spend": callout_spend,
                "summary_callout_pct": callout_pct,
                "is_top_100": bool(ranking is not None and ranking <= 100),
                "is_discontinued": is_discontinued,
                "dq_flags": sorted(set(flags)),
                "created_at": now,
            }
        )

    duplicate_material_ids = [k for k, v in seen_material_ids.items() if v > 1]

    validation_report: Dict[str, Any] = {
        "filename": resolved_path.name,
        "encoding_used": encoding_used,
        "total_csv_rows": total_csv_rows,
        "non_empty_rows": len(non_empty_indexed),
        "raw_rows_loaded": len(raw_records),
        "normalized_rows_loaded": len(prep_norm_records),
        "summary_rows_flagged": summary_rows_flagged,
        "blank_trailing_rows_skipped": blank_rows_skipped,
        "reported_grand_total_spend": (
            float(reported_grand_total) if reported_grand_total is not None else None
        ),
        "computed_all_materials_spend": float(computed_all_spend),
        "excel_summary_callouts": summary_callouts,
        "missing_material_id_count": missing_material_id_count,
        "duplicate_material_id_count": len(duplicate_material_ids),
        "duplicate_material_ids": duplicate_material_ids,
        "hyphen_zero_order_val_count": zero_or_dash_order_val_count,
        "missing_order_val_count": missing_order_val_count,
        "discontinued_materials_count": discontinued_count,
        "source_breakdown": dict(source_counter),
        "dq_flag_counts": dict(dq_counter),
        "notes": (
            "Raw uploaded CSV rows preserved verbatim in commodity_intel.raw_mapping_rows "
            "(including Excel Grand Total row and hyphen/whitespace artifacts). Cleaned & typed "
            "records stored in commodity_intel.normalized_mappings using per-material `Sum of Order val.` "
            "because Excel columns `Spend` and `% of Overall Spend` contain sheet-level Top 100 callout cells on Row 1."
        ),
    }

    with engine.begin() as conn:
        # Clear prior mapping rows so re-imports replace raw+normalized mappings cleanly
        conn.execute(normalized_mappings.delete())
        conn.execute(raw_mapping_rows.delete())

        batch_res = conn.execute(
            import_batches.insert()
            .values(
                filename=resolved_path.name,
                file_path=str(resolved_path),
                file_sha256=file_sha,
                encoding_used=encoding_used,
                status="completed",
                total_csv_rows=total_csv_rows,
                non_empty_rows=len(non_empty_indexed),
                raw_rows_loaded=len(raw_records),
                normalized_rows_loaded=len(prep_norm_records),
                summary_rows_flagged=summary_rows_flagged,
                blank_rows_skipped=blank_rows_skipped,
                validation_report=validation_report,
                imported_at=now,
            )
            .returning(import_batches.c.batch_id)
        )
        batch_id = int(batch_res.scalar_one())

        for rec in raw_records:
            rec["batch_id"] = batch_id

        inserted_raw = conn.execute(
            raw_mapping_rows.insert().returning(
                raw_mapping_rows.c.raw_row_id,
                raw_mapping_rows.c.csv_row_number,
            ),
            raw_records,
        ).fetchall()
        row_num_to_raw_id = {int(r.csv_row_number): int(r.raw_row_id) for r in inserted_raw}

        for rec in prep_norm_records:
            csv_num = rec.pop("_csv_row_number")
            rec["batch_id"] = batch_id
            rec["raw_row_id"] = row_num_to_raw_id[csv_num]

        conn.execute(normalized_mappings.insert(), prep_norm_records)

        # Update mapped_material_count & total_mapped_spend on source_registry
        agg_rows = conn.execute(
            select(
                normalized_mappings.c.source_key,
                func.count(normalized_mappings.c.mapping_id).label("cnt"),
                func.coalesce(func.sum(normalized_mappings.c.spend_amount), 0).label("spend"),
            ).group_by(normalized_mappings.c.source_key)
        ).fetchall()
        counts_map = {r.source_key: (int(r.cnt), r.spend) for r in agg_rows}

        for src in DEFAULT_SOURCE_CATALOG:
            sk = str(src["source_key"])
            cnt, sp = counts_map.get(sk, (0, Decimal("0")))
            conn.execute(
                source_registry.update()
                .where(source_registry.c.source_key == sk)
                .values(mapped_material_count=cnt, total_mapped_spend=sp)
            )

    return {
        "status": "completed",
        "batch_id": batch_id,
        "file_sha256": file_sha,
        "raw_rows_loaded": len(raw_records),
        "normalized_rows_loaded": len(prep_norm_records),
        "validation_report": validation_report,
    }


if __name__ == "__main__":
    import json

    result = import_commodity_mapping_csv(force=True)
    print(json.dumps(result, indent=2, default=str))
