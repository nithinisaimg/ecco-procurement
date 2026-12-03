"""
Comprehensive Time-Series Forecast Evaluation Metrics & Uncertainty Scoring

Includes:
- Point metrics: MAE, RMSE, WAPE, zero-safe MAPE, sMAPE, MASE, Forecast Bias %
- Interval metrics: PICP (80% / 95% coverage), Winkler Interval Score
- Horizon-wise breakdown (H=1..k)
- Walk-forward stability statistics across rolling folds
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

import numpy as np


def _clean_float(val: float, decimals: int = 4) -> Optional[float]:
    if val is None or not math.isfinite(float(val)):
        return None
    return round(float(val), decimals)


def compute_forecast_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    *,
    train_series: Optional[np.ndarray] = None,
    seasonal_period: int = 12,
    lower_80: Optional[np.ndarray] = None,
    upper_80: Optional[np.ndarray] = None,
    lower_95: Optional[np.ndarray] = None,
    upper_95: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    yt = np.asarray(y_true, dtype=float)
    yp = np.asarray(y_pred, dtype=float)
    if len(yt) == 0 or len(yt) != len(yp):
        raise ValueError("y_true and y_pred must be non-empty arrays of identical length.")

    err = yp - yt
    abs_err = np.abs(err)

    mae = float(np.mean(abs_err))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    sum_abs_actual = float(np.sum(np.abs(yt)))
    wape_pct = (float(np.sum(abs_err)) / sum_abs_actual * 100.0) if sum_abs_actual > 0 else 0.0

    # Zero-safe MAPE: compute only on strictly positive actuals and report excluded count
    nonzero_mask = np.abs(yt) > 1e-6
    zero_count = int(len(yt) - np.sum(nonzero_mask))
    if np.any(nonzero_mask):
        mape_nonzero_pct = float(
            np.mean(abs_err[nonzero_mask] / np.abs(yt[nonzero_mask])) * 100.0
        )
    else:
        mape_nonzero_pct = None

    # Symmetric MAPE safely handles zeros cleanly
    smape_denom = np.abs(yt) + np.abs(yp)
    smape_vals = np.where(smape_denom > 1e-9, (2.0 * abs_err / smape_denom) * 100.0, 0.0)
    smape_pct = float(np.mean(smape_vals))

    # Signed Forecast Bias % (+ indicates over-forecast, - indicates under-forecast)
    bias_pct = (float(np.sum(err)) / sum_abs_actual * 100.0) if sum_abs_actual > 0 else 0.0

    # MASE scaled against in-sample seasonal naive (or non-seasonal lag-1 if < m+1 points)
    mase: Optional[float] = None
    if train_series is not None and len(train_series) >= 3:
        tr = np.asarray(train_series, dtype=float)
        lag = seasonal_period if len(tr) > seasonal_period else 1
        naive_errs = np.abs(tr[lag:] - tr[:-lag])
        scale = float(np.mean(naive_errs)) if len(naive_errs) > 0 else 0.0
        if scale > 1e-9:
            mase = mae / scale

    out: Dict[str, Any] = {
        "n_obs": int(len(yt)),
        "MAE": _clean_float(mae, 4),
        "RMSE": _clean_float(rmse, 4),
        "WAPE_pct": _clean_float(wape_pct, 4),
        "MAPE_nonzero_pct": _clean_float(mape_nonzero_pct, 4) if mape_nonzero_pct is not None else None,
        "sMAPE_pct": _clean_float(smape_pct, 4),
        "MASE": _clean_float(mase, 4) if mase is not None else None,
        "bias_pct": _clean_float(bias_pct, 4),
        "zero_actuals_excluded_from_mape": zero_count,
    }

    # Prediction interval coverage & Winkler sharpness score
    if lower_80 is not None and upper_80 is not None:
        l80 = np.asarray(lower_80, dtype=float)
        u80 = np.asarray(upper_80, dtype=float)
        inside_80 = (yt >= l80) & (yt <= u80)
        picp_80 = float(np.mean(inside_80) * 100.0)
        alpha = 0.20
        width_80 = u80 - l80
        penalty = np.where(
            yt < l80,
            (2.0 / alpha) * (l80 - yt),
            np.where(yt > u80, (2.0 / alpha) * (yt - u80), 0.0),
        )
        winkler_80 = float(np.mean(width_80 + penalty))
        out["PICP_80_pct"] = _clean_float(picp_80, 2)
        out["Winkler_80"] = _clean_float(winkler_80, 2)
    else:
        out["PICP_80_pct"] = None
        out["Winkler_80"] = None

    if lower_95 is not None and upper_95 is not None:
        l95 = np.asarray(lower_95, dtype=float)
        u95 = np.asarray(upper_95, dtype=float)
        out["PICP_95_pct"] = _clean_float(float(np.mean((yt >= l95) & (yt <= u95)) * 100.0), 2)
    else:
        out["PICP_95_pct"] = None

    return out


def compute_horizon_breakdown(
    months: List[str],
    y_true: np.ndarray,
    y_pred: np.ndarray,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for h_idx, (m, yt, yp) in enumerate(zip(months, y_true, y_pred), start=1):
        yt_f = float(yt)
        yp_f = float(yp)
        err = yp_f - yt_f
        wape_h = (abs(err) / abs(yt_f) * 100.0) if abs(yt_f) > 1e-6 else None
        rows.append(
            {
                "horizon_step": h_idx,
                "month": m,
                "actual": round(yt_f, 2),
                "predicted": round(yp_f, 2),
                "abs_error": round(abs(err), 2),
                "signed_error": round(err, 2),
                "pct_error": round(wape_h, 2) if wape_h is not None else None,
            }
        )
    return rows


def summarize_walk_forward_folds(
    fold_metrics: List[Dict[str, Any]],
) -> Dict[str, Any]:
    if not fold_metrics:
        return {}
    wapes = [float(f["WAPE_pct"]) for f in fold_metrics if f.get("WAPE_pct") is not None]
    maes = [float(f["MAE"]) for f in fold_metrics if f.get("MAE") is not None]
    rmses = [float(f["RMSE"]) for f in fold_metrics if f.get("RMSE") is not None]
    mases = [float(f["MASE"]) for f in fold_metrics if f.get("MASE") is not None]
    biases = [float(f["bias_pct"]) for f in fold_metrics if f.get("bias_pct") is not None]
    cov80s = [float(f["PICP_80_pct"]) for f in fold_metrics if f.get("PICP_80_pct") is not None]

    mean_wape = float(np.mean(wapes)) if wapes else 0.0
    std_wape = float(np.std(wapes)) if len(wapes) > 1 else 0.0
    stability_cv = (std_wape / mean_wape * 100.0) if mean_wape > 0 else 0.0

    return {
        "folds_evaluated": len(fold_metrics),
        "MAE": _clean_float(float(np.mean(maes)), 4) if maes else None,
        "RMSE": _clean_float(float(np.mean(rmses)), 4) if rmses else None,
        "WAPE_pct": _clean_float(mean_wape, 4),
        "WAPE_std_pct": _clean_float(std_wape, 4),
        "WAPE_min_pct": _clean_float(min(wapes), 4) if wapes else None,
        "WAPE_max_pct": _clean_float(max(wapes), 4) if wapes else None,
        "stability_cv_pct": _clean_float(stability_cv, 2),
        "MASE": _clean_float(float(np.mean(mases)), 4) if mases else None,
        "bias_pct": _clean_float(float(np.mean(biases)), 4) if biases else None,
        "PICP_80_pct": _clean_float(float(np.mean(cov80s)), 2) if cov80s else None,
    }
