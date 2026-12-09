# ECCO Procurement Intelligence — Forecasting Model Validation & Decision Metrics Guide

This document explains **how model validation works on the Forecasting page (`/forecasts`)**, how candidate models are selected and tested without data leakage, and **exactly which metrics decide the winning model and production promotion**.

---

## 1. End-to-End Validation Workflow on the Forecasting Page

When you open **Forecasting** (or switch SKUs, Commodities, or upload a CSV/Excel file), the frontend (`src/features/forecasts/ForecastsView.tsx`) delegates validation to the backend (`GET /api/v1/forecasting/evaluate` for ECCO PostgreSQL series, or `POST /api/v1/forecasting/datasets/analyze` for uploaded datasets).

```mermaid
flowchart TD
    A["1. Load Historical Monthly Series (ECCO PostgreSQL or Uploaded CSV/XLSX)"] --> B{"2. Check Minimum History"}
    B -- "ECCO < 24M or Upload < 12M" --> STOP["Disable Forecasting Safely (Show Readiness Notice)"]
    B -- "Sufficient History" --> C["3. Syntetos-Boylan Demand Regime Check (ADI & CV^2)"]
    C --> D["4. Select Eligible Candidate Models (Continuous vs Intermittent/Lumpy; non-seasonal only if 12-23M)"]
    D --> E["5A. Chronological Holdout Split (ECCO: 2020-01..2025-09 Train / 2025-10..2026-09 Test; Upload: last 3..H months)"]
    D --> F["5B. Expanding-Window Walk-Forward CV (3-4 rolling folds of 6M horizon on ECCO series)"]
    E --> G["6. Score Every Model (WAPE, RMSE, MAE, MASE, Bias, sMAPE, MAPE, PICP 80/95, Winkler 80)"]
    F --> G
    G --> H["7. Rank Ascending by (WAPE_pct, RMSE tie-breaker)"]
    H --> I["Rank #1 becomes Auto-Selected Champion on Forecasting Page"]
    I --> J{"Optional: Formal MLOps Champion Promotion?"}
    J -- "Passes MASE < 1.25, |Bias| <= 25%, & WAPE improvement" --> PROM["Promoted to Production Champion (mlops.model_registry)"]
    J -- "Fails guardrail" --> REJ["Rejected by Promotion Gate (Incumbent stays safe)"]
```

---

## 2. How Candidate Models Are Chosen for Each Dataset

### A. Demand Regime Classification (`backend/forecasting/features.py`)
Before fitting any model, `classify_syntetos_boylan()` measures how regular or sporadic the series is:

$$\text{ADI} = \frac{\text{Total Periods}}{\text{Non-Zero Periods}}, \qquad \text{CV}^2 = \left(\frac{\sigma_{\text{non-zero}}}{\mu_{\text{non-zero}}}\right)^2$$

| Regime | Threshold Rule | Candidate Selection Strategy |
|---|---|---|
| **Smooth** | `ADI < 1.32` and `CV^2 < 0.49` | All 12 continuous statistical, ML & CPU neural models (`DEFAULT_PORTFOLIO_MODELS`) |
| **Erratic** | `ADI < 1.32` and `CV^2 >= 0.49` | Same 12 continuous statistical, ML & CPU neural models |
| **Intermittent** | `ADI >= 1.32` and `CV^2 < 0.49` | Prioritizes specialized sparse models (`sba`, `tsb`, `croston`) + SES, Seasonal Naive, MA-3, Holt-Winters, Ridge, RF, XGBoost, LightGBM |
| **Lumpy** | `ADI >= 1.32` and `CV^2 >= 0.49` | Same intermittent + tree/linear ensemble candidate pool |
| **Inactive** | Zero non-zero months | Cannot build active demand forecast |

### B. Full 15-Model CPU Candidate Pool (`backend/forecasting/models.py`)
- **Statistical (`7`)**: `holt_winters`, `seasonal_naive`, `moving_average_3`, `simple_exp_smoothing`, `arima`, `sarima`, `sarimax` (uses lagged commodity & FX drivers)
- **Intermittent Demand (`3`)**: `croston`, `sba` (Syntetos-Boylan Approximation), `tsb` (Teunter-Syntetos-Babai)
- **Supervised ML (`4`, SHAP-enabled)**: `ridge_regression`, `random_forest`, `xgboost`, `lightgbm` (tuned chronologically with `TimeSeriesSplit`)
- **CPU Neural Benchmark (`1`)**: `mlp_autoregressor` (`MLPRegressor`)

### C. History Length Constraints for Uploaded Datasets (`backend/forecasting/custom_dataset.py`)
- **`< 12` monthly points**: Forecasting disabled cleanly (`can_forecast = false`).
- **`12–23` monthly points**: Runs non-seasonal & intermittent models only (`simple_exp_smoothing`, `moving_average_3`, `arima`, `croston`, `sba`, `tsb`, `ridge_regression`). 12-month seasonal models (`holt_winters`, `seasonal_naive`, `sarima`, `sarimax`) are skipped because `< 24` months cannot validate annual seasonality reliably.
- **`>= 24` monthly points**: Unlocks full seasonal and tree-based ML models, then refits the winning model on **100% of available history** to project future months beyond the last observed date.

---

## 3. Out-of-Sample Testing & Leakage Prevention

1. **Strict Chronological Holdout Split (`backend/forecasting/evaluation.py`)**:
   - **ECCO datasets**: Uses fixed holdout start `2025-10-01` (Train: `2020-01..2025-09`, Holdout: `2025-10..2026-09`) whenever `2025-10-01` appears at index `>= 18`; otherwise reserves the last `min(12, len // 4)` months.
   - **Uploaded CSV/XLSX datasets**: Reserves the last `min(horizon_months, max(3, n_months // 4))` months as out-of-sample holdout.
   - **Zero Future Leakage (`backend/forecasting/features.py`)**: Every autoregressive lag (`lag_1..lag_12`), rolling stat (`shift(1).rolling(w)`), EWMA, and exogenous driver (`comm_index_lag1`, `fx_eur_usd_lag1`, `vendor_otif_lag1`) strictly uses observations prior to `t`. Multi-step forecasts feed predictions recursively without peeking at holdout actuals.

2. **Expanding-Window Walk-Forward Cross-Validation (`backend/forecasting/evaluation.py`)**:
   - Evaluates multiple rolling origins starting after `min_train_obs = max(24, len(panel) // 2)` with horizon `h_wf = min(walk_forward_horizon, max(3, (len(panel) - min_train_obs) // 2))` (default API query: `3` folds of `6M`, configurable `2..5` folds and `3..12M`) stepping by `max(2, h_wf // 2)`.
   - Verifies whether a candidate's accuracy holds across different time periods rather than getting lucky on a single split.

3. **Exploratory Preview Isolation ("Try a Model")**:
   - Selecting an un-evaluated model under **Try Extra Model** calls `POST /api/v1/forecasting/preview`, which returns `preview_only: true`, `validated: false`, `alters_champion: false`.
   - Clicking **Validate & Add to Comparison** explicitly evaluates it via `/evaluate` and merges it into the formal ranked table.

---

## 4. Which Metrics Decide Which Model Is Validated & Winner?

### Primary Ranking Decision Rule (Leaderboard & Auto-Selection)
In both `evaluate_task_and_entity()` (`backend/forecasting/evaluation.py`), `analyze_uploaded_dataset()` (`backend/forecasting/custom_dataset.py`), and frontend merges (`src/features/forecasts/ForecastsView.tsx`), models are ranked by **two ordered keys**:

1. **Primary Decision Metric — Lowest Holdout `WAPE_pct`** (Weighted Absolute Percentage Error). Models with missing/non-finite WAPE fall to the bottom (`9999.0`).
2. **Tie-Breaker Metric — Lowest Holdout `RMSE`** (Root Mean Squared Error, fallback `9e18`).

- **Rank `#1`** from this sort becomes the **Auto-Selected Model** displayed across the Forecasting KPI cards, chart, and monthly summary table when **Primary Model** is set to **Automatic Best**.
- **Walk-Forward Leaderboard (`walk_forward_ranking`)** sorts candidates independently by lowest mean cross-fold **`WAPE_pct`**.

---

### Secondary Governance Gate (Production Champion Promotion)
Winning #1 on holdout WAPE does **not** blindly overwrite the production Champion in `mlops.model_registry`. In `backend/forecasting/mlops.py` (`_evaluate_promotion_gate` & `promote_candidate`), promotion requires **all** quantitative guardrails to pass:

| Guardrail Rule | Required Condition | Purpose |
|---|---|---|
| **Valid Error** | `WAPE_pct` is present and finite | Blocks diverged/NaN models |
| **Naive Benchmark Beat (`MASE`)** | `MASE < 1.25` (if computable) | Rejects models significantly worse than an in-sample seasonal naive baseline |
| **Bias Bound** | `abs(bias_pct) <= 25.0%` | Prevents severe systematic over-ordering or under-ordering |
| **Improvement Margin vs Incumbent** | New challenger must satisfy `new_WAPE < incumbent_WAPE - 0.05` (or same model within `±0.5%` on revalidation) | Prevents churn from negligible 0.01% noise differences |

*(In manual MLOps promotion UI, operators receive a guardrail warning and must explicitly confirm `allow_override=True` to bypass `MASE >= 1.25` or `|bias| > 25%`.)*

---

### UI Reliability Badge Thresholds (`src/features/forecasts/ForecastsView.tsx`)
For the active selected model on `/forecasts`, `reliabilityBadge()` assigns the badge shown in the **Forecast Accuracy** KPI card (`Accuracy % = max(0, 100 - WAPE_pct)`):

| Badge | Condition |
|---|---|
| **High Accuracy** (Green) | `WAPE_pct <= 15%` **and** (`MASE` is null or `MASE < 1.0`) |
| **Reliable** (Blue) | `WAPE_pct <= 30%` **and** (`MASE` is null or `MASE < 1.25`) |
| **Volatile Series** (Orange) | `WAPE_pct > 30%` **or** `MASE >= 1.25` |

---

## 5. Complete Metrics Reference (`backend/forecasting/metrics.py`)

Let $y_t$ be actual demand, $\hat{y}_t$ be predicted demand, $e_t = \hat{y}_t - y_t$, and $n$ be the number of holdout periods:

### A. Point Accuracy & Bias Metrics

| Metric Key | Formula / Computation | What It Measures |
|---|---|---|
| **`WAPE_pct`** *(Primary Winner Key)* | $\frac{\sum \lvert \hat{y}_t - y_t \rvert}{\sum \lvert y_t \rvert} \times 100$ | Overall volume-weighted percentage error across the entire horizon (safe when individual months are zero). |
| **`RMSE`** *(Tie-Breaker Key)* | $\sqrt{\frac{1}{n}\sum (\hat{y}_t - y_t)^2}$ | Penalizes large spike errors heavily in target units. |
| **`MAE`** | $\frac{1}{n}\sum \lvert \hat{y}_t - y_t \rvert$ | Average absolute miss per month in target units. |
| **`MAPE_nonzero_pct`** | Mean of $\frac{\lvert e_t \rvert}{\lvert y_t \rvert} \times 100$ over $\lvert y_t \rvert > 10^{-6}$ | Traditional percentage error computed **only** on non-zero months (`zero_actuals_excluded_from_mape` is reported explicitly). |
| **`sMAPE_pct`** | $\frac{1}{n}\sum \frac{2\lvert \hat{y}_t - y_t \rvert}{\lvert y_t \rvert + \lvert \hat{y}_t \rvert} \times 100$ | Zero-safe symmetric percentage error bounded between 0% and 200%. |
| **`MASE`** *(Promotion Guardrail)* | $\frac{\text{MAE}}{\frac{1}{N - L}\sum_{i=L+1}^{N} \lvert y_i^{\text{train}} - y_{i-L}^{\text{train}} \rvert}$ | Scale-free error relative to in-sample naive baseline (`L = 12` if train length `> 12`, else `L = 1`). `< 1.0` beats naive; `>= 1.25` triggers promotion block. |
| **`bias_pct`** *(Promotion Guardrail)* | $\frac{\sum (\hat{y}_t - y_t)}{\sum \lvert y_t \rvert} \times 100$ | Signed drift direction (`+` = over-forecasting / excess inventory risk, `-` = under-forecasting / stockout risk). `> \|25%\|` triggers promotion block. |

### B. Uncertainty Interval & Stability Metrics

| Metric Key | Formula / Computation | What It Measures |
|---|---|---|
| **`PICP_80_pct`** | $\% \text{ of actuals inside } [L_{80}, U_{80}]$ | Empirical calibration of the 80% confidence band (ideal target $\approx 80\%$). |
| **`PICP_95_pct`** | $\% \text{ of actuals inside } [L_{95}, U_{95}]$ | Empirical calibration of the 95% confidence band (ideal target $\approx 95\%$). |
| **`Winkler_80`** | $\text{Mean}\!\left((U_{80} - L_{80}) + \frac{2}{0.20}(L_{80}-y_t)\mathbf{1}_{y_t < L_{80}} + \frac{2}{0.20}(y_t-U_{80})\mathbf{1}_{y_t > U_{80}}\right)$ | Rewards narrow intervals while heavily penalizing misses outside the 80% band (lower is better). |
| **`WAPE_std_pct` & `stability_cv_pct`** | Std dev across walk-forward folds; $\frac{\text{WAPE}_{\text{std}}}{\text{WAPE}_{\text{mean}}} \times 100$ | Measures consistency of model accuracy across rolling time windows. |
| **`horizon_metrics` (`H=1..k`)** | Per-month `abs_error`, `signed_error`, `pct_error` | Tracks how error grows from near-term (`M+1`) to long-range (`M+12`). |

---

## 6. Key Source Files
- [evaluation.py](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/backend/forecasting/evaluation.py) — Chronological holdout split, walk-forward CV folds, candidate selection, `(WAPE_pct, RMSE)` ranking, and isolated `/preview`.
- [metrics.py](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/backend/forecasting/metrics.py) — Exact implementations of WAPE, RMSE, MAE, zero-safe MAPE, sMAPE, MASE, Bias, PICP 80/95, Winkler 80, horizon breakdown, and fold summary stats.
- [mlops.py](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/backend/forecasting/mlops.py) — Quantitative Champion promotion gates (`MASE < 1.25`, `|bias| <= 25%`, `0.05%` WAPE gain) and MLflow tracking.
- [features.py](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/backend/forecasting/features.py) — Syntetos-Boylan (`ADI` / `CV^2`) demand regime classification and causal lag/exogenous feature builder.
- [custom_dataset.py](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/backend/forecasting/custom_dataset.py) — Adaptive validation and ranking logic for uploaded CSV/Excel datasets.
- [ForecastsView.tsx](file:///c:/Users/Nithin/Videos/Indium_Internship/Frontends/ecco_1/src/features/forecasts/ForecastsView.tsx) — **Forecasting** page UI, **Advanced Options** model comparison, and reliability badges.
