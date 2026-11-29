"""
ECCO Procurement Intelligence — End-to-End Backend & Contract Verification Suite

Tests PostgreSQL connectivity, schema integrity, and every FastAPI endpoint
for status codes, schema compatibility, non-empty data, absence of NaN/Inf,
filtering, date/currency consistency, and preserved DQ flags.
"""

import json
import math
import sys
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from main import app  # noqa: E402
from procurement_analytics import ALLOWED_REPORTS  # noqa: E402


def _assert_no_bad_floats(obj: Any, path: str = "root") -> None:
    if isinstance(obj, float):
        assert math.isfinite(obj), f"Non-finite float {obj} at {path}"
    elif isinstance(obj, dict):
        for k, v in obj.items():
            _assert_no_bad_floats(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            _assert_no_bad_floats(item, f"{path}[{idx}]")


def run_all_checks() -> dict:
    client = TestClient(app)
    report: dict = {"endpoints": {}, "reports": {}, "assertions_passed": 0}

    def check_get(url: str, label: str | None = None):
        r = client.get(url)
        assert r.status_code == 200, f"GET {url} failed ({r.status_code}): {r.text}"
        data = r.json()
        _assert_no_bad_floats(data, url)
        report["endpoints"][label or url] = {"status": r.status_code}
        report["assertions_passed"] += 1
        return data

    # 1. Core ETL & Health
    health = check_get("/api/v1/health")
    assert health["status"] == "healthy" and health["database"]["connected"] is True
    check_get("/api/v1/overview/metrics")
    check_get("/api/v1/pipelines")
    check_get("/api/v1/data-quality/rules")
    check_get("/api/v1/logs/audit")

    tables = check_get("/api/v1/datasets/tables")
    synthetic_tables = [t for t in tables if t["table_schema"] == "synthetic"]
    assert len(synthetic_tables) >= 13, f"Expected >=13 synthetic tables, got {len(synthetic_tables)}"
    schema_res = check_get("/api/v1/datasets/tables/fact_procurement_monthly/schema")
    assert schema_res["table_schema"] == "synthetic" and len(schema_res["columns"]) == 21

    # 2. Procurement Health & Overview
    proc_health = check_get("/api/v1/procurement/health")
    assert proc_health["status"] == "available" and proc_health["postgresql_synthetic_ready"] is True

    overview = check_get("/api/v1/procurement/overview")
    assert len(overview["annual_summary"]) == 7, "Expected 7 years (2020-2026)"
    assert len(overview["monthly_spend"]) == 81, "Expected 81 months (2020-01 to 2026-09)"
    assert len(overview["top_suppliers"]) == 25
    assert len(overview["forecast_metrics"]) == 3
    assert len(overview["forecast_predictions"]) == 12
    assert len(overview["material_groups"]) == 5
    assert len(overview["top_materials"]) == 5
    assert overview["kpis"]["source_preserved_rows"] == 174638
    assert overview["meta"]["sku_count"] == 1200
    assert overview["meta"]["vendor_count"] == 95
    assert overview["meta"]["synthetic"] is True

    # Verify SKU drilldown forecast endpoint
    first_sku = overview["sku_forecast_metrics"][0]["sku_id"]
    sku_fc = check_get(f"/api/v1/procurement/sku-forecast/{first_sku}")
    assert len(sku_fc["predictions"]) == 12 and len(sku_fc["metrics"]) >= 2

    # 3. SKUs API
    skus = check_get("/api/v1/skus")
    assert len(skus) == 1200
    assert skus[0]["material_id"] == "C22000000001"
    assert skus[0]["sku_name"] == "Pure sock - Vitrus Mondial"

    # 4. Suppliers API & filtering
    suppliers = check_get("/api/v1/suppliers")
    assert len(suppliers) == 95
    assert any(s["name"] == "Althaf Shoes PVT. Ltd." for s in suppliers)
    assert all(s["esg_compliance_score"] is None for s in suppliers)
    tier1 = check_get("/api/v1/suppliers?tier=Tier%201", "suppliers_tier1")
    assert len(tier1) == 32
    cond = check_get("/api/v1/suppliers?status=under_review", "suppliers_conditional")
    assert len(cond) == 8

    # 5. Purchases API & filtering + DQ preservation
    purchases = check_get("/api/v1/purchases?limit=100")
    assert len(purchases) == 100
    assert all(p["total_amount"] >= 0 for p in purchases)
    pur_2025 = check_get("/api/v1/purchases?year=2025&limit=50", "purchases_2025")
    assert len(pur_2025) == 50 and all(p["order_date"].startswith("2025-") for p in pur_2025)
    pur_sup = check_get("/api/v1/purchases?supplier_id=100021&limit=25", "purchases_supplier_100021")
    assert len(pur_sup) == 25 and all(p["supplier_id"] == "100021" for p in pur_sup)

    # 6. Commodities API
    comms = check_get("/api/commodities")
    assert comms["total"] == 13
    for cat in ["polymers", "energy", "textiles", "rubber", "hardware"]:
        c_cat = check_get(f"/api/commodities?category={cat}", f"commodities_{cat}")
        assert c_cat["total"] >= 1, f"Empty category {cat}"
    indicators = check_get("/api/commodities/market-indicators")
    assert len(indicators) >= 4
    prices = check_get("/api/commodities/CMD01/prices")
    assert len(prices) >= 75 and all(p["price"] > 0 for p in prices)

    # 7. Synthetic PostgreSQL API (zero SQLite)
    meta = check_get("/api/v1/synthetic/meta")
    assert meta["storage_engine"] == "PostgreSQL (synthetic schema)"
    assert meta["row_counts"]["fact_procurement_monthly"] == 174638
    assert meta["synthetic"] is True

    pm = check_get("/api/v1/synthetic/procurement-monthly")
    assert pm["rows_returned"] == 81
    pm_2025 = check_get("/api/v1/synthetic/procurement-monthly?year=2025&plant_id=1001", "synthetic_pm_filtered")
    assert pm_2025["rows_returned"] == 12

    plants = check_get("/api/v1/synthetic/plants")
    assert len(plants["data"]) == 6
    vp = check_get("/api/v1/synthetic/vendors-performance")
    assert len(vp["data"]) == 25
    syn_comm = check_get("/api/v1/synthetic/commodities")
    assert len(syn_comm["data"]) == 13

    dq = check_get("/api/v1/synthetic/data-quality")
    assert dq["total_issues_in_register"] == 2054
    assert dq["structural_missing_months_dq10"] > 0
    codes = {r["issue_code"] for r in dq["by_code"]}
    assert {f"DQ{i:02d}" for i in range(1, 13)}.issubset(codes), f"Missing DQ codes: {codes}"
    assert all(r["severity"] in ("CRITICAL", "WARNING") for r in dq["by_code"])

    # 8. Every generated CSV report endpoint
    for fname in sorted(ALLOWED_REPORTS):
        rname = fname.replace(".csv", "")
        rep = check_get(f"/api/v1/procurement/reports/{rname}?limit=20", f"report_{rname}")
        assert rep["rows_returned"] > 0, f"Empty report {rname}"
        report["reports"][rname] = rep["rows_returned"]

    return report


if __name__ == "__main__":
    summary = run_all_checks()
    print(json.dumps(summary, indent=2))
