import csv
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query

router = APIRouter(
    prefix="/api/v1/procurement",
    tags=["Procurement Analytics"],
)

REPORTS_DIR = Path(
    os.getenv(
        "PROCUREMENT_REPORTS_DIR",
        r"C:\ecco-procurement\reports",
    )
)

# Only explicitly approved reports can be accessed through this API.
ALLOWED_REPORTS = {
    "annual_procurement_summary.csv",
    "monthly_purchase_spend.csv",
    "top_suppliers_by_spend.csv",
    "demand_forecast_metrics.csv",
    "demand_forecast_predictions.csv",
    "sku_demand_forecast_metrics.csv",
    "sku_demand_forecast_predictions.csv",
    "procurement_gap_risk_ranking.csv",
    "priority_sku_monthly_summary.csv",
    "priority_sku_monthly_detail.csv",
    "supplier_performance_summary.csv",
    "monthly_demand.csv",
    "monthly_demand_purchase_comparison.csv",
    "top_skus_by_demand.csv",
    "sku_demand_concentration.csv",
    "supplier_risk_analysis.csv",
    "supplier_risk_classification.csv",
    "sku_supplier_coverage.csv",
}


def read_report(filename: str, limit: int = 1000) -> list[dict[str, Any]]:
    if filename not in ALLOWED_REPORTS:
        raise HTTPException(status_code=404, detail="Report not available.")

    path = REPORTS_DIR / filename

    if not path.is_file():
        raise HTTPException(
            status_code=503,
            detail=f"Report file is missing: {filename}",
        )

    try:
        with path.open("r", newline="", encoding="utf-8-sig") as file:
            reader = csv.DictReader(file)
            rows = []
            for row in reader:
                rows.append(dict(row))
                if len(rows) >= limit:
                    break
            return rows
    except OSError:
        raise HTTPException(
            status_code=500,
            detail=f"Could not read report: {filename}",
        )


@router.get("/health")
def procurement_health():
    return {
        "status": "available" if REPORTS_DIR.is_dir() else "reports_unavailable",
        "reports_directory_configured": REPORTS_DIR.is_dir(),
    }


@router.get("/overview")
def procurement_overview():
    return {
        "annual_summary": read_report("annual_procurement_summary.csv", 20),
        "monthly_spend": read_report("monthly_purchase_spend.csv", 120),
        "top_suppliers": read_report("top_suppliers_by_spend.csv", 20),
        "forecast_metrics": read_report("demand_forecast_metrics.csv", 50),
        "forecast_predictions": read_report("demand_forecast_predictions.csv", 36),
        "sku_forecast_metrics": read_report("sku_demand_forecast_metrics.csv", 1000),
        "sku_forecast_predictions": read_report("sku_demand_forecast_predictions.csv", 1000),
        "gap_risk": read_report("procurement_gap_risk_ranking.csv", 100),
        "priority_monthly_summary": read_report("priority_sku_monthly_summary.csv", 100),
        "supplier_performance": read_report("supplier_performance_summary.csv", 100),
        "monthly_demand": read_report("monthly_demand.csv", 120),
        "monthly_comparison": read_report("monthly_demand_purchase_comparison.csv", 120),
        "historical_period": "2020-01 to 2024-12",
        "data_type": "historical_analysis",
    }


@router.get("/reports/{report_name}")
def procurement_report(
    report_name: str,
    limit: int = Query(default=100, ge=1, le=2000),
):
    filename = f"{report_name}.csv"
    rows = read_report(filename, limit)
    return {
        "report": report_name,
        "rows_returned": len(rows),
        "rows": rows,
    }
