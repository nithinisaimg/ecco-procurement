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
            global_rows.append(
                {
                    "feature": fname,
                    "category": meta.get("category", "Feature"),
                    "definition": meta.get("definition", fname),
                    "mean_abs_shap": round(val, 2),
                    "share_pct": round((val / total_imp) * 100.0, 2),
                    "avg_directional_impact": round(float(mean_signed[idx]), 2),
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

        return {
            "model_name": forecast_out.model_name,
            "model_family": forecast_out.model_family,
            "explainability_supported": True,
            "method": method,
            "base_value": round(base_val, 2),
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
            "global_importance": [],
            "local_explanations": [],
        }
