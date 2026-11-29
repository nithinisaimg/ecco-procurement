"""
ECCO Procurement Intelligence — PostgreSQL Analytical Report & Forecast Pipeline

Generates all procurement summary, supplier risk, SKU coverage, gap ranking,
and zero-leakage holdout forecasting reports directly from the authoritative
PostgreSQL `synthetic` schema.

Dataset scope: 2020-01-01 through 2026-09-01 (81 months).
Train / Holdout split for backtesting:
  - Training window: 2020-01 through 2025-09 (69 months)
  - Holdout evaluation window: 2025-10 through 2026-09 (12 months)
"""

import json
import logging
import os
import sys
import time
import warnings
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import pandas as pd
from sqlalchemy import text
from statsmodels.tsa.holtwinters import ExponentialSmoothing, SimpleExpSmoothing

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import engine  # noqa: E402
from synthetic_models import SYNTHETIC_SCHEMA  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ecco.reports")

DEFAULT_REPORTS_DIR = BACKEND_DIR / "generated_reports"
TRAIN_END_MONTH = "2025-09-01"
HOLDOUT_START_MONTH = "2025-10-01"


def get_reports_dir() -> Path:
    configured = os.getenv("PROCUREMENT_REPORTS_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    return DEFAULT_REPORTS_DIR.resolve()


def _metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Tuple[float, float, float]:
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    err = y_pred - y_true
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    denom = float(np.sum(np.abs(y_true)))
    wape = float((np.sum(np.abs(err)) / denom) * 100.0) if denom > 0 else 0.0
    return round(mae, 4), round(rmse, 4), round(wape, 4)


def _forecast_series(
    train_vals: np.ndarray,
    horizon: int,
    skip_ramp_up: bool = False,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Generate strictly out-of-sample multi-step forecasts from `train_vals` alone:
      - Seasonal Naive (t - 12)
      - 3-Month Recursive Moving Average
      - Holt-Winters Seasonal Exponential Smoothing (fallback to SES on sparse series)
    """
    n = len(train_vals)
    # 1. Seasonal Naive
    sn = np.array([
        float(train_vals[n - 12 + (i % 12)]) if n >= 12 else float(train_vals[-1])
        for i in range(horizon)
    ])

    # 2. 3-Month Recursive Moving Average (strictly causal)
    history = list(map(float, train_vals[-3:]))
    ma_preds: List[float] = []
    for _ in range(horizon):
        nxt = float(np.mean(history[-3:])) if history else 0.0
        nxt = max(0.0, nxt)
        ma_preds.append(nxt)
        history.append(nxt)
    ma3 = np.array(ma_preds)

    # 3. Holt-Winters Additive Seasonal (fallback to SES/mean on sparse/short series)
    hw_input = train_vals[12:] if (skip_ramp_up and n >= 36) else train_vals
    hw = None
    if len(hw_input) >= 24 and np.count_nonzero(hw_input) >= 12:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                model = ExponentialSmoothing(
                    hw_input,
                    trend=None,
                    seasonal="add",
                    seasonal_periods=12,
                    initialization_method="estimated",
                ).fit(optimized=True)
                hw = np.maximum(0.0, np.asarray(model.forecast(horizon), dtype=float))
        except Exception:
            hw = None

    if hw is None:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                model = SimpleExpSmoothing(train_vals, initialization_method="estimated").fit(optimized=True)
                hw = np.maximum(0.0, np.asarray(model.forecast(horizon), dtype=float))
        except Exception:
            hw = np.full(horizon, float(np.mean(train_vals[-12:] if n >= 12 else train_vals)))

    return sn, ma3, hw


def generate_all_reports(reports_dir: Path | None = None) -> Dict[str, Any]:
    """
    Execute all PostgreSQL analytical queries and time-series forecast backtests,
    writing clean CSV outputs into `reports_dir`.
    """
    t0 = time.perf_counter()
    out_dir = reports_dir or get_reports_dir()
    out_dir.mkdir(parents=True, exist_ok=True)
    generated: Dict[str, int] = {}

    def save(name: str, df: pd.DataFrame) -> None:
        path = out_dir / name
        df.to_csv(path, index=False, encoding="utf-8")
        generated[name] = len(df)

    # Canonical deduplicated procurement CTE avoids double-counting DQ08 duplicate business keys
    # and resolves canonical vendor via bridge_vendor_material.vendor_material_id (preserving DQ07 flags).
    dedup_cte = f"""
        WITH dedup_proc AS (
            SELECT DISTINCT ON (f.vendor_material_id, f.month)
                f.procurement_id,
                f.purch_org_id,
                f.material_id,
                f.material_7,
                f.vendor_id AS reported_vendor_id,
                b.vendor_id AS canonical_vendor_id,
                f.vendor_material_id,
                f.plant_id,
                f.month,
                f.order_value_local,
                f.order_currency,
                COALESCE(f.po_qty, 0)::float AS po_qty,
                f.po_uom,
                f.gr_qty::float AS gr_qty,
                f.gr_uom,
                f.unit_price_local::float AS unit_price_local,
                COALESCE(f.order_value_eur, 0)::float AS order_value_eur,
                f.is_zero_activity
            FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
            JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                ON f.vendor_material_id = b.vendor_material_id
            ORDER BY f.vendor_material_id, f.month, f.procurement_id ASC
        )
    """

    logger.info("Generating analytical reports from PostgreSQL schema `%s` into %s", SYNTHETIC_SCHEMA, out_dir)

    with engine.connect() as conn:
        # 1. Annual Procurement Summary (PO ordered vs GR received)
        annual_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    EXTRACT(YEAR FROM month)::int AS year,
                    ROUND(SUM(po_qty)::numeric, 2) AS total_demand,
                    ROUND(SUM(gr_qty)::numeric, 2) AS total_purchases,
                    ROUND(SUM(order_value_eur)::numeric, 2) AS total_purchase_spend_eur,
                    ROUND((SUM(gr_qty) - SUM(po_qty))::numeric, 2) AS quantity_difference,
                    CASE WHEN SUM(po_qty) > 0
                        THEN ROUND(((SUM(gr_qty) / SUM(po_qty)) * 100.0)::numeric, 2)
                        ELSE 0
                    END AS purchase_to_demand_ratio_pct,
                    COUNT(*) FILTER (WHERE is_zero_activity = 0) AS active_records
                FROM dedup_proc
                GROUP BY EXTRACT(YEAR FROM month)::int
                ORDER BY year ASC
            """),
            conn,
        )
        save("annual_procurement_summary.csv", annual_df)

        # 2. Monthly Purchase Spend, Monthly Demand (PO Qty), Monthly Comparison
        monthly_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    to_char(month, 'YYYY-MM-DD') AS month,
                    ROUND(SUM(order_value_eur)::numeric, 2) AS total_spend,
                    ROUND(SUM(po_qty)::numeric, 2) AS total_quantity,
                    ROUND(SUM(gr_qty)::numeric, 2) AS total_gr_quantity,
                    COUNT(*) FILTER (WHERE is_zero_activity = 0) AS purchase_records
                FROM dedup_proc
                GROUP BY month
                ORDER BY month ASC
            """),
            conn,
        )
        save("monthly_purchase_spend.csv", monthly_df)

        monthly_demand_df = monthly_df[["month", "total_quantity"]].rename(
            columns={"total_quantity": "total_demand"}
        )
        save("monthly_demand.csv", monthly_demand_df)

        monthly_comp_df = monthly_df[["month", "total_quantity", "total_gr_quantity", "total_spend"]].rename(
            columns={
                "total_quantity": "demand_quantity",
                "total_gr_quantity": "purchase_quantity",
                "total_spend": "purchase_spend",
            }
        )
        save("monthly_demand_purchase_comparison.csv", monthly_comp_df)

        # 3. Top Suppliers by Spend (canonical vendor join)
        top_suppliers_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    v.vendor_id AS supplier_id,
                    v.vendor_name AS supplier_name,
                    v.vendor_country,
                    v.vendor_tier,
                    ROUND(SUM(d.order_value_eur)::numeric, 2) AS total_spend,
                    ROUND(SUM(d.po_qty)::numeric, 2) AS total_quantity,
                    ROUND(SUM(d.gr_qty)::numeric, 2) AS total_gr_quantity,
                    COUNT(*) FILTER (WHERE d.is_zero_activity = 0) AS purchase_records
                FROM dedup_proc d
                JOIN "{SYNTHETIC_SCHEMA}".dim_vendor v
                    ON d.canonical_vendor_id = v.vendor_id
                GROUP BY v.vendor_id, v.vendor_name, v.vendor_country, v.vendor_tier
                ORDER BY total_spend DESC
                LIMIT 25
            """),
            conn,
        )
        save("top_suppliers_by_spend.csv", top_suppliers_df)

        # 4. Supplier Performance Summary (weighted by delivery_lines over distinct vendor-plant-quarter)
        supplier_perf_df = pd.read_sql(
            text(f"""
                WITH vpq AS (
                    SELECT
                        vendor_id,
                        plant_id,
                        quarter_start,
                        ROUND(AVG(delivery_lines))::numeric AS delivery_lines,
                        AVG(on_time_delivery_pct)::numeric AS otif,
                        AVG(defect_rate_pct)::numeric AS defect_pct,
                        AVG(avg_actual_lead_days)::numeric AS lead_days
                    FROM "{SYNTHETIC_SCHEMA}".fact_vendor_performance_quarterly
                    GROUP BY vendor_id, plant_id, quarter_start
                )
                SELECT
                    v.vendor_id AS supplier_id,
                    v.vendor_name AS supplier_name,
                    v.vendor_country,
                    v.vendor_tier,
                    v.approved_status,
                    ROUND((SUM(vpq.otif * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 2) AS avg_reliability,
                    ROUND((SUM(vpq.lead_days * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 2) AS avg_lead_time_days,
                    ROUND((SUM(vpq.defect_pct * vpq.delivery_lines) / NULLIF(SUM(vpq.delivery_lines), 0))::numeric, 2) AS defect_rate_pct,
                    ROUND(MIN(vpq.otif)::numeric, 2) AS min_reliability,
                    ROUND(MAX(vpq.lead_days)::numeric, 1) AS max_lead_time_days,
                    SUM(vpq.delivery_lines)::bigint AS total_delivery_lines
                FROM "{SYNTHETIC_SCHEMA}".dim_vendor v
                LEFT JOIN vpq ON v.vendor_id = vpq.vendor_id
                GROUP BY v.vendor_id, v.vendor_name, v.vendor_country, v.vendor_tier, v.approved_status
                ORDER BY total_delivery_lines DESC NULLS LAST, v.vendor_id ASC
            """),
            conn,
        )
        save("supplier_performance_summary.csv", supplier_perf_df)

        # 5. Supplier Risk Analysis & Classification
        supplier_risk_df = pd.read_sql(
            text(f"""
                {dedup_cte},
                vpq AS (
                    SELECT
                        vendor_id,
                        plant_id,
                        quarter_start,
                        AVG(delivery_lines)::numeric AS delivery_lines,
                        AVG(on_time_delivery_pct)::numeric AS otif,
                        AVG(defect_rate_pct)::numeric AS defect_pct,
                        AVG(avg_actual_lead_days)::numeric AS lead_days
                    FROM "{SYNTHETIC_SCHEMA}".fact_vendor_performance_quarterly
                    GROUP BY vendor_id, plant_id, quarter_start
                ),
                vp_agg AS (
                    SELECT
                        vendor_id,
                        ROUND((SUM(otif * delivery_lines) / NULLIF(SUM(delivery_lines), 0))::numeric, 2) AS avg_reliability,
                        ROUND((SUM(lead_days * delivery_lines) / NULLIF(SUM(delivery_lines), 0))::numeric, 2) AS avg_lead_time_days,
                        ROUND((SUM(defect_pct * delivery_lines) / NULLIF(SUM(delivery_lines), 0))::numeric, 2) AS defect_rate_pct,
                        ROUND(MIN(otif)::numeric, 2) AS min_reliability,
                        ROUND(MAX(lead_days)::numeric, 1) AS max_lead_time_days,
                        COUNT(*) AS performance_records
                    FROM vpq
                    GROUP BY vendor_id
                ),
                spend_agg AS (
                    SELECT
                        canonical_vendor_id AS vendor_id,
                        COUNT(*) FILTER (WHERE is_zero_activity = 0) AS purchase_records,
                        ROUND(SUM(order_value_eur)::numeric, 2) AS total_spend_eur,
                        ROUND(SUM(po_qty)::numeric, 2) AS total_quantity,
                        ROUND(
                            (SUM(order_value_eur) FILTER (WHERE po_qty > 0 AND order_value_eur > 0)
                             / NULLIF(SUM(po_qty) FILTER (WHERE po_qty > 0 AND order_value_eur > 0), 0))::numeric,
                            4
                        ) AS avg_unit_price
                    FROM dedup_proc
                    GROUP BY canonical_vendor_id
                ),
                tot AS (
                    SELECT NULLIF(SUM(total_spend_eur), 0) AS grand_total FROM spend_agg
                )
                SELECT
                    v.vendor_id AS supplier_id,
                    v.vendor_name AS supplier_name,
                    COALESCE(s.purchase_records, 0) AS purchase_records,
                    COALESCE(s.total_spend_eur, 0) AS total_spend_eur,
                    COALESCE(s.total_quantity, 0) AS total_quantity,
                    COALESCE(s.avg_unit_price, 0) AS avg_unit_price,
                    vp.avg_reliability,
                    vp.avg_lead_time_days,
                    vp.defect_rate_pct,
                    vp.min_reliability,
                    vp.max_lead_time_days,
                    COALESCE(vp.performance_records, 0) AS performance_records,
                    ROUND(((COALESCE(s.total_spend_eur, 0) / tot.grand_total) * 100.0)::numeric, 3) AS spend_share_pct
                FROM "{SYNTHETIC_SCHEMA}".dim_vendor v
                CROSS JOIN tot
                LEFT JOIN spend_agg s ON v.vendor_id = s.vendor_id
                LEFT JOIN vp_agg vp ON v.vendor_id = vp.vendor_id
                ORDER BY total_spend_eur DESC
            """),
            conn,
        )

        def _classify_vendor(row: pd.Series) -> str:
            otif = float(row["avg_reliability"]) if pd.notna(row["avg_reliability"]) else 90.0
            defect = float(row["defect_rate_pct"]) if pd.notna(row["defect_rate_pct"]) else 1.5
            share = float(row["spend_share_pct"]) if pd.notna(row["spend_share_pct"]) else 0.0
            if otif < 86.0 or defect > 1.8 or share >= 2.0:
                return "High Review Priority"
            if otif < 90.0 or defect > 1.4 or share >= 1.2:
                return "Medium Review Priority"
            return "Low Review Priority"

        supplier_risk_df["review_category"] = supplier_risk_df.apply(_classify_vendor, axis=1)
        save("supplier_risk_analysis.csv", supplier_risk_df)
        save(
            "supplier_risk_classification.csv",
            supplier_risk_df[
                [
                    "supplier_id",
                    "supplier_name",
                    "purchase_records",
                    "total_spend_eur",
                    "spend_share_pct",
                    "avg_reliability",
                    "avg_lead_time_days",
                    "review_category",
                ]
            ],
        )

        # 6. SKU Supplier Coverage (all 1,200 materials)
        sku_coverage_df = pd.read_sql(
            text(f"""
                SELECT
                    m.material_id AS sku_id,
                    m.material_7,
                    m.material_description,
                    m.material_group_name,
                    m.base_uom,
                    m.product_category,
                    COUNT(DISTINCT b.vendor_id) AS supplier_count,
                    ROUND(MIN(b.quoted_unit_price)::numeric, 4) AS lowest_contract_price,
                    ROUND(MAX(b.quoted_unit_price)::numeric, 4) AS highest_contract_price,
                    ROUND(AVG(b.lead_time_days)::numeric, 1) AS avg_lead_time_days,
                    MAX(b.min_order_qty) AS largest_minimum_order,
                    SUM(b.allocation_target_pct) AS total_allocation_target_pct
                FROM "{SYNTHETIC_SCHEMA}".dim_material m
                LEFT JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material b
                    ON m.material_id = b.material_id
                GROUP BY
                    m.material_id, m.material_7, m.material_description,
                    m.material_group_name, m.base_uom, m.product_category
                ORDER BY m.material_id ASC
            """),
            conn,
        )
        save("sku_supplier_coverage.csv", sku_coverage_df)

        # 7. Procurement Gap & Risk Ranking (material x year: PO ordered vs GR received)
        gap_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    d.material_id AS sku_id,
                    m.material_description,
                    m.material_group_name,
                    m.base_uom,
                    EXTRACT(YEAR FROM d.month)::int AS year,
                    ROUND(SUM(d.po_qty)::numeric, 2) AS demand_quantity,
                    ROUND(SUM(d.gr_qty)::numeric, 2) AS purchased_quantity,
                    ROUND(SUM(d.order_value_eur)::numeric, 2) AS purchase_spend_eur,
                    ROUND((SUM(d.gr_qty) - SUM(d.po_qty))::numeric, 2) AS quantity_difference,
                    CASE WHEN SUM(d.po_qty) > 0
                        THEN ROUND(((SUM(d.gr_qty) / SUM(d.po_qty)) * 100.0)::numeric, 2)
                        ELSE 0
                    END AS purchase_to_demand_ratio_pct,
                    CASE WHEN SUM(d.po_qty) > 0
                        THEN ROUND((((SUM(d.gr_qty) - SUM(d.po_qty)) / SUM(d.po_qty)) * 100.0)::numeric, 2)
                        ELSE 0
                    END AS gap_percentage,
                    CASE WHEN SUM(d.po_qty) > 0
                        THEN ROUND(ABS(((SUM(d.gr_qty) - SUM(d.po_qty)) / SUM(d.po_qty)) * 100.0)::numeric, 2)
                        ELSE 0
                    END AS absolute_gap_percentage
                FROM dedup_proc d
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON d.material_id = m.material_id
                GROUP BY d.material_id, m.material_description, m.material_group_name, m.base_uom, EXTRACT(YEAR FROM d.month)::int
                HAVING SUM(d.po_qty) > 0 OR SUM(d.gr_qty) <> 0
                ORDER BY ABS(SUM(d.gr_qty) - SUM(d.po_qty)) DESC
            """),
            conn,
        )

        def _gap_dir(diff: float) -> str:
            if diff < -0.01:
                return "shortfall"
            if diff > 0.01:
                return "surplus"
            return "balanced"

        def _gap_prio(row: pd.Series) -> str:
            abs_pct = float(row["absolute_gap_percentage"])
            abs_diff = abs(float(row["quantity_difference"]))
            if abs_pct >= 25.0 or abs_diff >= 4000.0:
                return "High Review Priority"
            if abs_pct >= 12.0 or abs_diff >= 1500.0:
                return "Medium Review Priority"
            return "Low Review Priority"

        gap_df["gap_direction"] = gap_df["quantity_difference"].astype(float).map(_gap_dir)
        gap_df["review_priority"] = gap_df.apply(_gap_prio, axis=1)
        save("procurement_gap_risk_ranking.csv", gap_df)

        # 8. Top SKUs by Demand (Ordered PO Qty) & Concentration
        top_skus_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    d.material_id AS sku_id,
                    m.material_7 AS sku_label,
                    m.material_description,
                    m.material_group_name,
                    m.base_uom,
                    ROUND(SUM(d.po_qty)::numeric, 2) AS total_demand,
                    ROUND(SUM(d.gr_qty)::numeric, 2) AS total_gr_qty,
                    ROUND(SUM(d.order_value_eur)::numeric, 2) AS total_spend_eur
                FROM dedup_proc d
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON d.material_id = m.material_id
                GROUP BY d.material_id, m.material_7, m.material_description, m.material_group_name, m.base_uom
                ORDER BY total_demand DESC
            """),
            conn,
        )
        save("sku_demand_concentration.csv", top_skus_df)
        save("top_skus_by_demand.csv", top_skus_df.head(25))

        # 9. Priority SKU Monthly Summary & Detail (Top 10 material-years by absolute gap)
        top_pairs = gap_df.head(10)[["sku_id", "year"]].copy()
        if not top_pairs.empty:
            priority_skus = tuple(top_pairs["sku_id"].unique().tolist())
            placeholders = ", ".join(f"'{s}'" for s in priority_skus)
            pri_detail = pd.read_sql(
                text(f"""
                    {dedup_cte}
                    SELECT
                        d.material_id AS sku_id,
                        to_char(d.month, 'YYYY-MM-DD') AS month,
                        ROUND(SUM(d.po_qty)::numeric, 2) AS demand_quantity,
                        ROUND(SUM(d.gr_qty)::numeric, 2) AS purchased_quantity,
                        ROUND(SUM(d.order_value_eur)::numeric, 2) AS purchase_spend_eur,
                        EXTRACT(YEAR FROM d.month)::int AS year,
                        ROUND((SUM(d.gr_qty) - SUM(d.po_qty))::numeric, 2) AS quantity_difference,
                        CASE WHEN SUM(d.po_qty) > 0
                            THEN ROUND((((SUM(d.gr_qty) - SUM(d.po_qty)) / SUM(d.po_qty)) * 100.0)::numeric, 2)
                            ELSE 0
                        END AS gap_percentage
                    FROM dedup_proc d
                    WHERE d.material_id IN ({placeholders})
                    GROUP BY d.material_id, d.month
                    ORDER BY d.material_id, d.month
                """),
                conn,
            )
            pri_detail["gap_direction"] = pri_detail["quantity_difference"].astype(float).map(_gap_dir)
            save("priority_sku_monthly_detail.csv", pri_detail)

            pri_summary = (
                pri_detail.groupby(["sku_id", "year"], as_index=False)
                .agg(
                    months_analyzed=("month", "count"),
                    total_demand=("demand_quantity", "sum"),
                    total_purchases=("purchased_quantity", "sum"),
                    total_purchase_spend_eur=("purchase_spend_eur", "sum"),
                    total_quantity_difference=("quantity_difference", "sum"),
                    average_monthly_gap_pct=("gap_percentage", "mean"),
                    largest_monthly_gap_units=("quantity_difference", lambda s: float(np.max(np.abs(s)))),
                    months_purchases_below_demand=("quantity_difference", lambda s: int((s < 0).sum())),
                    months_purchases_above_demand=("quantity_difference", lambda s: int((s > 0).sum())),
                )
            )
            pri_summary["overall_gap_percentage"] = np.where(
                pri_summary["total_demand"] > 0,
                np.round((pri_summary["total_quantity_difference"] / pri_summary["total_demand"]) * 100.0, 2),
                0.0,
            )
            pri_summary = pri_summary.sort_values("largest_monthly_gap_units", ascending=False).head(25)
            save("priority_sku_monthly_summary.csv", pri_summary)

        # 10. Zero-Leakage Time-Series Forecast Backtest (Portfolio & SKU level)
        # Strictly split: Train <= 2025-09-01 (69M), Holdout 2025-10-01..2026-09-01 (12M)
        logger.info("Running strictly time-split forecast backtest (Train <= %s, Holdout >= %s)...", TRAIN_END_MONTH, HOLDOUT_START_MONTH)
        port_df = monthly_df[["month", "total_quantity"]].copy()
        port_df["total_quantity"] = port_df["total_quantity"].astype(float)
        train_df = port_df[port_df["month"] <= TRAIN_END_MONTH]
        holdout_df = port_df[port_df["month"] >= HOLDOUT_START_MONTH]

        if len(holdout_df) > 0 and len(train_df) >= 12:
            sn, ma3, hw = _forecast_series(train_df["total_quantity"].values, len(holdout_df), skip_ramp_up=True)
            actuals = holdout_df["total_quantity"].values

            pred_df = pd.DataFrame({
                "month": holdout_df["month"].values,
                "actual": np.round(actuals, 2),
                "seasonal_naive": np.round(sn, 2),
                "moving_average_3": np.round(ma3, 2),
                "holt_winters": np.round(hw, 2),
            })
            save("demand_forecast_predictions.csv", pred_df)

            metric_rows = []
            for m_name, preds in [("holt_winters", hw), ("seasonal_naive", sn), ("moving_average_3", ma3)]:
                mae, rmse, wape = _metrics(actuals, preds)
                metric_rows.append({
                    "model": m_name,
                    "MAE": mae,
                    "RMSE": rmse,
                    "WAPE_pct": wape,
                })
            metrics_df = pd.DataFrame(metric_rows).sort_values("WAPE_pct", ascending=True)
            save("demand_forecast_metrics.csv", metrics_df)
        else:
            save("demand_forecast_predictions.csv", pd.DataFrame(columns=["month", "actual", "seasonal_naive", "moving_average_3", "holt_winters"]))
            save("demand_forecast_metrics.csv", pd.DataFrame(columns=["model", "MAE", "RMSE", "WAPE_pct"]))

        # SKU-level monthly PO series for all materials with sufficient volume
        sku_monthly_df = pd.read_sql(
            text(f"""
                {dedup_cte}
                SELECT
                    d.material_id AS sku_id,
                    to_char(d.month, 'YYYY-MM-DD') AS month,
                    SUM(d.po_qty)::float AS qty
                FROM dedup_proc d
                GROUP BY d.material_id, d.month
                ORDER BY d.material_id, d.month
            """),
            conn,
        )

    all_months = sorted(monthly_df["month"].tolist())
    train_months = [m for m in all_months if m <= TRAIN_END_MONTH]
    holdout_months = [m for m in all_months if m >= HOLDOUT_START_MONTH]

    sku_metric_rows: List[Dict[str, Any]] = []
    sku_pred_rows: List[Dict[str, Any]] = []

    # Pivot once in pandas for ultra-fast vectorized/indexed iteration across all 1,200 materials
    piv = sku_monthly_df.pivot(index="month", columns="sku_id", values="qty").reindex(all_months).fillna(0.0)
    # Include materials that were actually active in the holdout window (non-zero holdout volume)
    active_holdout_skus = [
        col for col in piv.columns
        if piv.loc[holdout_months, col].sum() > 0 and piv.loc[train_months, col].sum() > 0
    ]

    for sku_id in active_holdout_skus:
        series = piv[sku_id]
        train_vals = series.loc[train_months].values.astype(float)
        actuals = series.loc[holdout_months].values.astype(float)

        sn, _, hw = _forecast_series(train_vals, len(holdout_months))

        for model_name, preds in [("holt_winters", hw), ("seasonal_naive", sn)]:
            mae, rmse, wape = _metrics(actuals, preds)
            sku_metric_rows.append({
                "sku_id": sku_id,
                "model": model_name,
                "MAE": mae,
                "RMSE": rmse,
                "WAPE_pct": wape,
            })

        for idx, m_str in enumerate(holdout_months):
            sku_pred_rows.append({
                "sku_id": sku_id,
                "month": m_str,
                "actual": round(float(actuals[idx]), 2),
                "seasonal_naive": round(float(sn[idx]), 2),
                "holt_winters": round(float(hw[idx]), 2),
            })

    sku_metrics_df = pd.DataFrame(sku_metric_rows)
    sku_preds_df = pd.DataFrame(sku_pred_rows)
    save("sku_demand_forecast_metrics.csv", sku_metrics_df)
    save("sku_demand_forecast_predictions.csv", sku_preds_df)

    # Summary across SKUs
    if not sku_preds_df.empty:
        summary_rows = []
        for m_name in ["holt_winters", "seasonal_naive"]:
            mae, rmse, wape = _metrics(sku_preds_df["actual"].values, sku_preds_df[m_name].values)
            summary_rows.append({
                "model": m_name,
                "SKU_count": len(active_holdout_skus),
                "forecast_rows": len(sku_preds_df),
                "MAE": mae,
                "RMSE": rmse,
                "WAPE_pct": wape,
            })
        save("sku_demand_forecast_summary.csv", pd.DataFrame(summary_rows))

    elapsed = round(time.perf_counter() - t0, 2)
    logger.info("Generated %d reports in %.2fs.", len(generated), elapsed)
    return {
        "reports_dir": str(out_dir),
        "generated_reports": generated,
        "evaluated_skus": len(active_holdout_skus),
        "train_period": f"{all_months[0]} to {TRAIN_END_MONTH}" if all_months else "",
        "holdout_period": f"{HOLDOUT_START_MONTH} to {all_months[-1]}" if all_months else "",
        "elapsed_seconds": elapsed,
    }


if __name__ == "__main__":
    summary = generate_all_reports()
    print(json.dumps(summary, indent=2))
