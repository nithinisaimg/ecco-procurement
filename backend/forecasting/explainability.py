"""
ECCO Procurement Intelligence — Honest Model Explainability & SHAP Attribution

Strict Guardrail:
- Computes SHAP (TreeExplainer / LinearExplainer) global and per-horizon local
  attributions ONLY for supervised feature-based ML models (`xgboost`, `lightgbm`,
  `random_forest`, `ridge_regression`).
- Explicitly reports `explainability_supported = False` for pure univariate
  statistical baselines (`holt_winters`, `seasonal_naive`, `arima`, `sarima`,
  `croston`, `sba`, `tsb`) so synthetic or misleading attributions are never created.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List

import numpy as np
import shap

from .features import FEATURE_CATALOG
from .models import ForecastOutput


_CATALOG_BY_NAME = {f["name"]: f for f in FEATURE_CATALOG}


_PLAIN_ENGLISH_MAP = {
    "lag_1": ("Prior-month volume/price (`lag_1`)", "Recent demand/price in the immediately preceding month"),
    "lag_2": ("2-month lag (`lag_2`)", "Recent two-month demand carryover"),
    "lag_3": ("3-month lag (`lag_3`)", "Quarterly demand memory"),
    "lag_6": ("6-month lag (`lag_6`)", "Semi-annual activity baseline"),
    "lag_12": ("Same month last year (`lag_12`)", "Annual seasonal cycle from 12 months earlier"),
    "roll_mean_3": ("3M rolling average (`roll_mean_3`)", "Short-term 3-month average pace"),
    "roll_std_3": ("3M volatility (`roll_std_3`)", "Short-term demand volatility"),
    "roll_mean_6": ("6M rolling average (`roll_mean_6`)", "Medium-term 6-month baseline"),
    "roll_mean_12": ("12M rolling average (`roll_mean_12`)", "Full-year average volume"),
    "roll_std_12": ("12M volatility (`roll_std_12`)", "Annual volatility band"),
    "ewma_3": ("Recency weighted trend (`ewma_3`)", "Exponentially smoothed recent momentum"),
    "mom_delta_1": ("Month-over-month momentum (`mom_delta_1`)", "Month-over-month acceleration/deceleration"),
    "yoy_growth_ratio": ("Year-over-year growth (`yoy_growth_ratio`)", "Year-over-year expansion or contraction"),
    "month_sin": ("Seasonal harmonic (`month_sin`)", "Calendar seasonal demand cycle"),
    "month_cos": ("Seasonal harmonic (`month_cos`)", "Calendar seasonal demand cycle"),
    "quarter": ("Calendar quarter (`quarter`)", "Quarterly ordering pattern"),
    "time_idx": ("Long-term trend index (`time_idx`)", "Secular multi-year growth/trend progression"),
    "comm_index_lag1": ("Lagged commodity benchmark (`comm_index_lag1`)", "Commodity market price movements in the prior month"),
    "fx_eur_usd_lag1": ("Lagged EUR/USD rate (`fx_eur_usd_lag1`)", "Foreign exchange rate movement in the prior month"),
    "vendor_otif_lag1": ("Vendor OTIF performance (`vendor_otif_lag1`)", "Supplier on-time delivery reliability affecting sourcing"),
}


def _synthesize_plain_english_reasons(
    top_drivers: List[Dict[str, Any]],
    global_rows: List[Dict[str, Any]],
) -> List[str]:
    """Build beginner-friendly factual reasons strictly from computed SHAP drivers."""
    reasons: List[str] = []
    seen_families = set()
    source = top_drivers if top_drivers else [
        {
            "feature": g["feature"],
            "shap_impact": g["avg_directional_impact"],
            "feature_value": None,
        }
        for g in global_rows[:4]
    ]
    for item in source:
        fname = str(item.get("feature", ""))
        impact = float(item.get("shap_impact", 0.0) or 0.0)
        if abs(impact) < 1e-6:
            continue
        desc = _PLAIN_ENGLISH_MAP.get(fname, (fname, f"Predictor `{fname}`"))[1]
        if desc in seen_families:
            continue
        seen_families.add(desc)
        verb = "increased" if impact > 0 else "reduced"
        reasons.append(
            f"{desc} {verb} the forecast ({'+' if impact > 0 else ''}{impact:,.2f} SHAP contribution via `{fname}`)."
        )
        if len(reasons) >= 4:
            break
    if not reasons:
        reasons.append("Feature contributions centered close to the training baseline average.")
    return reasons


def compute_model_explanation(
    forecast_out: ForecastOutput,
    future_months: List[str],
) -> Dict[str, Any]:
    """
    Generate global feature importance and horizon-step local SHAP explanations
    when supported by the fitted model family.
    """
    if (
        not forecast_out.supports_shap
        or forecast_out.estimator is None
        or forecast_out.eval_X is None
        or not forecast_out.feature_names
    ):
        return {
            "model_name": forecast_out.model_name,
            "model_family": forecast_out.model_family,
            "explainability_supported": False,
            "method": "none_univariate_or_parametric",
            "message": (
                f"Model `{forecast_out.model_name}` (`{forecast_out.model_family}`) does not consume "
                "multi-feature tabular predictors, so SHAP feature attributions are omitted by design. "
                "Inspect STL seasonal decomposition or fitted state-space parameters instead."
            ),
            "plain_english_reasons": [
                f"`{forecast_out.model_name}` relies strictly on historical level, trend, and 12-month seasonal smoothing rather than external tabular predictors.",
                "Select a supervised ML model (XGBoost, LightGBM, Random Forest, or Ridge Regression) to inspect SHAP factor contributions.",
            ],
            "global_importance": [],
            "local_explanations": [],
        }

    feat_names = forecast_out.feature_names
    eval_X = forecast_out.eval_X
    train_X = forecast_out.train_X

    try:
        if forecast_out.model_family == "ml_tree":
            explainer = shap.TreeExplainer(forecast_out.estimator)
            shap_vals = np.asarray(explainer.shap_values(eval_X), dtype=float)
            base_val = float(
                np.mean(explainer.expected_value)
                if np.ndim(explainer.expected_value) > 0
                else explainer.expected_value
            )
            method = "shap.TreeExplainer"
        elif forecast_out.model_family == "ml_linear":
            # Ridge is inside Pipeline(scaler, Ridge); unwrap scaler cleanly
            pipe = forecast_out.estimator
            scaler = pipe.named_steps["scaler"]
            ridge = pipe.named_steps["model"]
            X_tr_scaled = scaler.transform(train_X)
            X_ev_scaled = scaler.transform(eval_X)
            explainer = shap.LinearExplainer(ridge, X_tr_scaled)
            shap_vals = np.asarray(explainer.shap_values(X_ev_scaled), dtype=float)
            base_val = float(
                np.mean(explainer.expected_value)
                if np.ndim(explainer.expected_value) > 0
                else explainer.expected_value
            )
            method = "shap.LinearExplainer"
        else:
            raise ValueError("Unsupported SHAP family")

        if shap_vals.ndim == 3:
            shap_vals = shap_vals[:, :, 0]

        mean_abs = np.mean(np.abs(shap_vals), axis=0)
        mean_signed = np.mean(shap_vals, axis=0)
        total_imp = float(np.sum(mean_abs)) or 1.0

        global_rows: List[Dict[str, Any]] = []
        for idx, fname in enumerate(feat_names):
            meta = _CATALOG_BY_NAME.get(fname, {})
            val = float(mean_abs[idx])
            signed_val = float(mean_signed[idx])
            share = round((val / total_imp) * 100.0, 2)
            global_rows.append(
                {
                    "feature": fname,
                    "category": meta.get("category", "Feature"),
                    "definition": meta.get("definition", fname),
                    "min_lag": meta.get("min_lag", "1M"),
                    "mean_abs_shap": round(val, 2),
                    "mean_signed_shap": round(signed_val, 2),
                    "avg_directional_impact": round(signed_val, 2),
                    "importance_share_pct": share,
                    "share_pct": share,
                    "direction": "positive" if signed_val >= 0 else "negative",
                }
            )
        global_rows.sort(key=lambda r: r["mean_abs_shap"], reverse=True)

        local_rows: List[Dict[str, Any]] = []
        for h_idx, m_str in enumerate(future_months):
            row_shap = shap_vals[h_idx]
            pred_val = float(forecast_out.point_forecast[h_idx])
            contribs = []
            for f_i, fname in enumerate(feat_names):
                sv = float(row_shap[f_i])
                if math.isfinite(sv):
                    contribs.append(
                        {
                            "feature": fname,
                            "feature_value": round(float(eval_X[h_idx, f_i]), 3),
                            "shap_impact": round(sv, 2),
                            "direction": "positive" if sv >= 0 else "negative",
                        }
                    )
            contribs.sort(key=lambda x: abs(x["shap_impact"]), reverse=True)
            local_rows.append(
                {
                    "month": m_str,
                    "horizon_step": h_idx + 1,
                    "base_value": round(base_val, 2),
                    "predicted_value": round(pred_val, 2),
                    "top_drivers": contribs[:6],
                }
            )

        plain_reasons = _synthesize_plain_english_reasons(
            local_rows[0]["top_drivers"] if local_rows else [],
            global_rows,
        )

        return {
            "model_name": forecast_out.model_name,
            "model_family": forecast_out.model_family,
            "explainability_supported": True,
            "method": method,
            "base_value": round(base_val, 2),
            "plain_english_reasons": plain_reasons,
            "global_importance": global_rows[:12],
            "local_explanations": local_rows,
        }
    except Exception as exc:
        return {
            "model_name": forecast_out.model_name,
            "model_family": forecast_out.model_family,
            "explainability_supported": False,
            "method": "shap_error",
            "message": f"SHAP attribution skipped cleanly: {exc}",
            "plain_english_reasons": [],
            "global_importance": [],
            "local_explanations": [],
        }
