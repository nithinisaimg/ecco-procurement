"""
Centralized, Strictly Leakage-Safe Time-Series & Exogenous Feature Engineering

Supports 4 cleanly separated forecasting tasks:
1. `demand_qty`        — Portfolio/SKU monthly ordered PO quantity (`po_qty`)
2. `procurement_qty`   — Portfolio/SKU monthly goods receipt quantity (`gr_qty`)
3. `procurement_spend` — Portfolio/SKU monthly spend in EUR (`order_value_eur`)
4. `commodity_price`   — Commodity price / index benchmark (`commodity_intel` or `synthetic` index)

Strict Causality Rules:
- Every target lag (`lag_1..lag_12`) and rolling stat (`shift(1).rolling(w)`) only
  uses observations strictly `< t`.
- Exogenous drivers (weighted commodity index, EUR/USD FX, vendor OTIF & lead time)
  are shifted cleanly by `>= 1` period (`t - 1` or `t - 3`) so no future information
  at forecast origin leaks into `X[t]`.
- Multi-step recursive forecasting replaces future `lag_k` with prior predicted steps
  while holding unknown future exogenous covariates fixed at origin (`<= T_origin`).
"""

from __future__ import annotations

import math
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from sqlalchemy import text

_SERIES_CACHE_LOCK = threading.Lock()
_SERIES_CACHE: Dict[Tuple[str, str], Tuple[float, pd.DataFrame]] = {}
_SERIES_CACHE_TTL_SECONDS = 300.0

from commodity_intel_models import COMMODITY_INTEL_SCHEMA
from database import engine
from synthetic_models import SYNTHETIC_SCHEMA

VALID_TASKS = {
    "demand_qty": {
        "label": "Demand Quantity (PO Qty)",
        "unit": "units",
        "source": "synthetic",
        "target_col": "po_qty",
    },
    "procurement_qty": {
        "label": "Procurement Quantity (GR Qty)",
        "unit": "units",
        "source": "synthetic",
        "target_col": "gr_qty",
    },
    "procurement_spend": {
        "label": "Procurement Spend (EUR)",
        "unit": "EUR",
        "source": "synthetic",
        "target_col": "order_value_eur",
    },
    "commodity_price": {
        "label": "Commodity Price Benchmark",
        "unit": "index / USD",
        "source": "commodity_intel / synthetic",
        "target_col": "price",
    },
}

FEATURE_CATALOG: List[Dict[str, str]] = [
    {"name": "lag_1", "definition": "Target value at t-1 month", "min_lag": "1M", "category": "Autoregressive"},
    {"name": "lag_2", "definition": "Target value at t-2 months", "min_lag": "2M", "category": "Autoregressive"},
    {"name": "lag_3", "definition": "Target value at t-3 months", "min_lag": "3M", "category": "Autoregressive"},
    {"name": "lag_6", "definition": "Target value at t-6 months", "min_lag": "6M", "category": "Autoregressive"},
    {"name": "lag_12", "definition": "Same month prior year (t-12) seasonality lag", "min_lag": "12M", "category": "Seasonal"},
    {"name": "roll_mean_3", "definition": "Causal 3-month rolling mean ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "roll_std_3", "definition": "Causal 3-month rolling std dev ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "roll_mean_6", "definition": "Causal 6-month rolling mean ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "roll_mean_12", "definition": "Causal 12-month rolling mean ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "roll_std_12", "definition": "Causal 12-month rolling std dev ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "ewma_3", "definition": "Causal exponential weighted mean (span=3) ending at t-1", "min_lag": "1M", "category": "Rolling"},
    {"name": "mom_delta_1", "definition": "Causal momentum lag_1 - lag_2", "min_lag": "1M", "category": "Trend"},
    {"name": "yoy_growth_ratio", "definition": "Causal year-over-year ratio lag_1 / lag_12", "min_lag": "1M", "category": "Seasonal"},
    {"name": "month_sin", "definition": "Harmonic sine encoding sin(2*pi*month/12)", "min_lag": "0M (deterministic)", "category": "Calendar"},
    {"name": "month_cos", "definition": "Harmonic cosine encoding cos(2*pi*month/12)", "min_lag": "0M (deterministic)", "category": "Calendar"},
    {"name": "quarter", "definition": "Calendar quarter (1..4)", "min_lag": "0M (deterministic)", "category": "Calendar"},
    {"name": "time_idx", "definition": "Linear time trend counter (0..N)", "min_lag": "0M (deterministic)", "category": "Trend"},
    {"name": "comm_index_lag1", "definition": "Lagged commodity exposure price index at t-1", "min_lag": "1M", "category": "Macro Commodity"},
    {"name": "fx_eur_usd_lag1", "definition": "Lagged EUR/USD FX rate at t-1", "min_lag": "1M", "category": "Macro FX"},
    {"name": "vendor_otif_lag1", "definition": "Prior-quarter weighted vendor OTIF % (<= t-1)", "min_lag": "1M", "category": "Supplier Performance"},
]

ML_FEATURE_COLUMNS = [f["name"] for f in FEATURE_CATALOG]


_DEDUP_CTE = f"""
    WITH dedup_proc AS (
        SELECT DISTINCT ON (f.vendor_material_id, f.month)
            f.material_id,
            f.plant_id,
            b.vendor_id AS canonical_vendor_id,
            f.month,
            GREATEST(COALESCE(f.po_qty, 0)::float, 0.0) AS po_qty,
            GREATEST(COALESCE(f.gr_qty, 0)::float, 0.0) AS gr_qty,
            GREATEST(COALESCE(f.order_value_eur, 0)::float, 0.0) AS order_value_eur,
            f.is_zero_activity
        FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
        JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
            ON f.vendor_material_id = b.vendor_material_id
        ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
    )
"""


def load_monthly_series(
    task_name: str,
    entity_key: str = "portfolio",
) -> pd.DataFrame:
    """
    Load clean sorted monthly panel (`month`, `y`, `comm_index`, `fx_eur_usd`,
    `vendor_otif`, `active_vendor_count`, `material_group`) for the requested task & entity.
    """
    if task_name not in VALID_TASKS:
        raise ValueError(f"Unsupported task `{task_name}`. Valid: {sorted(VALID_TASKS)}")

    now_mono = time.monotonic()
    cache_k = (task_name, entity_key)
    with _SERIES_CACHE_LOCK:
        hit = _SERIES_CACHE.get(cache_k)
        if hit and (now_mono - hit[0]) < _SERIES_CACHE_TTL_SECONDS:
            return hit[1].copy()

    def _store_and_return(df_out: pd.DataFrame) -> pd.DataFrame:
        with _SERIES_CACHE_LOCK:
            _SERIES_CACHE[cache_k] = (time.monotonic(), df_out)
        return df_out.copy()

    with engine.connect() as conn:
        if task_name == "commodity_price":
            # Supports both live external `commodity_intel.commodity_prices` (wb_*, fred_*, anrpc_*)
            # and synthetic `synthetic.fact_commodity_monthly` (CMD01..CMD13)
            if entity_key.startswith("CMD"):
                df = pd.read_sql(
                    text(f"""
                        SELECT
                            to_char(fc.month, 'YYYY-MM-DD') AS month,
                            fc.index_price::float AS y,
                            COALESCE(fx.units_per_eur, 1.15)::float AS fx_eur_usd
                        FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
                        LEFT JOIN "{SYNTHETIC_SCHEMA}".fact_fx_monthly fx
                            ON fc.month = fx.month AND fx.from_currency='EUR' AND fx.to_currency='USD'
                        WHERE fc.commodity_id = :cid AND fc.index_price IS NOT NULL
                        ORDER BY fc.month ASC
                    """),
                    conn,
                    params={"cid": entity_key},
                )
                if not df.empty:
                    df["comm_index"] = df["y"]
                    df["vendor_otif"] = 90.0
                return _store_and_return(df)
            else:
                ckey = "wb_energy_index" if entity_key == "portfolio" else entity_key
                df = pd.read_sql(
                    text(f"""
                        SELECT DISTINCT ON (date_trunc('month', observation_date))
                            to_char(date_trunc('month', observation_date)::date, 'YYYY-MM-DD') AS month,
                            normalized_value::float AS y
                        FROM "{COMMODITY_INTEL_SCHEMA}".commodity_prices
                        WHERE commodity_key = :ckey
                        ORDER BY date_trunc('month', observation_date), observation_date DESC
                    """),
                    conn,
                    params={"ckey": ckey},
                )
                if not df.empty:
                    # Also load global Energy benchmark as upstream macro covariate if different series
                    crude_df = pd.read_sql(
                        text(f"""
                            SELECT DISTINCT ON (date_trunc('month', observation_date))
                                to_char(date_trunc('month', observation_date)::date, 'YYYY-MM-DD') AS month,
                                normalized_value::float AS comm_index
                            FROM "{COMMODITY_INTEL_SCHEMA}".commodity_prices
                            WHERE commodity_key = 'wb_crude_oil_avg'
                            ORDER BY date_trunc('month', observation_date), observation_date DESC
                        """),
                        conn,
                    )
                    df = df.merge(crude_df, on="month", how="left")
                    df["comm_index"] = df["comm_index"].ffill().fillna(df["y"])
                    df["fx_eur_usd"] = 1.10
                    df["vendor_otif"] = 90.0
                return _store_and_return(df)

        target_col = VALID_TASKS[task_name]["target_col"]
        is_sku = entity_key != "portfolio"

        if is_sku:
            params: Dict[str, Any] = {"sku_id": entity_key}
            inner_cte = f"""
                WITH dedup_proc AS (
                    SELECT DISTINCT ON (f.vendor_material_id, f.month)
                        f.material_id,
                        f.plant_id,
                        b.vendor_id AS canonical_vendor_id,
                        f.month,
                        GREATEST(COALESCE(f.po_qty, 0)::float, 0.0) AS po_qty,
                        GREATEST(COALESCE(f.gr_qty, 0)::float, 0.0) AS gr_qty,
                        GREATEST(COALESCE(f.order_value_eur, 0)::float, 0.0) AS order_value_eur,
                        f.is_zero_activity
                    FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                    JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                        ON f.vendor_material_id = b.vendor_material_id
                    WHERE f.material_id = :sku_id
                    ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
                )
            """
            comm_sql = f"""
                SELECT
                    to_char(fc.month, 'YYYY-MM-DD') AS month,
                    SUM(fc.index_price::float * bmc.exposure_weight)
                        / NULLIF(SUM(bmc.exposure_weight), 0) AS comm_index
                FROM "{SYNTHETIC_SCHEMA}".bridge_material_commodity bmc
                JOIN "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
                    ON bmc.commodity_id = fc.commodity_id
                WHERE bmc.material_id = :sku_id AND fc.index_price IS NOT NULL
                GROUP BY fc.month
                ORDER BY fc.month ASC
            """
        else:
            params = {}
            inner_cte = _DEDUP_CTE
            comm_sql = f"""
                SELECT
                    to_char(month, 'YYYY-MM-DD') AS month,
                    AVG(index_price::float) AS comm_index
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly
                WHERE index_price IS NOT NULL
                GROUP BY month
                ORDER BY month ASC
            """

        proc_df = pd.read_sql(
            text(f"""
                {inner_cte}
                SELECT
                    to_char(d.month, 'YYYY-MM-DD') AS month,
                    SUM(d.{target_col})::float AS y,
                    COUNT(DISTINCT d.canonical_vendor_id)::int AS active_vendors
                FROM dedup_proc d
                GROUP BY d.month
                ORDER BY d.month ASC
            """),
            conn,
            params=params,
        )

        # Ensure continuous 81-month calendar axis so lags never skip missing months
        all_months = pd.read_sql(
            text(f'SELECT DISTINCT to_char(month, \'YYYY-MM-DD\') AS month FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly ORDER BY 1'),
            conn,
        )
        panel = all_months.merge(proc_df, on="month", how="left")
        panel["y"] = panel["y"].fillna(0.0).astype(float)
        panel["active_vendors"] = panel["active_vendors"].fillna(0).astype(int)

        comm_df = pd.read_sql(text(comm_sql), conn, params=params)
        fx_df = pd.read_sql(
            text(f"""
                SELECT
                    to_char(month, 'YYYY-MM-DD') AS month,
                    AVG(units_per_eur)::float AS fx_eur_usd
                FROM "{SYNTHETIC_SCHEMA}".fact_fx_monthly
                WHERE from_currency = 'EUR' AND to_currency = 'USD'
                GROUP BY month
                ORDER BY month ASC
            """),
            conn,
        )
        vp_df = pd.read_sql(
            text(f"""
                SELECT
                    to_char(date_trunc('month', quarter_start)::date, 'YYYY-MM-DD') AS month,
                    AVG(on_time_delivery_pct)::float AS vendor_otif
                FROM "{SYNTHETIC_SCHEMA}".fact_vendor_performance_quarterly
                GROUP BY 1
                ORDER BY 1 ASC
            """),
            conn,
        )

        panel = (
            panel.merge(comm_df, on="month", how="left")
            .merge(fx_df, on="month", how="left")
            .merge(vp_df, on="month", how="left")
        )
        panel["comm_index"] = panel["comm_index"].ffill().bfill().fillna(100.0)
        panel["fx_eur_usd"] = panel["fx_eur_usd"].ffill().bfill().fillna(1.10)
        panel["vendor_otif"] = panel["vendor_otif"].ffill().bfill().fillna(90.0)

        # Trim leading dead months prior to first non-zero activity for cleaner SKU lifecycle modeling
        nz = np.flatnonzero(panel["y"].values > 0)
        if len(nz) > 0 and nz[0] > 0:
            panel = panel.iloc[int(nz[0]):].reset_index(drop=True)

        return _store_and_return(panel)


def classify_syntetos_boylan(series: np.ndarray) -> Dict[str, Any]:
    """
    Classify demand cadence cleanly using Syntetos-Boylan thresholds:
    - ADI = average inter-demand interval (periods / non-zero count)
    - CV^2 = squared coefficient of variation of non-zero sizes
      - Smooth: ADI < 1.32 and CV^2 < 0.49
      - Erratic: ADI < 1.32 and CV^2 >= 0.49
      - Intermittent: ADI >= 1.32 and CV^2 < 0.49
      - Lumpy: ADI >= 1.32 and CV^2 >= 0.49
    """
    arr = np.asarray(series, dtype=float)
    nz = arr[arr > 0]
    n_total = len(arr)
    n_nz = len(nz)
    if n_nz == 0:
        return {"regime": "Inactive", "adi": None, "cv2": None, "zero_pct": 100.0}

    adi = float(n_total) / float(n_nz)
    mean_nz = float(np.mean(nz))
    std_nz = float(np.std(nz)) if n_nz > 1 else 0.0
    cv2 = ((std_nz / mean_nz) ** 2) if mean_nz > 0 else 0.0
    zero_pct = (1.0 - (n_nz / n_total)) * 100.0 if n_total > 0 else 0.0

    if adi < 1.32 and cv2 < 0.49:
        regime = "Smooth"
    elif adi < 1.32 and cv2 >= 0.49:
        regime = "Erratic"
    elif adi >= 1.32 and cv2 < 0.49:
        regime = "Intermittent"
    else:
        regime = "Lumpy"

    return {
        "regime": regime,
        "adi": round(adi, 3),
        "cv2": round(cv2, 3),
        "zero_pct": round(zero_pct, 2),
        "nonzero_months": int(n_nz),
        "total_months": int(n_total),
    }


def build_supervised_feature_matrix(
    panel: pd.DataFrame,
) -> Tuple[pd.DataFrame, List[str]]:
    """
    Construct strictly causal feature matrix `X` aligned to target `y` at month `t`.
    All target-derived & external series are lagged >= 1 month cleanly.
    """
    df = panel.copy().reset_index(drop=True)
    dt = pd.to_datetime(df["month"])
    y = df["y"].astype(float)

    df["lag_1"] = y.shift(1)
    df["lag_2"] = y.shift(2)
    df["lag_3"] = y.shift(3)
    df["lag_6"] = y.shift(6)
    df["lag_12"] = y.shift(12)

    s1 = y.shift(1)
    df["roll_mean_3"] = s1.rolling(3, min_periods=1).mean()
    df["roll_std_3"] = s1.rolling(3, min_periods=1).std(ddof=0).fillna(0.0)
    df["roll_mean_6"] = s1.rolling(6, min_periods=1).mean()
    df["roll_mean_12"] = s1.rolling(12, min_periods=1).mean()
    df["roll_std_12"] = s1.rolling(12, min_periods=1).std(ddof=0).fillna(0.0)
    df["ewma_3"] = s1.ewm(span=3, adjust=False).mean()

    df["mom_delta_1"] = df["lag_1"] - df["lag_2"]
    df["yoy_growth_ratio"] = np.where(
        df["lag_12"].abs() > 1e-6,
        df["lag_1"] / df["lag_12"].abs(),
        1.0,
    )

    mo = dt.dt.month.astype(float)
    df["month_sin"] = np.sin(2.0 * math.pi * mo / 12.0)
    df["month_cos"] = np.cos(2.0 * math.pi * mo / 12.0)
    df["quarter"] = dt.dt.quarter.astype(float)
    df["time_idx"] = np.arange(len(df), dtype=float)

    # Strictly causal 1-month lag on external macro drivers
    df["comm_index_lag1"] = df["comm_index"].astype(float).shift(1)
    df["fx_eur_usd_lag1"] = df["fx_eur_usd"].astype(float).shift(1)
    df["vendor_otif_lag1"] = df["vendor_otif"].astype(float).shift(1)

    return df, list(ML_FEATURE_COLUMNS)


def build_step_feature_vector(
    history_y: List[float],
    target_month_str: str,
    time_idx: int,
    origin_exog: Dict[str, float],
) -> np.ndarray:
    """
    Construct a single causal feature row for recursive multi-step forecasting
    from `history_y` (only observed prior to origin + previous predicted steps)
    and frozen origin exogenous covariates.
    """
    arr = np.asarray(history_y, dtype=float)
    n = len(arr)

    def _lag(k: int) -> float:
        return float(arr[-k]) if n >= k else float(arr[0])

    l1 = _lag(1)
    l2 = _lag(2)
    l3 = _lag(3)
    l6 = _lag(6)
    l12 = _lag(12)

    w3 = arr[-3:] if n >= 3 else arr
    w6 = arr[-6:] if n >= 6 else arr
    w12 = arr[-12:] if n >= 12 else arr
    r_mean_3 = float(np.mean(w3))
    r_std_3 = float(np.std(w3)) if len(w3) > 1 else 0.0
    r_mean_6 = float(np.mean(w6))
    r_mean_12 = float(np.mean(w12))
    r_std_12 = float(np.std(w12)) if len(w12) > 1 else 0.0

    # Causal EWMA(span=3)
    alpha = 2.0 / (3.0 + 1.0)
    ewm_val = float(arr[0])
    for v in arr[1:]:
        ewm_val = alpha * float(v) + (1.0 - alpha) * ewm_val

    mom_delta = l1 - l2
    yoy_ratio = (l1 / abs(l12)) if abs(l12) > 1e-6 else 1.0

    dt = pd.Timestamp(target_month_str)
    mo = float(dt.month)
    q = float(dt.quarter)
    m_sin = math.sin(2.0 * math.pi * mo / 12.0)
    m_cos = math.cos(2.0 * math.pi * mo / 12.0)

    return np.asarray(
        [
            l1,
            l2,
            l3,
            l6,
            l12,
            r_mean_3,
            r_std_3,
            r_mean_6,
            r_mean_12,
            r_std_12,
            ewm_val,
            mom_delta,
            yoy_ratio,
            m_sin,
            m_cos,
            q,
            float(time_idx),
            float(origin_exog.get("comm_index", 100.0)),
            float(origin_exog.get("fx_eur_usd", 1.10)),
            float(origin_exog.get("vendor_otif", 90.0)),
        ],
        dtype=float,
    )
