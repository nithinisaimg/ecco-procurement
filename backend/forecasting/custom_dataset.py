"""
Backend-First Adaptive Dataset Inspection, Validation, Preprocessing,
Model Selection, Forecasting & Insight Generation for User-Uploaded CSV/Excel Files.

Reuses the platform's existing forecasting models, evaluation metrics, Syntetos-Boylan
regime detector, and SHAP explainability without touching PostgreSQL production tables.
"""

from __future__ import annotations

import io
import math
import threading
import time
import uuid
import warnings
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from statsmodels.tsa.seasonal import STL

from core.config import get_settings
from core.security import sanitize_csv_cell, validate_uploaded_spreadsheet
from .explainability import compute_model_explanation
from .features import classify_syntetos_boylan
from .metrics import compute_forecast_metrics, compute_horizon_breakdown
from .models import MODEL_CATALOG, fit_and_forecast_candidate

_STORE_LOCK = threading.Lock()
_DATASET_STORE: Dict[str, Tuple[float, str, pd.DataFrame]] = {}
_TTL_SECONDS = 7200.0
_MAX_DATASETS = 25


def _cleanup_expired() -> None:
    now = time.time()
    stale = [k for k, (ts, _, _) in _DATASET_STORE.items() if now - ts > _TTL_SECONDS]
    for k in stale:
        _DATASET_STORE.pop(k, None)
    if len(_DATASET_STORE) > _MAX_DATASETS:
        oldest = sorted(_DATASET_STORE.items(), key=lambda kv: kv[1][0])[: len(_DATASET_STORE) - _MAX_DATASETS]
        for k, _ in oldest:
            _DATASET_STORE.pop(k, None)


def _read_tabular_bytes(file_bytes: bytes, filename: str) -> pd.DataFrame:
    safe_name = validate_uploaded_spreadsheet(filename, file_bytes)
    settings = get_settings()
    lower = safe_name.lower()
    if lower.endswith(".xlsx"):
        df = pd.read_excel(io.BytesIO(file_bytes), nrows=settings.max_upload_rows + 1)
    else:
        df = pd.DataFrame()
        for enc in ("utf-8", "utf-8-sig", "latin-1"):
            try:
                df = pd.read_csv(
                    io.BytesIO(file_bytes),
                    encoding=enc,
                    sep=None,
                    engine="python",
                    nrows=settings.max_upload_rows + 1,
                )
                break
            except Exception:
                df = pd.DataFrame()
    if len(df) > settings.max_upload_rows:
        raise ValueError(f"Uploaded file exceeds maximum allowed row cap ({settings.max_upload_rows:,} rows).")
    if df.empty or len(df.columns) < 2:
        raise ValueError("Uploaded file could not be parsed into a valid multi-column table.")
    df.columns = [str(sanitize_csv_cell(str(c).strip())) for c in df.columns]
    for obj_col in df.select_dtypes(include=["object", "string"]).columns:
        df[obj_col] = df[obj_col].apply(
            lambda v: sanitize_csv_cell(v) if isinstance(v, str) else v
        )
    return df


def _infer_column_mapping(df: pd.DataFrame) -> Dict[str, Optional[str]]:
    cols = list(df.columns)
    lower_map = {c: c.lower().replace(" ", "_") for c in cols}

    def _find_match(keywords: List[str], *, numeric_only: bool = False, date_only: bool = False) -> Optional[str]:
        best_col: Optional[str] = None
        best_score = -1
        for col in cols:
            lc = lower_map[col]
            if numeric_only and not pd.api.types.is_numeric_dtype(df[col]):
                coerced = pd.to_numeric(df[col], errors="coerce")
                if coerced.notna().mean() < 0.7:
                    continue
            if date_only:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    parsed = pd.to_datetime(df[col], errors="coerce")
                if parsed.notna().mean() < 0.7:
                    continue
            score = 0
            for idx, kw in enumerate(keywords):
                if lc == kw:
                    score += 100 - idx
                elif kw in lc:
                    score += 50 - idx
            if score > best_score and score > 0:
                best_score = score
                best_col = col
        return best_col

    date_col = _find_match(["month", "order_date", "date", "period", "timestamp", "ds", "dt", "week", "year_month"], date_only=True)
    if not date_col:
        for col in cols:
            if not pd.api.types.is_numeric_dtype(df[col]):
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    if pd.to_datetime(df[col], errors="coerce").notna().mean() >= 0.8:
                        date_col = col
                        break

    target_col = _find_match(
        ["po_qty", "demand_qty", "demand", "quantity", "qty", "units", "sales", "volume", "order_value", "spend", "price", "index_price", "y", "value"],
        numeric_only=True,
    )
    if not target_col:
        for col in cols:
            if col != date_col and pd.api.types.is_numeric_dtype(df[col]):
                target_col = col
                break

    entity_col = _find_match(["sku", "sku_id", "material_id", "material", "product", "product_id", "item", "item_id"])
    supplier_col = _find_match(["supplier", "vendor", "vendor_name", "vendor_id", "supplier_name"])
    commodity_col = _find_match(["commodity", "commodity_name", "material_group", "category", "material_group_name"])

    return {
        "date_col": date_col,
        "target_col": target_col,
        "entity_col": entity_col,
        "supplier_col": supplier_col,
        "commodity_col": commodity_col,
    }


def _missing_capabilities(mapping: Dict[str, Optional[str]]) -> List[str]:
    notes: List[str] = []
    if not mapping.get("entity_col"):
        notes.append("SKU / product column not detected: forecasts will run at aggregate dataset level.")
    if not mapping.get("supplier_col"):
        notes.append("Supplier column missing: supplier delivery & vendor concentration insights are disabled.")
    if not mapping.get("commodity_col"):
        notes.append("Commodity / category column missing: commodity-group breakdown is disabled.")
    return notes


def inspect_uploaded_dataset(file_bytes: bytes, filename: str) -> Dict[str, Any]:
    df = _read_tabular_bytes(file_bytes, filename)
    mapping = _infer_column_mapping(df)
    dataset_id = str(uuid.uuid4())

    with _STORE_LOCK:
        _cleanup_expired()
        _DATASET_STORE[dataset_id] = (time.time(), filename, df)

    col_profiles: List[Dict[str, Any]] = []
    for c in df.columns:
        samples = [str(v) for v in df[c].dropna().head(3).tolist()]
        col_profiles.append(
            {
                "name": c,
                "dtype": str(df[c].dtype),
                "null_count": int(df[c].isna().sum()),
                "unique_count": int(df[c].nunique(dropna=True)),
                "sample_values": samples,
            }
        )

    ent_col = mapping.get("entity_col")
    entity_options: List[str] = []
    if ent_col and ent_col in df.columns:
        entity_options = [str(x) for x in df[ent_col].dropna().value_counts().head(40).index.tolist()]

    return {
        "dataset_id": dataset_id,
        "filename": filename,
        "row_count": int(len(df)),
        "column_count": int(len(df.columns)),
        "columns": col_profiles,
        "suggested_mapping": mapping,
        "entity_options": entity_options,
        "capabilities": {
            "can_forecast": bool(mapping.get("date_col") and mapping.get("target_col")),
            "has_entity_breakdown": bool(mapping.get("entity_col")),
            "has_supplier_analysis": bool(mapping.get("supplier_col")),
            "has_commodity_breakdown": bool(mapping.get("commodity_col")),
        },
        "disabled_notes": _missing_capabilities(mapping),
    }


def analyze_uploaded_dataset(
    *,
    dataset_id: str,
    date_col: str,
    target_col: str,
    entity_col: Optional[str] = None,
    entity_value: Optional[str] = None,
    supplier_col: Optional[str] = None,
    commodity_col: Optional[str] = None,
    horizon_months: int = 6,
    manual_model: Optional[str] = None,
) -> Dict[str, Any]:
    with _STORE_LOCK:
        _cleanup_expired()
        entry = _DATASET_STORE.get(dataset_id)
    if not entry:
        raise ValueError("Uploaded dataset session expired or was not found. Please upload the file again.")
    _, filename, raw_df = entry

    if date_col not in raw_df.columns or target_col not in raw_df.columns:
        raise ValueError("Selected date or target column does not exist in uploaded dataset.")

    df = raw_df.copy()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        df["_parsed_date"] = pd.to_datetime(df[date_col], errors="coerce")
    df["_target"] = pd.to_numeric(df[target_col], errors="coerce")

    total_rows = int(len(df))
    invalid_date_rows = int(df["_parsed_date"].isna().sum())
    null_target_rows = int(df["_target"].isna().sum())
    dup_subset = ["_parsed_date"] + ([entity_col] if entity_col and entity_col in df.columns else [])
    duplicate_rows = int(df.duplicated(subset=dup_subset).sum())

    # Optional SKU / Entity metadata before filtering
    total_entities = int(df[entity_col].nunique(dropna=True)) if entity_col and entity_col in df.columns else 1
    total_suppliers = int(df[supplier_col].nunique(dropna=True)) if supplier_col and supplier_col in df.columns else None

    # Entity drilldown insights across top SKUs if entity_col present
    top_entity_trends: List[Dict[str, Any]] = []
    if entity_col and entity_col in df.columns:
        valid_df = df.dropna(subset=["_parsed_date", "_target"]).copy()
        valid_df["_month"] = valid_df["_parsed_date"].dt.to_period("M").dt.to_timestamp()
        ent_totals = valid_df.groupby(entity_col)["_target"].sum().sort_values(ascending=False).head(15)
        for ent_name, total_v in ent_totals.items():
            sub_m = (
                valid_df[valid_df[entity_col] == ent_name]
                .groupby("_month")["_target"]
                .sum()
                .sort_index()
            )
            if len(sub_m) >= 6:
                half = min(6, len(sub_m) // 2)
                r_avg = float(sub_m.iloc[-half:].mean())
                p_avg = float(sub_m.iloc[-2 * half : -half].mean())
                chg = ((r_avg - p_avg) / p_avg * 100.0) if p_avg > 1e-6 else 0.0
                top_entity_trends.append(
                    {
                        "entity": str(ent_name),
                        "total_value": round(float(total_v), 2),
                        "recent_avg": round(r_avg, 2),
                        "prior_avg": round(p_avg, 2),
                        "change_pct": round(chg, 1),
                        "months": int(len(sub_m)),
                    }
                )

    filtered = df.dropna(subset=["_parsed_date", "_target"]).copy()
    selected_entity_label = "Dataset Portfolio Total"
    if entity_col and entity_col in filtered.columns and entity_value and entity_value != "__ALL__":
        filtered = filtered[filtered[entity_col].astype(str) == str(entity_value)]
        selected_entity_label = str(entity_value)

    if filtered.empty:
        raise ValueError("No valid numeric/date rows remain after filtering for the selected entity.")

    filtered["_month"] = filtered["_parsed_date"].dt.to_period("M").dt.to_timestamp()
    monthly_raw = filtered.groupby("_month", as_index=False)["_target"].sum().sort_values("_month")

    full_idx = pd.date_range(monthly_raw["_month"].min(), monthly_raw["_month"].max(), freq="MS")
    missing_months = max(0, len(full_idx) - len(monthly_raw))
    panel = (
        monthly_raw.set_index("_month")
        .reindex(full_idx)
        .fillna(0.0)
        .rename_axis("_month")
        .reset_index()
    )
    panel["month"] = panel["_month"].dt.strftime("%Y-%m-01")
    panel["y"] = panel["_target"].astype(float).clip(lower=0.0)
    panel["comm_index"] = 100.0
    panel["fx_eur_usd"] = 1.0
    panel["vendor_otif"] = 95.0

    y_vals = panel["y"].values
    n_months = len(panel)
    regime_info = classify_syntetos_boylan(y_vals)

    # Outlier detection (Modified Z >= 3.5)
    med = float(np.median(y_vals))
    mad = float(np.median(np.abs(y_vals - med)))
    outlier_count = int(sum(1 for v in y_vals if mad > 1e-9 and abs(0.6745 * (v - med) / mad) > 3.5))

    # Trend & seasonality diagnostics
    trend_strength = 0.0
    seasonal_strength = 0.0
    if n_months >= 24 and np.std(y_vals) > 1e-9:
        try:
            stl = STL(y_vals, period=12, robust=True).fit()
            var_r = float(np.var(stl.resid))
            var_tr = float(np.var(stl.trend + stl.resid))
            var_sr = float(np.var(stl.seasonal + stl.resid))
            trend_strength = round(max(0.0, 1.0 - var_r / var_tr) if var_tr > 1e-9 else 0.0, 3)
            seasonal_strength = round(max(0.0, 1.0 - var_r / var_sr) if var_sr > 1e-9 else 0.0, 3)
        except Exception:
            pass

    disabled_reasons = _missing_capabilities(
        {"entity_col": entity_col, "supplier_col": supplier_col, "commodity_col": commodity_col}
    )

    can_forecast = n_months >= 12
    data_quality = {
        "filename": filename,
        "total_rows": total_rows,
        "monthly_points": n_months,
        "invalid_date_rows": invalid_date_rows,
        "null_target_rows": null_target_rows,
        "duplicate_rows": duplicate_rows,
        "missing_calendar_months": missing_months,
        "detected_outliers": outlier_count,
        "demand_regime": regime_info,
        "trend_strength": trend_strength,
        "seasonal_strength": seasonal_strength,
        "readiness_status": "Ready" if n_months >= 24 else ("Limited History (12-23M)" if can_forecast else "Insufficient Data (< 12M)"),
    }

    if not can_forecast:
        disabled_reasons.append(f"Forecasting disabled: only {n_months} monthly observations available (minimum 12 required for leakage-safe holdout validation).")
        return {
            "dataset_id": dataset_id,
            "filename": filename,
            "entity_label": selected_entity_label,
            "target_col": target_col,
            "can_forecast": False,
            "data_quality": data_quality,
            "overview_summary": {
                "total_skus": total_entities,
                "total_suppliers": total_suppliers,
                "total_records": total_rows,
                "total_value": round(float(np.sum(y_vals)), 2),
                "demand_trend_pct": None,
                "best_model": None,
                "best_wape_pct": None,
                "risk_count": 0,
            },
            "holdout_ranking": [],
            "chart_series": [
                {"month": str(r.month)[:7], "actual": round(float(r.y), 2)}
                for r in panel.itertuples()
            ],
            "future_forecast": [],
            "insights": [],
            "disabled_reasons": disabled_reasons,
            "observations": [
                f"Uploaded `{filename}` contains {total_rows:,} rows spanning {n_months} monthly period(s). Provide >= 12 monthly observations to unlock validated forecasting."
            ],
        }

    # Determine eligible candidate models strictly by data length & regime
    if n_months < 24:
        eligible = ["simple_exp_smoothing", "moving_average_3", "arima", "croston", "sba", "tsb", "ridge_regression"]
        disabled_reasons.append("Seasonal 12M models (Holt-Winters, SARIMA, Seasonal Naive) skipped because history is 12-23 months (< 24M minimum).")
    elif regime_info["regime"] in {"Intermittent", "Lumpy"}:
        eligible = ["sba", "tsb", "croston", "simple_exp_smoothing", "seasonal_naive", "holt_winters", "ridge_regression", "random_forest", "xgboost"]
    else:
        eligible = ["holt_winters", "seasonal_naive", "moving_average_3", "simple_exp_smoothing", "arima", "sarima", "ridge_regression", "random_forest", "xgboost", "lightgbm"]

    if manual_model and manual_model != "auto" and manual_model in MODEL_CATALOG and manual_model not in eligible:
        if n_months >= 24 or manual_model not in {"holt_winters", "seasonal_naive", "sarima", "sarimax"}:
            eligible.append(manual_model)

    holdout_len = min(horizon_months, max(3, n_months // 4))
    train_df = panel.iloc[:-holdout_len].reset_index(drop=True)
    eval_df = panel.iloc[-holdout_len:].reset_index(drop=True)
    eval_months = eval_df["month"].tolist()
    y_train = train_df["y"].astype(float).values
    y_eval = eval_df["y"].astype(float).values

    holdout_ranking: List[Dict[str, Any]] = []
    model_outputs: Dict[str, Any] = {}
    for mkey in eligible:
        if mkey not in MODEL_CATALOG:
            continue
        fc = fit_and_forecast_candidate(mkey, train_df, eval_months, skip_ramp_up=False)
        scores = compute_forecast_metrics(
            y_eval,
            fc.point_forecast,
            train_series=y_train,
            lower_80=fc.lower_80,
            upper_80=fc.upper_80,
            lower_95=fc.lower_95,
            upper_95=fc.upper_95,
        )
        hb = compute_horizon_breakdown(eval_months, y_eval, fc.point_forecast)
        expl = compute_model_explanation(fc, eval_months)
        holdout_ranking.append(
            {
                "model": mkey,
                "label": MODEL_CATALOG[mkey]["label"],
                "model_family": fc.model_family,
                "metrics": scores,
                "interval_method": fc.interval_method,
                "horizon_metrics": hb,
                "explainability": expl,
                "notes": fc.notes,
            }
        )
        model_outputs[mkey] = fc

    holdout_ranking.sort(
        key=lambda r: (
            r["metrics"]["WAPE_pct"] if r["metrics"].get("WAPE_pct") is not None else 9999.0,
            r["metrics"]["RMSE"] if r["metrics"].get("RMSE") is not None else 9e18,
        )
    )

    best_auto = holdout_ranking[0]
    selected_row = (
        next((r for r in holdout_ranking if r["model"] == manual_model), best_auto)
        if manual_model and manual_model != "auto"
        else best_auto
    )
    active_mkey = selected_row["model"]
    active_fc = model_outputs[active_mkey]

    # Refit chosen model on full history to project future horizon_months beyond last observed date
    last_dt = pd.Timestamp(panel["month"].iloc[-1])
    future_dates = [(last_dt + pd.DateOffset(months=i)).strftime("%Y-%m-01") for i in range(1, horizon_months + 1)]
    fut_fc = fit_and_forecast_candidate(active_mkey, panel, future_dates, skip_ramp_up=False)

    chart_series: List[Dict[str, Any]] = []
    tail_split = max(0, len(train_df) - 12)
    for r in train_df.iloc[tail_split:].itertuples():
        chart_series.append({"month": str(r.month)[:7], "actual": round(float(r.y), 2)})
    for i, m_str in enumerate(eval_months):
        chart_series.append(
            {
                "month": str(m_str)[:7],
                "actual": round(float(y_eval[i]), 2),
                "holdout_predicted": round(float(active_fc.point_forecast[i]), 2),
                "l80": round(float(active_fc.lower_80[i]), 2),
                "u80": round(float(active_fc.upper_80[i]), 2),
            }
        )
    for i, m_str in enumerate(future_dates):
        chart_series.append(
            {
                "month": str(m_str)[:7],
                "future_forecast": round(float(fut_fc.point_forecast[i]), 2),
                "l80": round(float(fut_fc.lower_80[i]), 2),
                "u80": round(float(fut_fc.upper_80[i]), 2),
                "l95": round(float(fut_fc.lower_95[i]), 2),
                "u95": round(float(fut_fc.upper_95[i]), 2),
            }
        )

    # Compute momentum & build concise procurement insights from uploaded data
    recent_w = min(6, n_months // 2)
    r_avg = float(np.mean(y_vals[-recent_w:]))
    p_avg = float(np.mean(y_vals[-2 * recent_w : -recent_w]))
    trend_pct = round(((r_avg - p_avg) / p_avg * 100.0) if p_avg > 1e-6 else 0.0, 1)

    insights: List[Dict[str, Any]] = []
    for et in top_entity_trends:
        if abs(et["change_pct"]) >= 12.0:
            up = et["change_pct"] > 0
            insights.append(
                {
                    "category": "Increasing Demand" if up else "Declining Demand",
                    "severity": "High" if abs(et["change_pct"]) >= 25.0 else "Medium",
                    "what": f"{et['entity']} shows {'+' if up else ''}{et['change_pct']}% shift vs prior period",
                    "why": "Rapid demand growth raises stockout risk if replenishment orders stay flat." if up else "Contraction risks excess inventory buildup.",
                    "supporting_data": f"Recent avg {et['recent_avg']:,.1f} vs prior {et['prior_avg']:,.1f} ({et['months']}M observed)",
                    "suggested_action": "Increase safety stock buffer and align supplier lead times." if up else "Tighten PO commitments and work down stock.",
                }
            )
    if outlier_count > 0:
        insights.append(
            {
                "category": "Unusual Demand Spike",
                "severity": "Medium",
                "what": f"{outlier_count} unusual monthly spike(s) detected in {selected_entity_label}",
                "why": "One-off spikes can distort naive replenishment averages.",
                "supporting_data": f"Modified Z-score >= 3.5 across {n_months} monthly periods.",
                "suggested_action": "Verify whether spikes represent one-time promotions or recurring demand before scaling POs.",
            }
        )
    if supplier_col and supplier_col in df.columns:
        top_sup = df.dropna(subset=[supplier_col, "_target"]).groupby(supplier_col)["_target"].sum().sort_values(ascending=False).head(3)
        if not top_sup.empty:
            tot_v = float(df["_target"].sum() or 1.0)
            lead_sup, lead_val = str(top_sup.index[0]), float(top_sup.iloc[0])
            share = round(lead_val / tot_v * 100.0, 1)
            insights.append(
                {
                    "category": "Supplier Concentration",
                    "severity": "High" if share >= 45.0 else "Low",
                    "what": f"Top supplier `{lead_sup}` represents {share}% of `{target_col}` volume",
                    "why": "High single-vendor dependence increases supply-chain disruption exposure.",
                    "supporting_data": f"{lead_val:,.1f} out of {tot_v:,.1f} total {target_col}.",
                    "suggested_action": "Maintain qualified secondary supplier coverage." if share >= 45.0 else "Concentration remains diversified.",
                }
            )

    observations = [
        f"Analyzed {n_months} monthly points ({panel['month'].iloc[0][:7]} to {panel['month'].iloc[-1][:7]}) from `{filename}`; missing months filled: {missing_months}, duplicates audited: {duplicate_rows}.",
        f"Demand pattern classified as **{regime_info['regime']}** (Trend strength {trend_strength}, Seasonal strength {seasonal_strength}).",
        f"Auto-selected **{best_auto['label']}** via chronological {holdout_len}-month out-of-sample holdout (WAPE {best_auto['metrics']['WAPE_pct']}%, MASE {best_auto['metrics']['MASE']}).",
    ]
    if selected_row["explainability"].get("plain_english_reasons"):
        observations.extend(selected_row["explainability"]["plain_english_reasons"][:2])

    return {
        "dataset_id": dataset_id,
        "filename": filename,
        "entity_label": selected_entity_label,
        "target_col": target_col,
        "can_forecast": True,
        "horizon_months": horizon_months,
        "holdout_period": f"{eval_months[0][:7]} to {eval_months[-1][:7]}",
        "future_period": f"{future_dates[0][:7]} to {future_dates[-1][:7]}",
        "selected_model": selected_row,
        "best_auto_model": best_auto["model"],
        "holdout_ranking": holdout_ranking,
        "data_quality": data_quality,
        "overview_summary": {
            "total_skus": total_entities,
            "total_suppliers": total_suppliers,
            "total_records": total_rows,
            "total_value": round(float(np.sum(y_vals)), 2),
            "demand_trend_pct": trend_pct,
            "best_model": best_auto["label"],
            "best_wape_pct": best_auto["metrics"]["WAPE_pct"],
            "risk_count": sum(1 for ins in insights if ins["severity"] == "High") + outlier_count,
        },
        "chart_series": chart_series,
        "future_forecast": [
            {
                "month": future_dates[i][:7],
                "forecast": round(float(fut_fc.point_forecast[i]), 2),
                "lower_80": round(float(fut_fc.lower_80[i]), 2),
                "upper_80": round(float(fut_fc.upper_80[i]), 2),
                "lower_95": round(float(fut_fc.lower_95[i]), 2),
                "upper_95": round(float(fut_fc.upper_95[i]), 2),
            }
            for i in range(horizon_months)
        ],
        "insights": insights,
        "disabled_reasons": disabled_reasons,
        "observations": observations,
    }
