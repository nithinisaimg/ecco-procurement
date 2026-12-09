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

import csv
import io
import threading
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, desc, select, text

from core.config import get_settings
from core.jobs import JOB_MANAGER
from core.security import sanitize_csv_cell
from database import engine
from forecasting.eda import run_forecasting_eda
from forecasting.evaluation import evaluate_task_and_entity, preview_candidate_model
from forecasting.features import FEATURE_CATALOG, VALID_TASKS, load_monthly_series
from forecasting.mlops import (
    RETRAIN_MANAGER,
    _configure_mlflow,
    compute_and_store_drift_report,
    promote_experiment_run,
    rollback_champion,
    run_and_register_experiment,
)
from forecasting.models import FOUNDATION_AND_DL_ASSESSMENT, MODEL_CATALOG
from forecasting.optional_models import get_optional_models_status, run_optional_pytorch_sequence
from forecasting.custom_dataset import analyze_uploaded_dataset, inspect_uploaded_dataset
from forecasting.preprocessing import inspect_entity_data_quality, preview_preprocessing_effects
from forecasting.schemas import (
    drift_reports,
    ensure_mlops_schema,
    evaluation_cache,
    experiment_runs,
    model_registry,
    retraining_jobs,
    utc_now,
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


class PreprocessingPreviewRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    clip_outliers: bool = Field(default=False)
    outlier_z_threshold: float = Field(default=3.5, ge=2.0, le=6.0)
    missing_strategy: str = Field(default="keep_zero", pattern="^(keep_zero|forward_fill|rolling_median_3)$")


class PromoteRunRequest(BaseModel):
    run_id: str
    allow_override: bool = Field(default=False)


class RollbackRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    target_registry_id: Optional[int] = Field(default=None)


class ScheduleConfigRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    interval_minutes: int = Field(default=1440, ge=15, le=43200)
    enabled: bool = Field(default=True)


class OptionalModelRunRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    model_key: str = Field(default="pytorch_lstm")
    horizon: int = Field(default=12, ge=3, le=12)


class PreviewModelRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    model_name: str = Field(default="ridge_regression")
    horizon: int = Field(default=12, ge=3, le=12)


class EvaluateAsyncRequest(BaseModel):
    task_name: str = Field(default="demand_qty")
    entity_key: str = Field(default="portfolio")
    models: Optional[List[str]] = Field(default=None)
    walk_forward_horizon: int = Field(default=6, ge=3, le=12)
    n_walk_forward_folds: int = Field(default=3, ge=2, le=5)


class DatasetAnalyzeRequest(BaseModel):
    dataset_id: str
    date_col: str
    target_col: str
    entity_col: Optional[str] = Field(default=None)
    entity_value: Optional[str] = Field(default="__ALL__")
    supplier_col: Optional[str] = Field(default=None)
    commodity_col: Optional[str] = Field(default=None)
    horizon_months: int = Field(default=6, ge=3, le=12)
    manual_model: Optional[str] = Field(default=None)


def _invalidate_eval_cache(task_name: str, entity_key: str) -> None:
    with _EVAL_CACHE_LOCK:
        stale = [k for k in _EVAL_CACHE if k[0] == task_name and k[1] == entity_key]
        for k in stale:
            _EVAL_CACHE.pop(k, None)
        _EDA_CACHE.pop((task_name, entity_key), None)
    try:
        ensure_mlops_schema()
        with engine.begin() as conn:
            conn.execute(
                evaluation_cache.delete().where(
                    and_(
                        evaluation_cache.c.task_name == task_name,
                        evaluation_cache.c.entity_key == entity_key,
                    )
                )
            )
    except Exception:
        pass


def _forecast_data_version(task_name: str) -> str:
    try:
        with engine.connect() as conn:
            synth_ts = conn.execute(
                text(f'SELECT imported_at FROM "{SYNTHETIC_SCHEMA}".dataset_manifest ORDER BY id DESC LIMIT 1')
            ).scalar_one_or_none()
            if task_name == "commodity_price":
                ext_ts = conn.execute(
                    text("SELECT MAX(updated_at) FROM commodity_intel.commodity_prices")
                ).scalar_one_or_none()
                return f"{synth_ts or 'v1'}|{ext_ts or '0'}"
            return str(synth_ts or "v1")
    except Exception:
        return "v1"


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


def _get_or_compute_evaluation(
    *,
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
    walk_forward_horizon: int = 6,
    n_walk_forward_folds: int = 3,
    models: Optional[str] = None,
    include_walk_forward: bool = True,
    refresh: bool = False,
) -> Dict[str, Any]:
    if task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{task_name}`.")

    model_list = [m.strip() for m in models.split(",") if m.strip()] if models else None
    cache_key = (
        task_name,
        entity_key,
        walk_forward_horizon,
        n_walk_forward_folds,
        tuple(model_list or []),
        bool(include_walk_forward),
    )

    if not refresh:
        with _EVAL_CACHE_LOCK:
            if cache_key in _EVAL_CACHE:
                return _EVAL_CACHE[cache_key]

    data_ver = _forecast_data_version(task_name)
    db_cache_key = (
        f"{task_name}|{entity_key}|{walk_forward_horizon}|{n_walk_forward_folds}|"
        f"{','.join(model_list or [])}|wf={int(include_walk_forward)}|{data_ver}"
    )

    if not refresh:
        try:
            ensure_mlops_schema()
            with engine.connect() as conn:
                row = conn.execute(
                    select(evaluation_cache.c.payload).where(evaluation_cache.c.cache_key == db_cache_key)
                ).scalar_one_or_none()
            if isinstance(row, dict) and row.get("holdout_ranking"):
                with _EVAL_CACHE_LOCK:
                    _EVAL_CACHE[cache_key] = row
                return row
        except Exception:
            pass

    try:
        res = evaluate_task_and_entity(
            task_name=task_name,
            entity_key=entity_key,
            candidate_models=model_list,
            walk_forward_horizon=walk_forward_horizon,
            n_walk_forward_folds=n_walk_forward_folds,
            include_explanations=True,
            include_walk_forward=include_walk_forward,
        )
        for r in res.get("holdout_ranking") or []:
            r.pop("_forecast_output", None)
        with _EVAL_CACHE_LOCK:
            _EVAL_CACHE[cache_key] = res
        try:
            ensure_mlops_schema()
            with engine.begin() as conn:
                conn.execute(evaluation_cache.delete().where(evaluation_cache.c.cache_key == db_cache_key))
                conn.execute(
                    evaluation_cache.insert().values(
                        cache_key=db_cache_key,
                        task_name=task_name,
                        entity_key=entity_key,
                        payload=res,
                        updated_at=utc_now(),
                    )
                )
        except Exception:
            pass
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/evaluate")
def evaluate_forecast_task(
    task_name: str = Query(default="demand_qty"),
    entity_key: str = Query(default="portfolio"),
    walk_forward_horizon: int = Query(default=6, ge=3, le=12),
    n_walk_forward_folds: int = Query(default=3, ge=2, le=5),
    models: Optional[str] = Query(default=None, description="Optional comma-separated model names"),
    include_walk_forward: bool = Query(default=True),
    refresh: bool = Query(default=False),
) -> Dict[str, Any]:
    return _get_or_compute_evaluation(
        task_name=task_name,
        entity_key=entity_key,
        walk_forward_horizon=walk_forward_horizon,
        n_walk_forward_folds=n_walk_forward_folds,
        models=models,
        include_walk_forward=include_walk_forward,
        refresh=refresh,
    )


@router.post("/preview")
def preview_single_forecast_model(req: PreviewModelRequest) -> Dict[str, Any]:
    """
    Exploratory single-model forecast preview ("Try a Model").

    Strictly isolated from benchmark rankings, champion promotion, and MLflow logs.
    """
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        return preview_candidate_model(
            task_name=req.task_name,
            entity_key=req.entity_key,
            model_name=req.model_name,
            horizon=req.horizon,
            include_explanations=True,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/evaluate/async", status_code=202)
def evaluate_forecast_task_async(
    req: EvaluateAsyncRequest,
) -> Dict[str, Any]:
    """Dispatch heavy multi-model holdout + walk-forward evaluation to background worker pool."""
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    models_csv = ",".join(req.models) if req.models else None
    return JOB_MANAGER.submit(
        job_type="forecast_evaluate",
        params=req.model_dump(),
        fn=lambda: _get_or_compute_evaluation(
            task_name=req.task_name,
            entity_key=req.entity_key,
            walk_forward_horizon=req.walk_forward_horizon,
            n_walk_forward_folds=req.n_walk_forward_folds,
            models=models_csv,
            refresh=True,
        ),
        requested_by="workspace",
    )


@router.post("/experiments/run")
def run_registered_experiment(
    req: ExperimentRunRequest,
) -> Dict[str, Any]:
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
def trigger_drift_check(
    req: DriftCheckRequest,
) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        return compute_and_store_drift_report(task_name=req.task_name, entity_key=req.entity_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/mlops/retrain")
def trigger_safe_retraining(
    req: RetrainRequest,
) -> Dict[str, Any]:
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


@router.post("/mlops/promote")
def promote_candidate_endpoint(
    req: PromoteRunRequest,
) -> Dict[str, Any]:
    try:
        return promote_experiment_run(req.run_id, allow_override=req.allow_override)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/mlops/rollback")
def rollback_champion_endpoint(
    req: RollbackRequest,
) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        return rollback_champion(req.task_name, req.entity_key, target_registry_id=req.target_registry_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/mlops/schedules")
def list_retrain_schedules(
    task_name: Optional[str] = Query(default=None),
    entity_key: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    return {"schedules": RETRAIN_MANAGER.list_schedules(task_name=task_name, entity_key=entity_key)}


@router.post("/mlops/schedules")
def configure_retrain_schedule(
    req: ScheduleConfigRequest,
) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    return {
        "schedule": RETRAIN_MANAGER.configure_schedule(
            task_name=req.task_name,
            entity_key=req.entity_key,
            interval_minutes=req.interval_minutes,
            enabled=req.enabled,
        )
    }


@router.get("/preprocessing/inspect")
def inspect_preprocessing(
    task_name: str = Query(default="demand_qty"),
    entity_key: str = Query(default="portfolio"),
) -> Dict[str, Any]:
    if task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{task_name}`.")
    try:
        return inspect_entity_data_quality(task_name=task_name, entity_key=entity_key)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/preprocessing/preview")
def preview_preprocessing(req: PreprocessingPreviewRequest) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    try:
        return preview_preprocessing_effects(
            task_name=req.task_name,
            entity_key=req.entity_key,
            clip_outliers=req.clip_outliers,
            outlier_z_threshold=req.outlier_z_threshold,
            missing_strategy=req.missing_strategy,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/optional-models")
def list_optional_models_status(history_months: int = Query(default=81, ge=1, le=500)) -> Dict[str, Any]:
    return {"optional_models": get_optional_models_status(history_months=history_months)}


@router.post("/optional-models/run")
def run_optional_model_endpoint(req: OptionalModelRunRequest) -> Dict[str, Any]:
    if req.task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{req.task_name}`.")
    panel = load_monthly_series(task_name=req.task_name, entity_key=req.entity_key)
    if len(panel) < 24:
        raise HTTPException(status_code=400, detail="Insufficient series length.")
    train_y = panel["y"].astype(float).values[:-req.horizon]
    try:
        return run_optional_pytorch_sequence(req.model_key, train_y, req.horizon)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/export")
def export_forecast_results(
    task_name: str = Query(default="demand_qty"),
    entity_key: str = Query(default="portfolio"),
    model: Optional[str] = Query(default=None),
    horizon_months: int = Query(default=12, ge=3, le=12),
    format: str = Query(default="csv", pattern="^(csv|xlsx)$"),
) -> StreamingResponse:
    if task_name not in VALID_TASKS:
        raise HTTPException(status_code=400, detail=f"Invalid task_name `{task_name}`.")

    ev = _get_or_compute_evaluation(task_name=task_name, entity_key=entity_key)
    ranking = ev.get("holdout_ranking") or []
    if not ranking:
        raise HTTPException(status_code=404, detail="No forecast models evaluated for export.")

    chosen = next((r for r in ranking if r["model"] == model), None) if model else ranking[0]
    if chosen is None and model and model in MODEL_CATALOG:
        ev = _get_or_compute_evaluation(task_name=task_name, entity_key=entity_key, models=model)
        ranking = ev.get("holdout_ranking") or ranking
        chosen = next((r for r in ranking if r["model"] == model), None)
    if chosen is None:
        chosen = ranking[0]
    mkey = chosen["model"]
    preds = (ev.get("holdout_predictions") or [])[:horizon_months]

    safe_entity = "".join(c if c.isalnum() or c in "-_" else "_" for c in entity_key)
    filename_base = f"ecco_forecast_{task_name}_{safe_entity}_{mkey}"

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "task_name",
            "entity_key",
            "model",
            "month",
            "actual_value",
            "predicted_value",
            "lower_80",
            "upper_80",
            "lower_95",
            "upper_95",
            "holdout_wape_pct",
            "mae",
            "rmse",
            "smape_pct",
            "bias_pct",
        ])
        met = chosen["metrics"]
        for p in preds:
            writer.writerow([
                sanitize_csv_cell(task_name),
                sanitize_csv_cell(entity_key),
                sanitize_csv_cell(mkey),
                sanitize_csv_cell(p.get("month")),
                p.get("actual"),
                p.get(mkey),
                p.get(f"{mkey}__l80"),
                p.get(f"{mkey}__u80"),
                p.get(f"{mkey}__l95"),
                p.get(f"{mkey}__u95"),
                met.get("WAPE_pct"),
                met.get("MAE"),
                met.get("RMSE"),
                met.get("sMAPE_pct"),
                met.get("bias_pct"),
            ])
        csv_bytes = io.BytesIO(buf.getvalue().encode("utf-8"))
        return StreamingResponse(
            csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.csv"'},
        )

    # Multi-sheet Excel export using openpyxl
    from openpyxl import Workbook

    wb = Workbook()
    ws_pred = wb.active
    ws_pred.title = "Predictions & Intervals"
    ws_pred.append([
        "Task", "Entity", "Selected Model", "Month", "Actual", "Predicted",
        "Lower 80%", "Upper 80%", "Lower 95%", "Upper 95%",
    ])
    for p in preds:
        ws_pred.append([
            task_name,
            entity_key,
            chosen["label"],
            p.get("month"),
            p.get("actual"),
            p.get(mkey),
            p.get(f"{mkey}__l80"),
            p.get(f"{mkey}__u80"),
            p.get(f"{mkey}__l95"),
            p.get(f"{mkey}__u95"),
        ])

    ws_met = wb.create_sheet("Model Comparison")
    ws_met.append([
        "Rank", "Model", "Family", "Holdout WAPE %", "MAE", "RMSE",
        "Non-Zero MAPE %", "sMAPE %", "MASE", "Bias %", "PICP 80 %", "Interval Method",
    ])
    for idx, row in enumerate(ranking, start=1):
        rm = row["metrics"]
        ws_met.append([
            idx,
            row["label"],
            row["model_family"],
            rm.get("WAPE_pct"),
            rm.get("MAE"),
            rm.get("RMSE"),
            rm.get("MAPE_nonzero_pct") or rm.get("MAPE_zero_safe_pct"),
            rm.get("sMAPE_pct"),
            rm.get("MASE"),
            rm.get("bias_pct"),
            rm.get("PICP_80_pct"),
            row.get("interval_method"),
        ])

    ws_shap = wb.create_sheet("SHAP Importance")
    ws_shap.append(["Model", "Feature", "Category", "Mean |SHAP|", "Share %", "Direction"])
    expl = chosen.get("explainability") or {}
    for g in expl.get("global_importance") or []:
        ws_shap.append([
            chosen["label"],
            g.get("feature"),
            g.get("category"),
            g.get("mean_abs_shap"),
            g.get("importance_share_pct") or g.get("share_pct"),
            g.get("direction"),
        ])

    out_bytes = io.BytesIO()
    wb.save(out_bytes)
    out_bytes.seek(0)
    return StreamingResponse(
        out_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename_base}.xlsx"'},
    )


@router.post("/datasets/inspect")
async def upload_and_inspect_dataset(
    file: UploadFile = File(...),
) -> Dict[str, Any]:
    raw = await file.read()
    settings = get_settings()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > settings.max_upload_size_mb * 1024 * 1024:
        raise HTTPException(
            status_code=400,
            detail=f"File exceeds {settings.max_upload_size_mb} MB limit.",
        )
    try:
        return inspect_uploaded_dataset(raw, file.filename or "dataset.csv")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/datasets/analyze")
def run_adaptive_dataset_analysis(
    req: DatasetAnalyzeRequest,
) -> Dict[str, Any]:
    try:
        return analyze_uploaded_dataset(
            dataset_id=req.dataset_id,
            date_col=req.date_col,
            target_col=req.target_col,
            entity_col=req.entity_col,
            entity_value=req.entity_value,
            supplier_col=req.supplier_col,
            commodity_col=req.commodity_col,
            horizon_months=req.horizon_months,
            manual_model=req.manual_model,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
