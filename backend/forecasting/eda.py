"""
ECCO Procurement Intelligence — Time-Series Exploratory Data Analysis (Forecasting EDA)

Provides rigorous statistical diagnostics for any task (`demand_qty`, `procurement_qty`,
`procurement_spend`, `commodity_price`) and entity (`portfolio`, SKU ID, commodity key):
- Missing coverage & panel gaps
- Distribution summary & IQR / Modified-Z outlier flagging
- Syntetos-Boylan demand intermittency classification (ADI, CV^2)
- Stationarity tests: Augmented Dickey-Fuller (ADF) & KPSS
- Autocorrelation (ACF) & Partial Autocorrelation (PACF) across lags
- STL Seasonal Decomposition (trend, seasonal, residual, strength scores)
- Honest Forecast Readiness scorecard & recommended model families
"""

from __future__ import annotations

import math
import warnings
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from statsmodels.tsa.seasonal import STL, seasonal_decompose
from statsmodels.tsa.stattools import acf, adfuller, kpss, pacf

from .features import classify_syntetos_boylan, load_monthly_series


def _safe_round(val: float, dec: int = 4) -> float | None:
    if val is None or not math.isfinite(float(val)):
        return None
    return round(float(val), dec)


def run_forecasting_eda(
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
) -> Dict[str, Any]:
    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty or len(panel) < 6:
        return {
            "task_name": task_name,
            "entity_key": entity_key,
            "available": False,
            "reason": "Insufficient monthly history (fewer than 6 observations) for statistical EDA.",
        }

    months = panel["month"].astype(str).tolist()
    y = panel["y"].astype(float).values
    n = len(y)

    # 1. Coverage & Missing Values Check (including contiguous date range gap check)
    dt_index = pd.to_datetime(panel["month"])
    expected_span = len(pd.date_range(dt_index.min(), dt_index.max(), freq="MS"))
    missing_calendar_months = max(0, expected_span - n)
    zero_months = int(np.sum(y <= 0))

    # 2. Distribution Statistics
    mean_v = float(np.mean(y))
    std_v = float(np.std(y, ddof=1)) if n > 1 else 0.0
    q25, med_v, q75 = [float(x) for x in np.percentile(y, [25, 50, 75])]
    iqr = q75 - q25
    cv = (std_v / mean_v) if mean_v > 0 else 0.0

    # 3. Outliers (Tukey IQR 1.5x & Modified Z-score > 3.5)
    iqr_low = q25 - 1.5 * iqr
    iqr_high = q75 + 1.5 * iqr
    mad = float(np.median(np.abs(y - med_v)))
    outliers: List[Dict[str, Any]] = []
    for idx, val in enumerate(y):
        mod_z = (0.6745 * (val - med_v) / mad) if mad > 1e-9 else 0.0
        is_iqr = bool(iqr > 0 and (val < iqr_low or val > iqr_high))
        is_modz = bool(abs(mod_z) > 3.5)
        if is_iqr or is_modz:
            outliers.append(
                {
                    "month": months[idx],
                    "value": round(float(val), 2),
                    "modified_z": round(float(mod_z), 2),
                    "method": "IQR + ModZ" if (is_iqr and is_modz) else ("IQR" if is_iqr else "ModZ"),
                }
            )

    # 4. Syntetos-Boylan Demand Intermittency Classification
    sb_class = classify_syntetos_boylan(y)

    # 5. Stationarity Tests (ADF & KPSS)
    adf_result: Dict[str, Any] = {"available": False}
    kpss_result: Dict[str, Any] = {"available": False}
    if n >= 12 and np.std(y) > 1e-9:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                adf_stat, adf_p, adf_lags, _, crit, _ = adfuller(y, autolag="AIC")
                adf_result = {
                    "available": True,
                    "statistic": _safe_round(adf_stat, 4),
                    "p_value": _safe_round(adf_p, 4),
                    "lags_used": int(adf_lags),
                    "critical_5pct": _safe_round(crit.get("5%"), 4),
                    "is_stationary": bool(adf_p < 0.05),
                    "interpretation": (
                        "Reject unit root (stationary at 5%)"
                        if adf_p < 0.05
                        else "Fail to reject unit root (non-stationary trend/drift)"
                    ),
                }
        except Exception as exc:
            adf_result = {"available": False, "error": str(exc)}

        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                kpss_stat, kpss_p, kpss_lags, k_crit = kpss(y, regression="ct", nlags="auto")
                kpss_result = {
                    "available": True,
                    "statistic": _safe_round(kpss_stat, 4),
                    "p_value": _safe_round(kpss_p, 4),
                    "lags_used": int(kpss_lags),
                    "critical_5pct": _safe_round(k_crit.get("5%"), 4),
                    "is_trend_stationary": bool(kpss_p >= 0.05),
                    "interpretation": (
                        "Consistent with trend stationarity (p >= 0.05)"
                        if kpss_p >= 0.05
                        else "Reject trend stationarity (stochastic trend/structural shift)"
                    ),
                }
        except Exception as exc:
            kpss_result = {"available": False, "error": str(exc)}

    # 6. ACF & PACF Lags
    max_lag = min(24, max(2, (n // 2) - 2))
    conf_bound = round(1.96 / math.sqrt(n), 4)
    acf_pacf_rows: List[Dict[str, Any]] = []
    significant_lags: List[int] = []
    if max_lag >= 2 and np.std(y) > 1e-9:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                acf_vals = acf(y, nlags=max_lag, fft=False)
                pacf_vals = pacf(y, nlags=max_lag, method="ywm")
            for lag in range(1, max_lag + 1):
                av = float(acf_vals[lag]) if math.isfinite(acf_vals[lag]) else 0.0
                pv = float(pacf_vals[lag]) if math.isfinite(pacf_vals[lag]) else 0.0
                is_sig = abs(av) > conf_bound or abs(pv) > conf_bound
                if is_sig:
                    significant_lags.append(lag)
                acf_pacf_rows.append(
                    {
                        "lag": lag,
                        "acf": round(av, 4),
                        "pacf": round(pv, 4),
                        "significant": is_sig,
                        "conf_bound": conf_bound,
                    }
                )
        except Exception:
            pass

    # 7. Seasonal Decomposition & Trend Strength
    decomp_rows: List[Dict[str, Any]] = []
    trend_strength = 0.0
    seasonal_strength = 0.0
    noise_ratio = 1.0
    slope_per_month = 0.0

    if n > 1:
        x_t = np.arange(n, dtype=float)
        slope_per_month = float(np.polyfit(x_t, y, 1)[0])

    if n >= 24 and np.std(y) > 1e-9:
        try:
            stl = STL(pd.Series(y), period=12, robust=True).fit()
            tr = np.asarray(stl.trend, dtype=float)
            se = np.asarray(stl.seasonal, dtype=float)
            re = np.asarray(stl.resid, dtype=float)
        except Exception:
            sd = seasonal_decompose(pd.Series(y), model="additive", period=12, extrapolate_trend="freq")
            tr = np.asarray(sd.trend, dtype=float)
            se = np.asarray(sd.seasonal, dtype=float)
            re = np.asarray(sd.resid, dtype=float)

        var_tr_re = float(np.var(tr + re))
        var_se_re = float(np.var(se + re))
        var_re = float(np.var(re))
        var_y = float(np.var(y))
        trend_strength = max(0.0, 1.0 - (var_re / var_tr_re)) if var_tr_re > 1e-9 else 0.0
        seasonal_strength = max(0.0, 1.0 - (var_re / var_se_re)) if var_se_re > 1e-9 else 0.0
        noise_ratio = (var_re / var_y) if var_y > 1e-9 else 1.0

        for idx in range(n):
            decomp_rows.append(
                {
                    "month": months[idx],
                    "observed": round(float(y[idx]), 2),
                    "trend": round(float(tr[idx]), 2),
                    "seasonal": round(float(se[idx]), 2),
                    "residual": round(float(re[idx]), 2),
                }
            )
    else:
        for idx in range(n):
            decomp_rows.append(
                {
                    "month": months[idx],
                    "observed": round(float(y[idx]), 2),
                    "trend": round(float(pd.Series(y).rolling(3, min_periods=1).mean().iloc[idx]), 2),
                    "seasonal": 0.0,
                    "residual": 0.0,
                }
            )

    # 8. Forecast Readiness Assessment (no inflated scores; rule-based criteria)
    score = 0
    readiness_notes: List[str] = []
    if n >= 60:
        score += 35
        readiness_notes.append(f"Long history ({n} months supports full 12M multi-fold walk-forward evaluation).")
    elif n >= 36:
        score += 25
        readiness_notes.append(f"Moderate history ({n} months supports rolling cross-validation).")
    elif n >= 18:
        score += 15
        readiness_notes.append(f"Short history ({n} months restricts seasonal lag depth).")
    else:
        readiness_notes.append(f"Minimal history ({n} months; naive/SES baselines preferred over deep lags).")

    if missing_calendar_months == 0:
        score += 20
    else:
        readiness_notes.append(f"{missing_calendar_months} calendar month gaps exist in timeline.")

    if sb_class["regime"] == "Smooth":
        score += 25
        recommended_models = ["SARIMAX / SARIMA", "LightGBM / XGBoost / Ridge", "Holt-Winters"]
    elif sb_class["regime"] == "Erratic":
        score += 15
        recommended_models = ["LightGBM / XGBoost / Random Forest", "SARIMAX", "Holt-Winters"]
        readiness_notes.append(f"Elevated variance (CV^2={sb_class['cv2']}) favors regularized GBDT & exogenous macro drivers.")
    elif sb_class["regime"] in {"Intermittent", "Lumpy"}:
        score += 10
        recommended_models = ["TSB", "SBA", "Croston", "Zero-Inflated / Regularized Tree Models"]
        readiness_notes.append(
            f"Intermittent demand detected ({sb_class['zero_pct']}% zeros, ADI={sb_class['adi']}); use Croston/SBA/TSB rather than additive Holt-Winters."
        )
    else:
        recommended_models = ["Inactive / Insufficient Activity"]

    if seasonal_strength >= 0.4 or 12 in significant_lags:
        score += 20
        readiness_notes.append(f"Clear annual seasonality detected (seasonal strength={seasonal_strength:.2f}).")
    elif trend_strength >= 0.4:
        score += 15
        readiness_notes.append(f"Strong trend component detected (trend strength={trend_strength:.2f}).")
    else:
        score += 5

    score = min(100, score)
    tier = "High" if score >= 75 else ("Moderate" if score >= 50 else "Low")

    return {
        "task_name": task_name,
        "entity_key": entity_key,
        "available": True,
        "coverage": {
            "start_month": months[0],
            "end_month": months[-1],
            "observed_months": n,
            "expected_calendar_months": expected_span,
            "missing_calendar_months": missing_calendar_months,
            "zero_value_months": zero_months,
            "nonzero_pct": round((1.0 - zero_months / n) * 100.0, 2),
        },
        "distribution": {
            "mean": _safe_round(mean_v, 2),
            "std": _safe_round(std_v, 2),
            "cv": _safe_round(cv, 4),
            "min": _safe_round(float(np.min(y)), 2),
            "p25": _safe_round(q25, 2),
            "median": _safe_round(med_v, 2),
            "p75": _safe_round(q75, 2),
            "max": _safe_round(float(np.max(y)), 2),
            "iqr": _safe_round(iqr, 2),
        },
        "demand_classification": sb_class,
        "outliers": {
            "count": len(outliers),
            "items": outliers[:20],
        },
        "stationarity": {
            "adf": adf_result,
            "kpss": kpss_result,
        },
        "autocorrelation": {
            "confidence_bound_95": conf_bound,
            "significant_lags": significant_lags[:12],
            "lags": acf_pacf_rows,
        },
        "decomposition": {
            "trend_strength": round(trend_strength, 4),
            "seasonal_strength": round(seasonal_strength, 4),
            "noise_to_variance_ratio": round(noise_ratio, 4),
            "linear_trend_slope_per_month": round(slope_per_month, 3),
            "series": decomp_rows,
        },
        "forecast_readiness": {
            "score": score,
            "tier": tier,
            "recommended_models": recommended_models,
            "notes": readiness_notes,
        },
    }
