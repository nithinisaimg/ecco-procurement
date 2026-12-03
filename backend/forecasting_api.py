"""
ECCO Procurement Intelligence — Multi-Task Forecasting, EDA, SHAP & MLOps API Router

Exposes `/api/v1/forecasting/*` cleanly separated from legacy `/api/v1/procurement/*`:
- `GET /tasks`: Separated forecasting task definitions, entity picker catalog, model & feature specs, and honest deep/foundation model feasibility notes.
- `GET /eda`: Time-series Exploratory Data Analysis (coverage, distribution, Syntetos-Boylan intermittency, ADF/KPSS, ACF/PACF, STL decomposition, forecast readiness).
- `GET /evaluate`: Leakage-safe Holdout + Walk-Forward Rolling-Origin evaluation, prediction intervals (80%/95%), horizon-wise metrics, and honest SHAP explanations.
- `POST /experiments/run`: Runs full evaluation, logs MLflow experiments/artifacts & PostgreSQL `mlops.experiment_runs`, and executes Champion/Challenger promotion gates.
- `GET /mlops/registry`: Versioned Champion/Challenger registry + MLflow run history.
- `POST /mlops/drift/check` & `GET /mlops/drift`: PSI/KS feature drift & forecast error drift monitoring.
- `POST /mlops/retrain` & `GET /mlops/retrain/jobs`: Safe controlled retraining queue with post-train evaluation gates.
"""

from __future__ import annotations

import threading
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, desc, select, text

from database import engine
from forecasting.eda import run_forecasting_eda
from forecasting.evaluation import evaluate_task_and_entity
from forecasting.features import FEATURE_CATALOG, VALID_TASKS
from forecasting.mlops import (
    RETRAIN_MANAGER,
    _configure_mlflow,
    compute_and_store_drift_report,
    run_and_register_experiment,
)
from forecasting.models import FOUNDATION_AND_DL_ASSESSMENT, MODEL_CATALOG
from forecasting.schemas import (
    drift_reports,
    ensure_mlops_schema,
    experiment_runs,
    model_registry,
    retraining_jobs,
)
from synthetic_models import SYNTHETIC_SCHEMA

router = APIRouter(
    prefix="/api/v1/forecasting",
    tags=["Forecasting, Explainability & MLOps"],
)

_EVAL_CACHE_LOCK = threading.Lock()
_EVAL_CACHE: Dict[tuple, Dict[str, Any]] = {}
_EDA_CACHE: Dict[tuple, Dict[str, Any]] = {}
_TASKS_CACHE: Optional[Dict[str, Any]] = None


class ExperimentRunRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    candidate_models: Optional[List[str]] = Field(default=None)
    promote_if_better: bool = Field(default=True)


class RetrainRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    trigger_type: str = Field(default="manual", pattern="^(manual|scheduled|drift_triggered)$")
    run_async: bool = Field(default=False)


class DriftCheckRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")


def _invalidate_eval_cache(task_name: str, entity_key: str) -> None:
    with _EVAL_CACHE_LOCK:
        stale = [k for k in _EVAL_CACHE if k[0] == task_name and k[1] == entity_key]
        for k in stale:
            _EVAL_CACHE.pop(k, None)
        _EDA_CACHE.pop((task_name, entity_key), None)


@router.get("/tasks")
def get_forecasting_catalog() -> Dict[str, Any]:
    global _TASKS_CACHE
    with _EVAL_CACHE_LOCK:
        if _TASKS_CACHE is not None:
            return _TASKS_CACHE
    ensure_mlops_schema()
    mlflow_uri = _configure_mlflow()

    with engine.connect() as conn:
        top_skus = conn.execute(
            text(f"""
                SELECT
                    f.material_id AS entity_key,
                    m.material_description AS label,
                    ROUND(SUM(f.order_value_eur)::numeric, 2) AS total_spend_eur,
                    SUM(CASE WHEN COALESCE(f.po_qty, 0) = 0 THEN 1 ELSE 0 END) AS zero_months
                FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON f.material_id = m.material_id
                GROUP BY f.material_id, m.material_description
                HAVING COUNT(*) >= 48
                ORDER BY total_spend_eur DESC
                LIMIT 10
            """)
        ).mappings().all()

        intermittent_skus = conn.execute(
            text(f"""
                SELECT
                    f.material_id AS entity_key,
                    m.material_description AS label,
                    ROUND(SUM(f.order_value_eur)::numeric, 2) AS total_spend_eur,
                    COUNT(*) AS months,
                    SUM(CASE WHEN COALESCE(f.po_qty, 0) = 0 THEN 1 ELSE 0 END) AS zero_months
                FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                JOIN "{SYNTHETIC_SCHEMA}".dim_material m ON f.material_id = m.material_id
                GROUP BY f.material_id, m.material_description
                HAVING COUNT(*) >= 60 AND SUM(CASE WHEN COALESCE(f.po_qty, 0) = 0 THEN 1 ELSE 0 END) BETWEEN 24 AND 50
                ORDER BY total_spend_eur DESC
                LIMIT 5
            """)
        ).mappings().all()

        commodities = conn.execute(
            text(f"""
                SELECT
                    c.commodity_id AS entity_key,
                    c.commodity_name AS label
                FROM "{SYNTHETIC_SCHEMA}".dim_commodity c
                ORDER BY c.commodity_id ASC
            """)
        ).mappings().all()

        live_intel_series = conn.execute(
            text("""
                SELECT
                    commodity_key AS entity_key,
                    MAX(commodity_name) AS label
                FROM commodity_intel.commodity_prices
                GROUP BY commodity_key
                HAVING COUNT(DISTINCT date_trunc('month', observation_date)) >= 24
                ORDER BY commodity_key ASC
            """)
        ).mappings().all()

    payload = {
        "tasks": [
            {
                "task_name": k,
                "label": v["label"],
                "unit": v["unit"],
                "source": v["source"],
                "target_col": v["target_col"],
            }
            for k, v in VALID_TASKS.items()
        ],
        "entities": {
            "procurement": [
                {"entity_key": "portfolio", "label": "All-Material Procurement Portfolio", "category": "Portfolio"},
                *[
                    {
                        "entity_key": str(r["entity_key"]),
                        "label": f"{r['entity_key']} — {r['label'] or 'Material'}",
                        "category": "Top Spend SKU",
                    }
                    for r in top_skus
                ],
                *[
                    {
                        "entity_key": str(r["entity_key"]),
                        "label": f"{r['entity_key']} — {r['label'] or 'Material'} (Intermittent)",
                        "category": "Intermittent SKU",
                    }
                    for r in intermittent_skus
                ],
            ],
            "commodity_price": [
                *[
                    {
                        "entity_key": str(r["entity_key"]),
                        "label": f"{r['entity_key']} — {r['label']}",
                        "category": "Synthetic Macro Benchmark",
                    }
                    for r in commodities
                ],
                *[
                    {
                        "entity_key": str(r["entity_key"]),
                        "label": f"{r['entity_key']} — {r['label']}",
                        "category": "Live External Feed",
                    }
                    for r in live_intel_series
                ],
            ],
        },
        "models": [
            {"model": k, **v}
            for k, v in MODEL_CATALOG.items()
        ],
        "feature_catalog": FEATURE_CATALOG,
        "foundation_and_dl_assessment": FOUNDATION_AND_DL_ASSESSMENT,
        "mlflow_tracking_uri": mlflow_uri,
    }
    with _EVAL_CACHE_LOCK:
        _TASKS_CACHE = payload
    return payload


@router.get("/eda")
def get_forecasting_eda(
    task_name: str = Query(default="demand_qty"),
    entity_key: str = Query(default="portfolio"),
    refresh: bool = Query(default=False),
) -> Dict[str, Any]:
    if task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{task_name}`.")
    if not refresh:
        with _EVAL_CACHE_LOCK:
            cached = _EDA_CACHE.get((task_name, entity_key))
            if cached is not None:
                return cached
    try:
        res = run_forecasting_eda(task_name=task_name, entity_key=entity_key)
        with _EVAL_CACHE_LOCK:
            _EDA_CACHE[(task_name, entity_key)] = res
        return res
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/evaluate")
def evaluate_forecast_task(
    task_name: str = Query(default="demand_qty"),
    entity_key: str = Query(default="portfolio"),
    walk_forward_horizon: int = Query(default=6, ge=3, le=12),
    n_walk_forward_folds: int = Query(default=3, ge=2, le=5),
    models: Optional[str] = Query(default=None, description="Optional comma-separated model names"),
    refresh: bool = Query(default=False),
) -> Dict[str, Any]:
    if task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{task_name}`.")

    model_list = [m.strip() for m in models.split(",") if m.strip()] if models else None
    cache_key = (task_name, entity_key, walk_forward_horizon, n_walk_forward_folds, tuple(model_list or []))

    if not refresh:
        with _EVAL_CACHE_LOCK:
            if cache_key in _EVAL_CACHE:
                return _EVAL_CACHE[cache_key]

    try:
        res = evaluate_task_and_entity(
            task_name=task_name,
            entity_key=entity_key,
            candidate_models=model_list,
            walk_forward_horizon=walk_forward_horizon,
            n_walk_forward_folds=n_walk_forward_folds,
            include_explanations=True,
        )
        # Strip non-serializable estimators before returning / caching
        for r in res.get("holdout_ranking") or []:
            r.pop("_forecast_output", None)
        with _EVAL_CACHE_LOCK:
            _EVAL_CACHE[cache_key] = res
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/experiments/run")
def run_registered_experiment(req: ExperimentRunRequest) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        _invalidate_eval_cache(req.task_name, req.entity_key)
        res = run_and_register_experiment(
            task_name=req.task_name,
            entity_key=req.entity_key,
            candidate_models=req.candidate_models,
            promote_if_better=req.promote_if_better,
        )
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/mlops/registry")
def get_mlops_registry(
    task_name: Optional[str] = Query(default=None),
    entity_key: Optional[str] = Query(default=None),
    limit: int = Query(default=40, ge=5, le=150),
) -> Dict[str, Any]:
    ensure_mlops_schema()
    mlflow_uri = _configure_mlflow()

    with engine.connect() as conn:
        reg_stmt = select(model_registry).order_by(desc(model_registry.c.created_at), desc(model_registry.c.version))
        if task_name:
            reg_stmt = reg_stmt.where(model_registry.c.task_name == task_name)
        if entity_key:
            reg_stmt = reg_stmt.where(model_registry.c.entity_key == entity_key)
        reg_rows = [
            {
                **dict(r),
                "wape_pct": float(r["wape_pct"]),
                "mase": float(r["mase"]) if r["mase"] is not None else None,
                "bias_pct": float(r["bias_pct"]) if r["bias_pct"] is not None else None,
                "picp_80": float(r["picp_80"]) if r["picp_80"] is not None else None,
                "promoted_at": r["promoted_at"].isoformat() if r["promoted_at"] else None,
                "created_at": r["created_at"].isoformat(),
            }
            for r in conn.execute(reg_stmt.limit(30)).mappings().all()
        ]

        exp_stmt = select(experiment_runs).order_by(desc(experiment_runs.c.created_at))
        if task_name:
            exp_stmt = exp_stmt.where(experiment_runs.c.task_name == task_name)
        if entity_key:
            exp_stmt = exp_stmt.where(experiment_runs.c.entity_key == entity_key)
        exp_rows = [
            {
                **dict(r),
                "created_at": r["created_at"].isoformat(),
            }
            for r in conn.execute(exp_stmt.limit(limit)).mappings().all()
        ]

    champions = [r for r in reg_rows if r["stage"] == "champion"]
    return {
        "mlflow_tracking_uri": mlflow_uri,
        "champions": champions,
        "registry_versions": reg_rows,
        "recent_experiments": exp_rows,
    }


@router.get("/mlops/drift")
def list_drift_reports(
    task_name: Optional[str] = Query(default=None),
    entity_key: Optional[str] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
) -> Dict[str, Any]:
    ensure_mlops_schema()
    with engine.connect() as conn:
        stmt = select(drift_reports).order_by(desc(drift_reports.c.checked_at))
        if task_name:
            stmt = stmt.where(drift_reports.c.task_name == task_name)
        if entity_key:
            stmt = stmt.where(drift_reports.c.entity_key == entity_key)
        rows = [
            {
                **dict(r),
                "data_drift_psi": float(r["data_drift_psi"]),
                "prediction_drift_pct": (
                    float(r["prediction_drift_pct"]) if r["prediction_drift_pct"] is not None else None
                ),
                "error_drift_wape_delta": (
                    float(r["error_drift_wape_delta"]) if r["error_drift_wape_delta"] is not None else None
                ),
                "checked_at": r["checked_at"].isoformat(),
            }
            for r in conn.execute(stmt.limit(limit)).mappings().all()
        ]
    return {"reports": rows}


@router.post("/mlops/drift/check")
def trigger_drift_check(req: DriftCheckRequest) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        return compute_and_store_drift_report(task_name=req.task_name, entity_key=req.entity_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/mlops/retrain")
def trigger_safe_retraining(req: RetrainRequest) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        _invalidate_eval_cache(req.task_name, req.entity_key)
        return RETRAIN_MANAGER.start_retraining_job(
            task_name=req.task_name,
            entity_key=req.entity_key,
            trigger_type=req.trigger_type,
            run_async=req.run_async,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/mlops/retrain/jobs")
def list_retraining_jobs(limit: int = Query(default=20, ge=1, le=50)) -> Dict[str, Any]:
    ensure_mlops_schema()
    with engine.connect() as conn:
        rows = [
            {
                **dict(r),
                "created_at": r["created_at"].isoformat(),
                "finished_at": r["finished_at"].isoformat() if r["finished_at"] else None,
            }
            for r in conn.execute(
                select(retraining_jobs).order_by(desc(retraining_jobs.c.created_at)).limit(limit)
            )
            .mappings()
            .all()
        ]
    return {"jobs": rows}
