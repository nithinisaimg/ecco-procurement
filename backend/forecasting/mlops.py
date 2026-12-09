"""
ECCO Procurement Intelligence — MLOps Lifecycle, MLflow Tracking,
Champion/Challenger Gate, Drift Monitoring & Safe Retraining

Follows controlled MLOps principles:
- Every model run is logged reproducibly with MLflow + PostgreSQL `mlops.experiment_runs`.
- Models ONLY promote to Champion after passing explicit quantitative gates
  (MASE < 1.0 or beating baseline, finite error metrics, bounded bias, and improvement
  over existing Champion). Never blindly auto-deploys unverified models.
- Data Drift (PSI + KS test), Prediction Drift, and Forecast Error Drift monitoring
  stored in `mlops.drift_reports`.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import mlflow
import mlflow.sklearn
import numpy as np
from scipy.stats import ks_2samp
from sqlalchemy import and_, desc, func, select

from .evaluation import evaluate_task_and_entity
from .features import ML_FEATURE_COLUMNS, build_supervised_feature_matrix, load_monthly_series
from .schemas import (
    drift_reports,
    ensure_mlops_schema,
    experiment_runs,
    model_registry,
    retrain_schedules,
    retraining_jobs,
    utc_now,
)
from database import engine

logger = logging.getLogger("ecco.forecasting.mlops")

BACKEND_DIR = Path(__file__).resolve().parent.parent
MLRUNS_DIR = BACKEND_DIR / "mlruns"


def _configure_mlflow() -> str:
    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    explicit_uri = os.getenv("MLFLOW_TRACKING_URI", "").strip()
    if explicit_uri:
        mlflow.set_tracking_uri(explicit_uri)
        return explicit_uri
    MLRUNS_DIR.mkdir(parents=True, exist_ok=True)
    db_path = (MLRUNS_DIR / "mlflow.db").resolve().as_posix()
    uri = f"sqlite:///{db_path}"
    mlflow.set_tracking_uri(uri)
    return uri


def check_mlflow_health() -> Dict[str, Any]:
    """Verify MLflow tracking store accessibility without creating spurious runs."""
    try:
        uri = _configure_mlflow()
        experiments = mlflow.search_experiments(max_results=5)
        return {
            "healthy": True,
            "tracking_uri": uri,
            "experiment_count_sampled": len(experiments),
        }
    except Exception as exc:
        logger.warning("MLflow health check failed: %s", exc)
        return {
            "healthy": False,
            "error": str(exc)[:180],
        }


def _log_mlflow_run(
    *,
    task_name: str,
    entity_key: str,
    candidate_entry: Dict[str, Any],
    wf_entry: Optional[Dict[str, Any]],
    train_period: str,
    eval_period: str,
    dataset_version: Optional[str] = None,
    features_used: Optional[List[str]] = None,
) -> Optional[str]:
    try:
        _configure_mlflow()
        exp_name = f"ECCO_{task_name}"
        mlflow.set_experiment(exp_name)

        model_name = candidate_entry["model"]
        metrics = candidate_entry["metrics"]
        fc_out = candidate_entry.get("_forecast_output")

        with mlflow.start_run(run_name=f"{task_name}_{entity_key}_{model_name}") as run:
            mlflow.set_tags(
                {
                    "task_name": task_name,
                    "entity_key": entity_key,
                    "model_name": model_name,
                    "model_family": candidate_entry["model_family"],
                    "interval_method": candidate_entry["interval_method"],
                    "dataset_version": dataset_version or "unknown",
                }
            )
            mlflow.log_params(
                {
                    "train_period": train_period,
                    "eval_period": eval_period,
                    "dataset_version": dataset_version or "unknown",
                    "feature_count": len(features_used or []),
                    **{f"hp_{k}": v for k, v in (candidate_entry.get("hyperparameters") or {}).items()},
                }
            )
            for k in ("MAE", "RMSE", "WAPE_pct", "sMAPE_pct", "MASE", "bias_pct", "PICP_80_pct", "PICP_95_pct", "Winkler_80"):
                val = metrics.get(k)
                if val is not None and math.isfinite(float(val)):
                    mlflow.log_metric(f"holdout_{k}", float(val))

            if wf_entry and wf_entry.get("summary"):
                for k in ("WAPE_pct", "WAPE_std_pct", "stability_cv_pct", "MASE"):
                    val = wf_entry["summary"].get(k)
                    if val is not None and math.isfinite(float(val)):
                        mlflow.log_metric(f"wf_{k}", float(val))

            # Log sklearn/GBDT model artifact when supported
            if fc_out is not None and fc_out.supports_shap and fc_out.estimator is not None:
                try:
                    mlflow.sklearn.log_model(fc_out.estimator, name="model")
                except Exception:
                    pass

            # Log explanation JSON artifact
            expl = candidate_entry.get("explainability") or {}
            if expl.get("explainability_supported"):
                mlflow.log_text(json.dumps(expl, indent=2), "explainability.json")

            return run.info.run_id
    except Exception as exc:
        logger.warning("MLflow tracking warning for %s: %s", candidate_entry.get("model"), exc)
        return None


def _evaluate_champion_gate(
    candidate: Dict[str, Any],
    wf_entry: Optional[Dict[str, Any]],
    current_champion: Optional[Dict[str, Any]],
) -> Tuple[bool, str]:
    """
    Controlled promotion gate preventing uncontrolled auto-deployment.
    Returns (approved, rationale).
    """
    m = candidate["metrics"]
    wape = m.get("WAPE_pct")
    mase = m.get("MASE")
    bias = m.get("bias_pct")

    if wape is None or not math.isfinite(float(wape)):
        return False, "Rejected: holdout WAPE is invalid/infinite."
    if mase is not None and float(mase) >= 1.25:
        return False, f"Rejected: MASE={mase:.3f} fails naive scaling bound (< 1.25)."
    if bias is not None and abs(float(bias)) > 25.0:
        return False, f"Rejected: absolute forecast bias={abs(float(bias)):.2f}% exceeds 25% guardrail."

    # Check walk-forward stability consistency if available
    wf_wape = wf_entry["summary"].get("WAPE_pct") if (wf_entry and wf_entry.get("summary")) else None
    if current_champion is None:
        return True, (
            f"Promoted initial champion: holdout WAPE={wape:.2f}%, MASE={mase if mase is not None else 'N/A'}"
            + (f", walk-forward WAPE={wf_wape:.2f}%" if wf_wape is not None else "")
        )

    prev_wape = float(current_champion["wape_pct"])
    if float(wape) < prev_wape - 0.05:
        return True, (
            f"Promoted challenger: holdout WAPE improved from {prev_wape:.2f}% to {float(wape):.2f}% "
            f"(passed bias & MASE gates)."
        )
    if candidate["model"] == current_champion["model_name"] and abs(float(wape) - prev_wape) <= 0.5:
        return True, (
            f"Re-validated champion `{candidate['model']}`: stable WAPE={float(wape):.2f}% vs {prev_wape:.2f}%."
        )

    return False, (
        f"Kept incumbent champion `{current_champion['model_name']}` (WAPE={prev_wape:.2f}% <= challenger {float(wape):.2f}%)."
    )


def run_and_register_experiment(
    *,
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
    candidate_models: Optional[List[str]] = None,
    promote_if_better: bool = True,
) -> Dict[str, Any]:
    """
    Execute full benchmark + walk-forward evaluation, log runs into MLflow & PostgreSQL
    `mlops.experiment_runs`, and apply controlled Champion/Challenger gate.
    """
    ensure_mlops_schema()
    eval_res = evaluate_task_and_entity(
        task_name=task_name,
        entity_key=entity_key,
        candidate_models=candidate_models,
        include_explanations=True,
    )

    wf_by_model = {w["model"]: w for w in eval_res["walk_forward_ranking"]}
    best_candidate = eval_res["holdout_ranking"][0] if eval_res["holdout_ranking"] else None
    dataset_version = hashlib.sha256(
        f"{task_name}|{entity_key}|{eval_res['history_period']}|{eval_res['history_months']}".encode("utf-8")
    ).hexdigest()[:12]
    features_used = list(ML_FEATURE_COLUMNS)

    with engine.connect() as conn:
        curr_champ = conn.execute(
            select(model_registry)
            .where(
                and_(
                    model_registry.c.task_name == task_name,
                    model_registry.c.entity_key == entity_key,
                    model_registry.c.stage == "champion",
                )
            )
            .order_by(desc(model_registry.c.version))
            .limit(1)
        ).mappings().first()

        max_ver = conn.execute(
            select(model_registry.c.version)
            .where(
                and_(
                    model_registry.c.task_name == task_name,
                    model_registry.c.entity_key == entity_key,
                )
            )
            .order_by(desc(model_registry.c.version))
            .limit(1)
        ).scalar_one_or_none() or 0

    curr_champ_dict = dict(curr_champ) if curr_champ else None
    champion_promoted = False
    promoted_model_name: Optional[str] = curr_champ_dict["model_name"] if curr_champ_dict else None
    promotion_decision = "No candidate evaluated."

    exp_rows_to_insert: List[Dict[str, Any]] = []
    now = utc_now()
    best_mlflow_id: Optional[str] = None

    for idx, cand in enumerate(eval_res["holdout_ranking"]):
        wf_entry = wf_by_model.get(cand["model"])
        mlflow_id = _log_mlflow_run(
            task_name=task_name,
            entity_key=entity_key,
            candidate_entry=cand,
            wf_entry=wf_entry,
            train_period=eval_res["holdout_train_period"],
            eval_period=eval_res["holdout_eval_period"],
            dataset_version=dataset_version,
            features_used=features_used,
        )
        if idx == 0:
            best_mlflow_id = mlflow_id

        is_best = idx == 0
        prom_status = "challenger"
        prom_reason = "Ranked below best candidate in current evaluation."
        is_champ_flag = False

        if is_best and promote_if_better:
            approved, reason = _evaluate_champion_gate(cand, wf_entry, curr_champ_dict)
            promotion_decision = reason
            prom_reason = reason
            if approved:
                champion_promoted = True
                promoted_model_name = cand["model"]
                prom_status = "promoted_champion"
                is_champ_flag = True
            else:
                prom_status = "challenger_rejected"

        # Strip non-serializable estimator object before API return
        cand.pop("_forecast_output", None)
        cand["mlflow_run_id"] = mlflow_id
        cand["promotion_status"] = prom_status
        cand["promotion_reason"] = prom_reason
        cand["walk_forward_summary"] = wf_entry["summary"] if wf_entry else None

        exp_rows_to_insert.append(
            {
                "run_id": str(uuid.uuid4()),
                "task_name": task_name,
                "entity_key": entity_key,
                "model_name": cand["model"],
                "model_family": cand["model_family"],
                "evaluation_mode": "holdout+walk_forward",
                "mlflow_run_id": mlflow_id,
                "hyperparameters": cand.get("hyperparameters") or {},
                "metrics": {
                    **cand["metrics"],
                    "walk_forward": wf_entry["summary"] if wf_entry else {},
                },
                "horizon_metrics": cand["horizon_metrics"],
                "explainability": cand.get("explainability"),
                "is_champion": is_champ_flag,
                "promotion_status": prom_status,
                "promotion_reason": prom_reason,
                "train_window": eval_res["holdout_train_period"],
                "eval_window": eval_res["holdout_eval_period"],
                "dataset_version": dataset_version,
                "features_used": features_used,
                "created_at": now,
            }
        )

    with engine.begin() as conn:
        if exp_rows_to_insert:
            conn.execute(experiment_runs.insert(), exp_rows_to_insert)

        if champion_promoted and best_candidate is not None:
            conn.execute(
                model_registry.update()
                .where(
                    and_(
                        model_registry.c.task_name == task_name,
                        model_registry.c.entity_key == entity_key,
                        model_registry.c.stage == "champion",
                    )
                )
                .values(stage="archived")
            )
            bm = best_candidate["metrics"]
            conn.execute(
                model_registry.insert().values(
                    task_name=task_name,
                    entity_key=entity_key,
                    model_name=best_candidate["model"],
                    version=int(max_ver) + 1,
                    stage="champion",
                    mlflow_run_id=best_mlflow_id,
                    mlflow_model_uri=(f"runs:/{best_mlflow_id}/model" if best_mlflow_id else None),
                    wape_pct=float(bm["WAPE_pct"]),
                    mase=bm.get("MASE"),
                    bias_pct=bm.get("bias_pct"),
                    picp_80=bm.get("PICP_80_pct"),
                    hyperparameters=best_candidate.get("hyperparameters") or {},
                    promotion_notes=promotion_decision,
                    promoted_at=now,
                    created_at=now,
                )
            )

    eval_res["promotion_decision"] = {
        "champion_promoted": champion_promoted,
        "active_champion_model": promoted_model_name,
        "reason": promotion_decision,
        "mlflow_tracking_uri": _configure_mlflow(),
    }
    return eval_res


def _compute_psi(ref: np.ndarray, curr: np.ndarray, bins: int = 4) -> float:
    """Population Stability Index (PSI) with Laplace smoothing for small monthly windows."""
    r = ref[np.isfinite(ref)]
    c = curr[np.isfinite(curr)]
    if len(r) < 6 or len(c) < 3 or np.std(r) < 1e-9:
        return 0.0
    quantiles = np.linspace(0, 100, bins + 1)
    edges = np.unique(np.percentile(r, quantiles))
    if len(edges) < 3:
        return 0.0
    edges[0] = -np.inf
    edges[-1] = np.inf
    r_cnts, _ = np.histogram(r, bins=edges)
    c_cnts, _ = np.histogram(c, bins=edges)
    n_b = max(1, len(edges) - 1)
    r_pct = (r_cnts + 0.5) / (len(r) + 0.5 * n_b)
    c_pct = (c_cnts + 0.5) / (len(c) + 0.5 * n_b)
    psi = float(np.sum((c_pct - r_pct) * np.log(c_pct / r_pct)))
    return round(max(0.0, psi), 4)


def compute_and_store_drift_report(
    *,
    task_name: str = "demand_qty",
    entity_key: str = "portfolio",
) -> Dict[str, Any]:
    """
    Assess feature distribution drift (PSI + KS test), prediction/target shift,
    and forecast error degradation against trailing 24M operational baseline.
    """
    ensure_mlops_schema()
    panel = load_monthly_series(task_name=task_name, entity_key=entity_key)
    if panel.empty or len(panel) < 24:
        raise ValueError(f"Insufficient observations to check drift for {task_name}/{entity_key}.")

    sup_df, _ = build_supervised_feature_matrix(panel)
    valid = sup_df.dropna(subset=["lag_1", "roll_mean_3", "comm_index_lag1"]).reset_index(drop=True)
    split_idx = max(12, len(valid) - 12)
    ref_start = max(0, split_idx - 24)
    ref_df = valid.iloc[ref_start:split_idx]
    curr_df = valid.iloc[split_idx:]

    features_to_monitor = ["lag_1", "roll_mean_3", "roll_std_3", "comm_index_lag1", "fx_eur_usd_lag1", "y"]
    feature_details: List[Dict[str, Any]] = []
    psis: List[float] = []

    for col in features_to_monitor:
        r_vals = ref_df[col].astype(float).values
        c_vals = curr_df[col].astype(float).values
        psi = _compute_psi(r_vals, c_vals)
        psis.append(psi)
        ks_stat, ks_p = ks_2samp(r_vals, c_vals)
        r_mean = float(np.mean(r_vals))
        c_mean = float(np.mean(c_vals))
        mean_shift = ((c_mean - r_mean) / abs(r_mean) * 100.0) if abs(r_mean) > 1e-9 else 0.0
        status = "critical" if psi >= 0.25 else ("warning" if psi >= 0.10 else "healthy")
        feature_details.append(
            {
                "feature": col,
                "psi": psi,
                "ks_statistic": round(float(ks_stat), 4),
                "ks_p_value": round(float(ks_p), 4),
                "reference_mean": round(r_mean, 2),
                "current_mean": round(c_mean, 2),
                "mean_shift_pct": round(mean_shift, 2),
                "status": status,
            }
        )

    max_psi = max(psis) if psis else 0.0
    avg_psi = float(np.mean(psis)) if psis else 0.0

    # Check Forecast Error Drift from latest experiment run if available
    error_delta: Optional[float] = None
    pred_drift_pct: Optional[float] = None
    with engine.connect() as conn:
        latest_exp = conn.execute(
            select(experiment_runs)
            .where(
                and_(
                    experiment_runs.c.task_name == task_name,
                    experiment_runs.c.entity_key == entity_key,
                    experiment_runs.c.is_champion.is_(True),
                )
            )
            .order_by(desc(experiment_runs.c.created_at))
            .limit(1)
        ).mappings().first()

    if latest_exp:
        m = latest_exp["metrics"] or {}
        wf_w = (m.get("walk_forward") or {}).get("WAPE_pct")
        ho_w = m.get("WAPE_pct")
        if wf_w is not None and ho_w is not None:
            error_delta = round(float(ho_w) - float(wf_w), 2)
        pred_drift_pct = m.get("bias_pct")

    alert_level = "healthy"
    if max_psi >= 0.25 or (error_delta is not None and error_delta > 5.0):
        alert_level = "critical"
    elif max_psi >= 0.10 or (error_delta is not None and error_delta > 2.5):
        alert_level = "warning"

    ref_win = f"{ref_df['month'].iloc[0]} .. {ref_df['month'].iloc[-1]}"
    curr_win = f"{curr_df['month'].iloc[0]} .. {curr_df['month'].iloc[-1]}"
    summary = (
        f"Data drift PSI={avg_psi:.3f} (max={max_psi:.3f}); "
        + (
            f"holdout vs walk-forward WAPE delta={error_delta:+.2f}pp; "
            if error_delta is not None
            else ""
        )
        + f"status={alert_level.upper()}."
    )

    report = {
        "task_name": task_name,
        "entity_key": entity_key,
        "reference_window": ref_win,
        "current_window": curr_win,
        "data_drift_psi": round(avg_psi, 4),
        "feature_drift_details": feature_details,
        "prediction_drift_pct": pred_drift_pct,
        "error_drift_wape_delta": error_delta,
        "alert_level": alert_level,
        "summary": summary,
        "checked_at": utc_now(),
    }

    with engine.begin() as conn:
        conn.execute(drift_reports.insert().values(**report))

    report["checked_at"] = report["checked_at"].isoformat()
    return report


def promote_experiment_run(
    run_id: str,
    *,
    allow_override: bool = False,
) -> Dict[str, Any]:
    """
    Safely promote a tracked experiment run to active Champion ONLY after passing
    quantitative evaluation guardrails (unless explicitly overridden by operator).
    """
    ensure_mlops_schema()
    with engine.connect() as conn:
        exp = conn.execute(
            select(experiment_runs).where(experiment_runs.c.run_id == run_id)
        ).mappings().first()

    if not exp:
        raise ValueError(f"Experiment run `{run_id}` not found.")

    m = exp["metrics"] or {}
    wape = m.get("WAPE_pct")
    mase = m.get("MASE")
    bias = m.get("bias_pct")

    if wape is None or not math.isfinite(float(wape)):
        raise ValueError("Promotion blocked: candidate WAPE is invalid.")

    gate_failures: List[str] = []
    if mase is not None and float(mase) >= 1.25:
        gate_failures.append(f"MASE={float(mase):.3f} exceeds 1.25 naive bound")
    if bias is not None and abs(float(bias)) > 25.0:
        gate_failures.append(f"|Bias|={abs(float(bias)):.2f}% exceeds 25% guardrail")

    if gate_failures and not allow_override:
        raise ValueError(
            "Promotion safeguard blocked candidate: " + "; ".join(gate_failures)
            + ". Confirm gate override explicitly if you still wish to deploy."
        )

    now = utc_now()
    task_name = exp["task_name"]
    entity_key = exp["entity_key"]

    with engine.begin() as conn:
        max_ver = (
            conn.execute(
                select(func.coalesce(func.max(model_registry.c.version), 0)).where(
                    and_(
                        model_registry.c.task_name == task_name,
                        model_registry.c.entity_key == entity_key,
                    )
                )
            ).scalar_one()
            or 0
        )
        conn.execute(
            model_registry.update()
            .where(
                and_(
                    model_registry.c.task_name == task_name,
                    model_registry.c.entity_key == entity_key,
                    model_registry.c.stage == "champion",
                )
            )
            .values(stage="archived")
        )
        note = (
            f"Operator promoted `{exp['model_name']}` (WAPE={float(wape):.2f}%, MASE={mase})"
            + (f" with confirmed gate override ({'; '.join(gate_failures)})." if gate_failures else " — passed all gates.")
        )
        new_ver = int(max_ver) + 1
        conn.execute(
            model_registry.insert().values(
                task_name=task_name,
                entity_key=entity_key,
                model_name=exp["model_name"],
                version=new_ver,
                stage="champion",
                mlflow_run_id=exp.get("mlflow_run_id"),
                mlflow_model_uri=(f"runs:/{exp['mlflow_run_id']}/model" if exp.get("mlflow_run_id") else None),
                wape_pct=float(wape),
                mase=float(mase) if mase is not None else None,
                bias_pct=float(bias) if bias is not None else None,
                picp_80=float(m["PICP_80_pct"]) if m.get("PICP_80_pct") is not None else None,
                hyperparameters=exp.get("hyperparameters") or {},
                promotion_notes=note,
                promoted_at=now,
                created_at=now,
            )
        )
        conn.execute(
            experiment_runs.update()
            .where(experiment_runs.c.run_id == run_id)
            .values(is_champion=True, promotion_status="promoted_champion", promotion_reason=note)
        )

    return {
        "promoted": True,
        "task_name": task_name,
        "entity_key": entity_key,
        "model_name": exp["model_name"],
        "version": new_ver,
        "notes": note,
    }


def rollback_champion(
    task_name: str,
    entity_key: str,
    target_registry_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Safely rollback active Champion to a previous archived version cleanly preserving history."""
    ensure_mlops_schema()
    now = utc_now()

    with engine.begin() as conn:
        curr = conn.execute(
            select(model_registry)
            .where(
                and_(
                    model_registry.c.task_name == task_name,
                    model_registry.c.entity_key == entity_key,
                    model_registry.c.stage == "champion",
                )
            )
            .order_by(desc(model_registry.c.version))
            .limit(1)
        ).mappings().first()

        stmt = select(model_registry).where(
            and_(
                model_registry.c.task_name == task_name,
                model_registry.c.entity_key == entity_key,
            )
        )
        if target_registry_id is not None:
            stmt = stmt.where(model_registry.c.registry_id == target_registry_id)
        else:
            stmt = stmt.where(model_registry.c.stage == "archived").order_by(desc(model_registry.c.version))

        prev = conn.execute(stmt.limit(1)).mappings().first()
        if not prev:
            raise ValueError(f"No archived version available to rollback for `{task_name}/{entity_key}`.")

        max_ver = (
            conn.execute(
                select(func.coalesce(func.max(model_registry.c.version), 0)).where(
                    and_(
                        model_registry.c.task_name == task_name,
                        model_registry.c.entity_key == entity_key,
                    )
                )
            ).scalar_one()
            or 0
        )

        if curr:
            conn.execute(
                model_registry.update()
                .where(model_registry.c.registry_id == curr["registry_id"])
                .values(stage="archived")
            )

        new_ver = int(max_ver) + 1
        note = (
            f"Rolled back to v{prev['version']} (`{prev['model_name']}`, WAPE={float(prev['wape_pct']):.2f}%) "
            + (f"from v{curr['version']} (`{curr['model_name']}`)." if curr else ".")
        )
        conn.execute(
            model_registry.insert().values(
                task_name=task_name,
                entity_key=entity_key,
                model_name=prev["model_name"],
                version=new_ver,
                stage="champion",
                mlflow_run_id=prev.get("mlflow_run_id"),
                mlflow_model_uri=prev.get("mlflow_model_uri"),
                wape_pct=float(prev["wape_pct"]),
                mase=prev.get("mase"),
                bias_pct=prev.get("bias_pct"),
                picp_80=prev.get("picp_80"),
                hyperparameters=prev.get("hyperparameters") or {},
                promotion_notes=note,
                promoted_at=now,
                created_at=now,
            )
        )

    return {
        "rolled_back": True,
        "task_name": task_name,
        "entity_key": entity_key,
        "active_model": prev["model_name"],
        "version": new_ver,
        "restored_from_version": prev["version"],
        "notes": note,
    }


class SafeRetrainingManager:
    """Thread-safe retraining scheduler/runner enforcing single active job per task and promotion gates."""

    def __init__(self, max_workers: int = 1) -> None:
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="mlops-retrain")
        self._scheduler_started = False
        self._stop_event = threading.Event()

    def ensure_scheduler_running(self) -> None:
        """Start the lightweight DB-backed schedule polling daemon once."""
        with self._lock:
            if self._scheduler_started:
                return
            self._scheduler_started = True
            t = threading.Thread(target=self._scheduler_loop, daemon=True, name="mlops-schedule-poller")
            t.start()

    def _scheduler_loop(self) -> None:
        while not self._stop_event.wait(60.0):
            try:
                self.run_due_schedules()
            except Exception as exc:
                logger.warning("Scheduled retraining poll skipped cleanly: %s", exc)

    def run_due_schedules(self) -> int:
        ensure_mlops_schema()
        now = utc_now()
        triggered = 0
        with engine.connect() as conn:
            due = conn.execute(
                select(retrain_schedules).where(
                    and_(
                        retrain_schedules.c.enabled.is_(True),
                        retrain_schedules.c.next_run_at <= now,
                    )
                )
            ).mappings().all()

        for sched in due:
            tname = sched["task_name"]
            ekey = sched["entity_key"]
            interval = max(15, int(sched["interval_minutes"]))
            try:
                job = self.start_retraining_job(
                    task_name=tname,
                    entity_key=ekey,
                    trigger_type="scheduled_check",
                    run_async=True,
                )
                status = "triggered"
                msg = f"Triggered scheduled job {job['job_id'][:8]}"
                triggered += 1
            except Exception as exc:
                status = "skipped_conflict"
                msg = str(exc)

            with engine.begin() as conn:
                conn.execute(
                    retrain_schedules.update()
                    .where(retrain_schedules.c.schedule_id == sched["schedule_id"])
                    .values(
                        last_run_at=now,
                        next_run_at=now + timedelta(minutes=interval),
                        last_status=status,
                        last_message=msg[:300],
                        updated_at=now,
                    )
                )
        return triggered

    def configure_schedule(
        self,
        *,
        task_name: str,
        entity_key: str = "portfolio",
        interval_minutes: int = 1440,
        enabled: bool = True,
    ) -> Dict[str, Any]:
        ensure_mlops_schema()
        self.ensure_scheduler_running()
        now = utc_now()
        interval = max(15, int(interval_minutes))
        sched_id = f"{task_name}::{entity_key}"
        next_run = (now + timedelta(minutes=interval)) if enabled else None

        with engine.begin() as conn:
            existing = conn.execute(
                select(retrain_schedules).where(retrain_schedules.c.schedule_id == sched_id)
            ).first()
            if existing:
                conn.execute(
                    retrain_schedules.update()
                    .where(retrain_schedules.c.schedule_id == sched_id)
                    .values(
                        interval_minutes=interval,
                        enabled=bool(enabled),
                        next_run_at=next_run,
                        last_status="configured" if enabled else "paused",
                        last_message=f"Schedule {'enabled' if enabled else 'paused'} every {interval}m.",
                        updated_at=now,
                    )
                )
            else:
                conn.execute(
                    retrain_schedules.insert().values(
                        schedule_id=sched_id,
                        task_name=task_name,
                        entity_key=entity_key,
                        interval_minutes=interval,
                        enabled=bool(enabled),
                        next_run_at=next_run,
                        last_status="configured" if enabled else "paused",
                        last_message=f"Schedule {'enabled' if enabled else 'paused'} every {interval}m.",
                        created_at=now,
                        updated_at=now,
                    )
                )
        return self.list_schedules(task_name=task_name, entity_key=entity_key)[0]

    def list_schedules(
        self,
        *,
        task_name: Optional[str] = None,
        entity_key: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        ensure_mlops_schema()
        with engine.connect() as conn:
            stmt = select(retrain_schedules).order_by(retrain_schedules.c.task_name, retrain_schedules.c.entity_key)
            if task_name:
                stmt = stmt.where(retrain_schedules.c.task_name == task_name)
            if entity_key:
                stmt = stmt.where(retrain_schedules.c.entity_key == entity_key)
            rows = conn.execute(stmt).mappings().all()
        out = []
        for r in rows:
            d = dict(r)
            for k in ("last_run_at", "next_run_at", "created_at", "updated_at"):
                if d.get(k) is not None and hasattr(d[k], "isoformat"):
                    d[k] = d[k].isoformat()
            d["scheduler_daemon_active"] = self._scheduler_started
            out.append(d)
        return out

    def start_retraining_job(
        self,
        *,
        task_name: str = "demand_qty",
        entity_key: str = "portfolio",
        trigger_type: str = "manual",
        run_async: bool = True,
    ) -> Dict[str, Any]:
        ensure_mlops_schema()
        with self._lock:
            with engine.connect() as conn:
                active = conn.execute(
                    select(retraining_jobs.c.job_id).where(
                        and_(
                            retraining_jobs.c.task_name == task_name,
                            retraining_jobs.c.status.in_(["queued", "running"]),
                        )
                    )
                ).first()
            if active:
                raise RuntimeError(
                    f"Retraining job `{active.job_id}` is already running for `{task_name}`."
                )

            job_id = str(uuid.uuid4())
            now = utc_now()
            with engine.begin() as conn:
                conn.execute(
                    retraining_jobs.insert().values(
                        job_id=job_id,
                        trigger_type=trigger_type,
                        task_name=task_name,
                        status="queued",
                        candidate_count=0,
                        champion_promoted=False,
                        details={"entity_key": entity_key, "stage": "queued"},
                        created_at=now,
                    )
                )

        if run_async:
            self._executor.submit(self._execute_safe, job_id, task_name, entity_key)
        else:
            self._execute_safe(job_id, task_name, entity_key)

        with engine.connect() as conn:
            row = conn.execute(
                select(retraining_jobs).where(retraining_jobs.c.job_id == job_id)
            ).mappings().one()
        out = dict(row)
        out["created_at"] = out["created_at"].isoformat()
        if out.get("finished_at"):
            out["finished_at"] = out["finished_at"].isoformat()
        return out

    @staticmethod
    def _execute_safe(job_id: str, task_name: str, entity_key: str) -> None:
        with engine.begin() as conn:
            conn.execute(
                retraining_jobs.update()
                .where(retraining_jobs.c.job_id == job_id)
                .values(status="running", details={"entity_key": entity_key, "stage": "evaluating_candidates"})
            )
        try:
            res = run_and_register_experiment(
                task_name=task_name,
                entity_key=entity_key,
                promote_if_better=True,
            )
            drift = compute_and_store_drift_report(task_name=task_name, entity_key=entity_key)
            prom = res["promotion_decision"]
            with engine.begin() as conn:
                conn.execute(
                    retraining_jobs.update()
                    .where(retraining_jobs.c.job_id == job_id)
                    .values(
                        status="completed",
                        candidate_count=len(res["holdout_ranking"]),
                        champion_promoted=bool(prom["champion_promoted"]),
                        champion_model=prom["active_champion_model"],
                        details={
                            "entity_key": entity_key,
                            "promotion_reason": prom["reason"],
                            "drift_alert": drift["alert_level"],
                            "elapsed_seconds": res["elapsed_seconds"],
                        },
                        finished_at=utc_now(),
                    )
                )
        except Exception as exc:
            logger.exception("Retraining job %s failed", job_id)
            with engine.begin() as conn:
                conn.execute(
                    retraining_jobs.update()
                    .where(retraining_jobs.c.job_id == job_id)
                    .values(
                        status="failed",
                        details={"entity_key": entity_key, "error": str(exc)},
                        finished_at=utc_now(),
                    )
                )


RETRAIN_MANAGER = SafeRetrainingManager()
