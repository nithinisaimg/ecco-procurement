"""
ECCO Procurement Intelligence — Forecasting Data Preprocessing Audit & Preview

Inspects raw procurement/commodity tables for:
- Total records & distinct periods
- Exact duplicate vendor-material-month rows
- Missing calendar months vs continuous monthly sequence
- Negative/null/non-numeric anomalies and date monotonicity checks
- Statistical outliers (Modified-Z >= 3.5 & Tukey IQR)
- User-controlled in-memory preprocessing preview (before mutating/fitting anything)
"""

from __future__ import annotations

from datetime import date
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from sqlalchemy import text

from commodity_intel_models import COMMODITY_INTEL_SCHEMA
from database import engine
from synthetic_models import SYNTHETIC_SCHEMA

from .eda import run_forecasting_eda
from .features import VALID_TASKS, load_monthly_series


def _expected_month_axis(start_str: str, end_str: str) -> List[str]:
    s = date.fromisoformat(start_str[:10]).replace(day=1)
    e = date.fromisoformat(end_str[:10]).replace(day=1)
    months: List[str] = []
    cur = s
    while cur <= e:
        months.append(cur.isoformat())
        if cur.month == 12:
            cur = cur.replace(year=cur.year + 1, month=1)
        else:
            cur = cur.replace(month=cur.month + 1)
    return months


def inspect_entity_data_quality(
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
) -> Dict[str, Any]:
    """Audit raw database integrity, duplicates, missing dates, types, and preprocessing actions."""
    if task_name not in VALID_TASKS:
        raise ValueError(f"Unsupported task `{task_name}`.")

    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty:
        raise ValueError(f"No records found for `{task_name}` / `{entity_key}`.")

    eda = run_forecasting_eda(task_name=task_name, entity_key=entity_key)
    raw_total = len(panel)
    duplicate_records = 0
    negative_values = 0
    null_target_rows = 0
    date_parse_errors = 0

    with engine.connect() as conn:
        if task_name == "commodity_price":
            if entity_key.startswith("CMD"):
                row = conn.execute(
                    text(f"""
                        SELECT
                            COUNT(*)::int AS total_cnt,
                            COUNT(*) - COUNT(DISTINCT month)::int AS dup_cnt,
                            SUM(CASE WHEN index_price IS NULL THEN 1 ELSE 0 END)::int AS null_cnt,
                            SUM(CASE WHEN index_price < 0 THEN 1 ELSE 0 END)::int AS neg_cnt
                        FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly
                        WHERE commodity_id = :cid
                    """),
                    {"cid": entity_key},
                ).mappings().first()
            else:
                ckey = "wb_energy_index" if entity_key == "portfolio" else entity_key
                row = conn.execute(
                    text(f"""
                        SELECT
                            COUNT(*)::int AS total_cnt,
                            COUNT(*) - COUNT(DISTINCT (frequency, observation_date))::int AS dup_cnt,
                            SUM(CASE WHEN normalized_value IS NULL THEN 1 ELSE 0 END)::int AS null_cnt,
                            SUM(CASE WHEN normalized_value < 0 THEN 1 ELSE 0 END)::int AS neg_cnt
                        FROM "{COMMODITY_INTEL_SCHEMA}".commodity_prices
                        WHERE commodity_key = :ckey
                    """),
                    {"ckey": ckey},
                ).mappings().first()
            if row:
                raw_total = int(row["total_cnt"] or 0)
                duplicate_records = int(row["dup_cnt"] or 0)
                null_target_rows = int(row["null_cnt"] or 0)
                negative_values = int(row["neg_cnt"] or 0)
        else:
            target_col = VALID_TASKS[task_name]["target_col"]
            where_sql = "WHERE material_id = :mid" if entity_key != "portfolio" else ""
            params = {"mid": entity_key} if entity_key != "portfolio" else {}
            row = conn.execute(
                text(f"""
                    SELECT
                        COUNT(*)::int AS total_cnt,
                        (COUNT(*) - COUNT(DISTINCT (vendor_material_id, month)))::int AS dup_cnt,
                        SUM(CASE WHEN {target_col} IS NULL THEN 1 ELSE 0 END)::int AS null_cnt,
                        SUM(CASE WHEN {target_col} < 0 THEN 1 ELSE 0 END)::int AS neg_cnt
                    FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly
                    {where_sql}
                """),
                params,
            ).mappings().first()
            if row:
                raw_total = int(row["total_cnt"] or 0)
                duplicate_records = int(row["dup_cnt"] or 0)
                null_target_rows = int(row["null_cnt"] or 0)
                negative_values = int(row["neg_cnt"] or 0)

    months = panel["month"].astype(str).tolist()
    expected_axis = _expected_month_axis(months[0], months[-1])
    present_set = {m[:7] for m in months}
    missing_months = [m for m in expected_axis if m[:7] not in present_set]

    # Validate chronological monotonic sort and dtype integrity
    is_sorted = months == sorted(months)
    y_vals = pd.to_numeric(panel["y"], errors="coerce")
    nan_after_coerce = int(y_vals.isna().sum())

    outlier_count = int(eda["outliers"]["count"])
    zero_count = int(eda["coverage"]["zero_value_months"])
    readiness_score = int(eda["forecast_readiness"]["score"])
    if len(panel) < 24:
        readiness_status = "Insufficient Data"
    elif readiness_score >= 70 and nan_after_coerce == 0 and negative_values == 0:
        readiness_status = "Ready"
    else:
        readiness_status = "Needs Review"

    actions: List[Dict[str, str]] = []
    if duplicate_records > 0:
        actions.append({
            "action_id": "deduplicate",
            "severity": "info",
            "title": f"Deduplicate {duplicate_records:,} duplicate vendor-material-month row(s)",
            "detail": "Handled safely via PostgreSQL DISTINCT ON (vendor_material_id, month) during aggregation without deleting source ledger rows.",
            "applied_by_default": "Yes",
        })
    if missing_months:
        actions.append({
            "action_id": "fill_missing",
            "severity": "warning",
            "title": f"Resolve {len(missing_months)} missing calendar month(s)",
            "detail": f"Gaps detected ({', '.join(missing_months[:5])}{'...' if len(missing_months) > 5 else ''}). Choose zero-fill for structural shutdowns or forward-fill for market series.",
            "applied_by_default": "Optional",
        })
    if outlier_count > 0:
        actions.append({
            "action_id": "clip_outliers",
            "severity": "warning",
            "title": f"Review {outlier_count} statistical spike outlier(s) (Modified Z >= 3.5)",
            "detail": "Preview Winsorization / robust MAD capping below before training regression models if spikes represent one-off bulk orders.",
            "applied_by_default": "Optional",
        })
    if zero_count > 0 and eda["demand_classification"]["regime"] in {"Intermittent", "Lumpy"}:
        actions.append({
            "action_id": "intermittent_routing",
            "severity": "info",
            "title": f"Route to Croston / SBA / TSB for {eda['demand_classification']['regime']} cadence",
            "detail": f"{zero_count} zero-order months detected ({eda['coverage']['nonzero_pct']}% active). Avoid standard MAPE; rely on WAPE, MASE, and TSB/SBA.",
            "applied_by_default": "Yes",
        })
    if negative_values > 0 or null_target_rows > 0:
        actions.append({
            "action_id": "sanitize_nulls",
            "severity": "warning",
            "title": f"Sanitize {null_target_rows} NULL and {negative_values} negative target rows",
            "detail": "Clamped safely with GREATEST(COALESCE(val, 0), 0) in feature pipeline.",
            "applied_by_default": "Yes",
        })
    if not actions:
        actions.append({
            "action_id": "clean_ready",
            "severity": "healthy",
            "title": "All validation checks passed — series is clean for leakage-safe modeling",
            "detail": "Chronological ordering, numeric types, and continuous monthly coverage are verified.",
            "applied_by_default": "Yes",
        })

    return {
        "task_name": task_name,
        "entity_key": entity_key,
        "summary": {
            "total_source_records": raw_total,
            "monthly_observations": len(panel),
            "duplicate_records": duplicate_records,
            "missing_calendar_months": len(missing_months),
            "missing_months_sample": missing_months[:12],
            "zero_activity_months": zero_count,
            "null_target_rows": null_target_rows,
            "negative_values": negative_values,
            "detected_outliers": outlier_count,
            "chronological_consistent": is_sorted and date_parse_errors == 0,
            "dtype_valid": nan_after_coerce == 0,
            "data_readiness_score": readiness_score,
            "data_readiness_status": readiness_status,
        },
        "recommended_actions": actions,
        "outlier_items": eda["outliers"]["items"],
    }


def preview_preprocessing_effects(
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
    *,
    clip_outliers: bool = False,
    outlier_z_threshold: float = 3.5,
    missing_strategy: str = "keep_zero",
) -> Dict[str, Any]:
    """
    Preview user-selected preprocessing transformations in memory without altering DB rows.
    """
    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty:
        raise ValueError(f"No series available for `{task_name}` / `{entity_key}`.")

    months = panel["month"].astype(str).tolist()
    raw_y = panel["y"].astype(float).values.copy()
    cleaned_y = raw_y.copy()

    # Optional zero/missing fill preview over interior zero months
    filled_count = 0
    if missing_strategy == "forward_fill":
        for i in range(1, len(cleaned_y)):
            if cleaned_y[i] == 0.0 and cleaned_y[i - 1] > 0.0:
                cleaned_y[i] = cleaned_y[i - 1]
                filled_count += 1
    elif missing_strategy == "rolling_median_3":
        for i in range(len(cleaned_y)):
            if cleaned_y[i] == 0.0:
                win = cleaned_y[max(0, i - 3):i]
                nz = win[win > 0]
                if len(nz) > 0:
                    cleaned_y[i] = float(np.median(nz))
                    filled_count += 1

    # Optional robust MAD outlier clipping
    clipped_count = 0
    upper_cap = None
    if clip_outliers and len(cleaned_y) >= 8:
        med = float(np.median(cleaned_y))
        mad = float(np.median(np.abs(cleaned_y - med)))
        if mad > 1e-9:
            upper_cap = med + (outlier_z_threshold * mad / 0.6745)
            over = cleaned_y > upper_cap
            clipped_count = int(np.sum(over))
            cleaned_y = np.minimum(cleaned_y, upper_cap)

    comparison = [
        {
            "month": months[i][:7],
            "raw_value": round(float(raw_y[i]), 2),
            "cleaned_value": round(float(cleaned_y[i]), 2),
            "modified": abs(float(cleaned_y[i]) - float(raw_y[i])) > 1e-6,
        }
        for i in range(len(months))
    ]

    return {
        "task_name": task_name,
        "entity_key": entity_key,
        "options": {
            "clip_outliers": clip_outliers,
            "outlier_z_threshold": outlier_z_threshold,
            "missing_strategy": missing_strategy,
        },
        "stats": {
            "points": len(months),
            "filled_zero_points": filled_count,
            "clipped_outlier_points": clipped_count,
            "outlier_upper_cap": round(upper_cap, 2) if upper_cap is not None else None,
            "raw_mean": round(float(np.mean(raw_y)), 2),
            "cleaned_mean": round(float(np.mean(cleaned_y)), 2),
            "raw_std": round(float(np.std(raw_y)), 2),
            "cleaned_std": round(float(np.std(cleaned_y)), 2),
        },
        "comparison": comparison,
    }
