"""
ECCO Procurement Intelligence — Unified Walk-Forward & Holdout Evaluation Framework

Supports:
1. Chronological Train / Holdout Evaluation (preserving legacy 2020-01..2025-09 -> 2025-10..2026-09 split)
2. Expanding-Window Walk-Forward Rolling-Origin Cross-Validation (4-5 leakage-safe folds)
3. Horizon-wise error progression (H=1..k)
4. Model ranking across all candidates (statistical, intermittent, ML, CPU neural)
"""

from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from .explainability import compute_model_explanation
from .features import classify_syntetos_boylan, load_monthly_series
from .metrics import (
    compute_forecast_metrics,
    compute_horizon_breakdown,
    summarize_walk_forward_folds,
)
from .models import MODEL_CATALOG, fit_and_forecast_candidate

logger = logging.getLogger("ecco.forecasting.evaluation")

HOLDOUT_ORIGIN = "2025-09-01"
HOLDOUT_START = "2025-10-01"

DEFAULT_PORTFOLIO_MODELS = [
    "holt_winters",
    "seasonal_naive",
    "moving_average_3",
    "simple_exp_smoothing",
    "arima",
    "sarima",
    "sarimax",
    "ridge_regression",
    "random_forest",
    "xgboost",
    "lightgbm",
    "mlp_autoregressor",
]

INTERMITTENT_MODELS = ["croston", "sba", "tsb"]


def select_candidate_models(
    regime: str,
    requested_models: Optional[List[str]] = None,
) -> List[str]:
    if requested_models:
        return [m for m in requested_models if m in MODEL_CATALOG]
    if regime in {"Intermittent", "Lumpy"}:
        return [
            "sba",
            "tsb",
            "croston",
            "simple_exp_smoothing",
            "seasonal_naive",
            "moving_average_3",
            "holt_winters",
            "ridge_regression",
            "random_forest",
            "xgboost",
            "lightgbm",
        ]
    return list(DEFAULT_PORTFOLIO_MODELS)


def evaluate_task_and_entity(
    *,
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
    candidate_models: Optional[List[str]] = None,
    walk_forward_horizon: int = 6,
    n_walk_forward_folds: int = 4,
    include_explanations: bool = True,
    include_walk_forward: bool = True,
) -> Dict[str, Any]:
    """
    Execute chronological Holdout Evaluation AND (when `include_walk_forward=True`)
    expanding-window Walk-Forward Validation for all requested candidate models.
    """
    t0 = time.perf_counter()
    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty or len(panel) < 24:
        raise ValueError(
            f"Insufficient history for `{task_name}` (`{entity_key}`): need >=24 months, got {len(panel)}."
        )

    months = panel["month"].astype(str).tolist()
    y_all = panel["y"].astype(float).values
    regime_info = classify_syntetos_boylan(y_all)
    models_to_run = select_candidate_models(regime_info["regime"], candidate_models)

    # 1. Holdout split: use fixed canonical cut when series covers >= 2025-09, else last 12 months
    if HOLDOUT_START in months and months.index(HOLDOUT_START) >= 18:
        split_idx = months.index(HOLDOUT_START)
    else:
        split_idx = max(18, len(months) - min(12, len(months) // 4))

    train_holdout = panel.iloc[:split_idx].reset_index(drop=True)
    eval_holdout = panel.iloc[split_idx:].reset_index(drop=True)
    eval_months = eval_holdout["month"].astype(str).tolist()
    y_holdout = eval_holdout["y"].astype(float).values
    train_y_holdout = train_holdout["y"].astype(float).values
    skip_ramp = bool(entity_key == "portfolio" and task_name != "commodity_price" and len(train_holdout) >= 36)

    min_train_obs = max(24, len(panel) // 2)
    h_wf = min(walk_forward_horizon, max(3, (len(panel) - min_train_obs) // 2))
    step_wf = max(2, h_wf // 2)

    fold_ranges: List[tuple[int, int]] = []
    if include_walk_forward:
        origin = len(panel) - h_wf
        while origin >= min_train_obs and len(fold_ranges) < n_walk_forward_folds:
            fold_ranges.append((origin, origin + h_wf))
            origin -= step_wf
        fold_ranges.reverse()

    wf_slices = []
    for f_idx, (tr_end, ev_end) in enumerate(fold_ranges, start=1):
        tr_df = panel.iloc[:tr_end].reset_index(drop=True)
        ev_df = panel.iloc[tr_end:ev_end].reset_index(drop=True)
        wf_slices.append((f_idx, tr_df, ev_df, ev_df["month"].astype(str).tolist()))

    def _run_model(model_name: str) -> tuple[Dict[str, Any], Dict[str, Any], Any]:
        fc = fit_and_forecast_candidate(
            model_name,
            train_holdout,
            eval_months,
            skip_ramp_up=skip_ramp,
        )
        m_scores = compute_forecast_metrics(
            y_holdout,
            fc.point_forecast,
            train_series=train_y_holdout,
            lower_80=fc.lower_80,
            upper_80=fc.upper_80,
            lower_95=fc.lower_95,
            upper_95=fc.upper_95,
        )
        h_breakdown = compute_horizon_breakdown(eval_months, y_holdout, fc.point_forecast)
        expl = (
            compute_model_explanation(fc, eval_months)
            if include_explanations
            else {"explainability_supported": fc.supports_shap}
        )

        ho_entry = {
            "model": model_name,
            "label": MODEL_CATALOG[model_name]["label"],
            "model_family": fc.model_family,
            "metrics": m_scores,
            "interval_method": fc.interval_method,
            "hyperparameters": fc.hyperparameters,
            "horizon_metrics": h_breakdown,
            "explainability": expl,
            "notes": fc.notes,
            "_forecast_output": fc,
        }

        fold_details: List[Dict[str, Any]] = []
        if include_walk_forward:
            for f_idx, tr_df, ev_df, ev_m in wf_slices:
                fc_f = fit_and_forecast_candidate(
                    model_name,
                    tr_df,
                    ev_m,
                    skip_ramp_up=(entity_key == "portfolio" and task_name != "commodity_price" and len(tr_df) >= 36),
                )
                f_scores = compute_forecast_metrics(
                    ev_df["y"].astype(float).values,
                    fc_f.point_forecast,
                    train_series=tr_df["y"].astype(float).values,
                    lower_80=fc_f.lower_80,
                    upper_80=fc_f.upper_80,
                )
                fold_details.append(
                    {
                        "fold": f_idx,
                        "train_end": tr_df["month"].iloc[-1],
                        "eval_window": f"{ev_m[0]} .. {ev_m[-1]}",
                        **f_scores,
                    }
                )
        agg_wf = summarize_walk_forward_folds(fold_details) if include_walk_forward else {}
        wf_entry = {
            "model": model_name,
            "label": MODEL_CATALOG[model_name]["label"],
            "model_family": MODEL_CATALOG[model_name]["family"],
            "summary": agg_wf,
            "folds": fold_details,
        }
        return ho_entry, wf_entry, fc

    workers = min(4, max(1, len(models_to_run)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        parallel_out = list(pool.map(_run_model, models_to_run))

    holdout_results: List[Dict[str, Any]] = []
    walk_forward_summary: List[Dict[str, Any]] = []
    prediction_table: Dict[str, Dict[str, Any]] = {
        m: {"month": m, "actual": round(float(y_holdout[i]), 2)}
        for i, m in enumerate(eval_months)
    }

    for ho_entry, wf_entry, fc in parallel_out:
        model_name = ho_entry["model"]
        for i, m_str in enumerate(eval_months):
            prediction_table[m_str][model_name] = round(float(fc.point_forecast[i]), 2)
            prediction_table[m_str][f"{model_name}__l80"] = round(float(fc.lower_80[i]), 2)
            prediction_table[m_str][f"{model_name}__u80"] = round(float(fc.upper_80[i]), 2)
            prediction_table[m_str][f"{model_name}__l95"] = round(float(fc.lower_95[i]), 2)
            prediction_table[m_str][f"{model_name}__u95"] = round(float(fc.upper_95[i]), 2)
        holdout_results.append(ho_entry)
        if include_walk_forward:
            walk_forward_summary.append(wf_entry)

    holdout_results.sort(
        key=lambda r: (
            r["metrics"]["WAPE_pct"] if r["metrics"].get("WAPE_pct") is not None else 9999.0,
            r["metrics"]["RMSE"] if r["metrics"].get("RMSE") is not None else 9e18,
        )
    )

    walk_forward_summary.sort(
        key=lambda r: (
            r["summary"].get("WAPE_pct") if r["summary"].get("WAPE_pct") is not None else 9999.0,
        )
    )

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "task_name": task_name,
        "entity_key": entity_key,
        "demand_regime": regime_info,
        "history_months": len(panel),
        "history_period": f"{months[0]} to {months[-1]}",
        "holdout_train_period": f"{train_holdout['month'].iloc[0]} to {train_holdout['month'].iloc[-1]}",
        "holdout_eval_period": f"{eval_months[0]} to {eval_months[-1]}",
        "holdout_months_count": len(eval_months),
        "walk_forward_folds_count": len(fold_ranges),
        "walk_forward_horizon_months": h_wf,
        "elapsed_seconds": elapsed,
        "history_tail": [
            {"month": str(r.month), "actual": round(float(r.y), 2)}
            for r in train_holdout.tail(12).itertuples()
        ],
        "holdout_predictions": [prediction_table[m] for m in eval_months],
        "holdout_ranking": holdout_results,
        "walk_forward_ranking": walk_forward_summary,
    }


def preview_candidate_model(
    *,
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
    model_name: str = "ridge_regression",
    horizon: int = 12,
    include_explanations: bool = True,
) -> Dict[str, Any]:
    """
    Exploratory single-model forecast preview ("Try a Model").

    Strictly isolated from benchmark leaderboards, champion promotion, MLflow
    experiment logs, and PostgreSQL MLOps tables.
    """
    if model_name not in MODEL_CATALOG:
        raise ValueError(f"Unknown model `{model_name}`. Choose from {sorted(MODEL_CATALOG)}.")

    t0 = time.perf_counter()
    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty or len(panel) < 24:
        raise ValueError(
            f"Insufficient history for `{task_name}` (`{entity_key}`): need >=24 months, got {len(panel)}."
        )

    months = panel["month"].astype(str).tolist()
    if HOLDOUT_START in months and months.index(HOLDOUT_START) >= 18:
        split_idx = months.index(HOLDOUT_START)
    else:
        split_idx = max(18, len(months) - min(horizon, len(months) // 4))

    train_holdout = panel.iloc[:split_idx].reset_index(drop=True)
    eval_holdout = panel.iloc[split_idx:].reset_index(drop=True)
    if horizon < len(eval_holdout):
        eval_holdout = eval_holdout.iloc[:horizon].reset_index(drop=True)
    eval_months = eval_holdout["month"].astype(str).tolist()
    y_holdout = eval_holdout["y"].astype(float).values
    train_y_holdout = train_holdout["y"].astype(float).values
    skip_ramp = bool(entity_key == "portfolio" and task_name != "commodity_price" and len(train_holdout) >= 36)

    fc = fit_and_forecast_candidate(
        model_name,
        train_holdout,
        eval_months,
        skip_ramp_up=skip_ramp,
    )
    m_scores = compute_forecast_metrics(
        y_holdout,
        fc.point_forecast,
        train_series=train_y_holdout,
        lower_80=fc.lower_80,
        upper_80=fc.upper_80,
        lower_95=fc.lower_95,
        upper_95=fc.upper_95,
    )
    h_breakdown = compute_horizon_breakdown(eval_months, y_holdout, fc.point_forecast)
    expl = (
        compute_model_explanation(fc, eval_months)
        if include_explanations
        else {"explainability_supported": fc.supports_shap}
    )

    points = [
        {
            "month": m_str,
            "actual": round(float(y_holdout[i]), 2),
            "predicted": round(float(fc.point_forecast[i]), 2),
            "lower_80": round(float(fc.lower_80[i]), 2),
            "upper_80": round(float(fc.upper_80[i]), 2),
            "lower_95": round(float(fc.lower_95[i]), 2),
            "upper_95": round(float(fc.upper_95[i]), 2),
        }
        for i, m_str in enumerate(eval_months)
    ]

    meta = MODEL_CATALOG[model_name]
    return {
        "preview_only": True,
        "validated": False,
        "alters_champion": False,
        "warning": "Unvalidated exploratory preview — does not update benchmark rankings, MLflow, or production champion.",
        "task_name": task_name,
        "entity_key": entity_key,
        "model": model_name,
        "label": meta["label"],
        "model_family": meta["family"],
        "interval_method": fc.interval_method,
        "train_period": f"{train_holdout['month'].iloc[0]} to {train_holdout['month'].iloc[-1]}",
        "preview_period": f"{eval_months[0]} to {eval_months[-1]}",
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
        "metrics": m_scores,
        "horizon_metrics": h_breakdown,
        "explainability": expl,
        "hyperparameters": fc.hyperparameters,
        "points": points,
    }
