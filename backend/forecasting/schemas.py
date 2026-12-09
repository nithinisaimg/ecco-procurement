"""
PostgreSQL MLOps Schema (`mlops`) for Forecast Experiments, Model Registry,
Drift Monitoring, EDA Snapshots, and Safe Retraining Jobs.

Isolated completely from `public`, `synthetic`, and `commodity_intel` schemas.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Float,
    Index,
    Integer,
    JSON,
    MetaData,
    Table,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB

from database import engine

MLOPS_SCHEMA = "mlops"
mlops_metadata = MetaData(schema=MLOPS_SCHEMA)
JSONVariant = JSON().with_variant(JSONB(), "postgresql")


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


experiment_runs = Table(
    "experiment_runs",
    mlops_metadata,
    Column("run_id", Text, primary_key=True),
    Column("task_name", Text, nullable=False, index=True),  # demand_qty | procurement_qty | procurement_spend | commodity_price
    Column("entity_key", Text, nullable=False, index=True),  # portfolio | SKU:... | CMD:...
    Column("model_name", Text, nullable=False, index=True),
    Column("model_family", Text, nullable=False),  # statistical | ml_tree | ml_linear | intermittent
    Column("evaluation_mode", Text, nullable=False),  # holdout | walk_forward
    Column("mlflow_run_id", Text, nullable=True),
    Column("hyperparameters", JSONVariant, nullable=False),
    Column("metrics", JSONVariant, nullable=False),
    Column("horizon_metrics", JSONVariant, nullable=False),
    Column("explainability", JSONVariant, nullable=True),
    Column("is_champion", Boolean, nullable=False, default=False),
    Column("promotion_status", Text, nullable=False, default="evaluated"),
    Column("promotion_reason", Text, nullable=True),
    Column("train_window", Text, nullable=False),
    Column("eval_window", Text, nullable=False),
    Column("dataset_version", Text, nullable=True),
    Column("features_used", JSONVariant, nullable=True),
    Column("created_at", DateTime, nullable=False, default=utc_now),
)

Index("ix_mlops_exp_task_entity", experiment_runs.c.task_name, experiment_runs.c.entity_key)


model_registry = Table(
    "model_registry",
    mlops_metadata,
    Column("registry_id", BigInteger, primary_key=True, autoincrement=True),
    Column("task_name", Text, nullable=False, index=True),
    Column("entity_key", Text, nullable=False, index=True),
    Column("model_name", Text, nullable=False),
    Column("version", Integer, nullable=False),
    Column("stage", Text, nullable=False, index=True),  # champion | challenger | archived
    Column("mlflow_run_id", Text, nullable=True),
    Column("mlflow_model_uri", Text, nullable=True),
    Column("wape_pct", Float, nullable=False),
    Column("mase", Float, nullable=True),
    Column("bias_pct", Float, nullable=True),
    Column("picp_80", Float, nullable=True),
    Column("hyperparameters", JSONVariant, nullable=False),
    Column("promotion_notes", Text, nullable=False),
    Column("promoted_at", DateTime, nullable=True),
    Column("created_at", DateTime, nullable=False, default=utc_now),
)


drift_reports = Table(
    "drift_reports",
    mlops_metadata,
    Column("report_id", BigInteger, primary_key=True, autoincrement=True),
    Column("task_name", Text, nullable=False, index=True),
    Column("entity_key", Text, nullable=False),
    Column("reference_window", Text, nullable=False),
    Column("current_window", Text, nullable=False),
    Column("data_drift_psi", Float, nullable=False),
    Column("feature_drift_details", JSONVariant, nullable=False),
    Column("prediction_drift_pct", Float, nullable=True),
    Column("error_drift_wape_delta", Float, nullable=True),
    Column("alert_level", Text, nullable=False),  # healthy | warning | critical
    Column("summary", Text, nullable=False),
    Column("checked_at", DateTime, nullable=False, default=utc_now),
)


retraining_jobs = Table(
    "retraining_jobs",
    mlops_metadata,
    Column("job_id", Text, primary_key=True),
    Column("trigger_type", Text, nullable=False),  # manual | scheduled_check | drift_triggered
    Column("task_name", Text, nullable=False),
    Column("status", Text, nullable=False, index=True),  # queued | running | completed | failed
    Column("candidate_count", Integer, nullable=False, default=0),
    Column("champion_promoted", Boolean, nullable=False, default=False),
    Column("champion_model", Text, nullable=True),
    Column("details", JSONVariant, nullable=False),
    Column("created_at", DateTime, nullable=False, default=utc_now),
    Column("finished_at", DateTime, nullable=True),
)


retrain_schedules = Table(
    "retrain_schedules",
    mlops_metadata,
    Column("schedule_id", Text, primary_key=True),
    Column("task_name", Text, nullable=False, index=True),
    Column("entity_key", Text, nullable=False, default="portfolio"),
    Column("interval_minutes", Integer, nullable=False, default=1440),
    Column("enabled", Boolean, nullable=False, default=False),
    Column("last_run_at", DateTime, nullable=True),
    Column("next_run_at", DateTime, nullable=True),
    Column("last_status", Text, nullable=True),
    Column("last_message", Text, nullable=True),
    Column("created_at", DateTime, nullable=False, default=utc_now),
    Column("updated_at", DateTime, nullable=False, default=utc_now),
)

evaluation_cache = Table(
    "evaluation_cache",
    mlops_metadata,
    Column("cache_key", Text, primary_key=True),
    Column("task_name", Text, nullable=False, index=True),
    Column("entity_key", Text, nullable=False, index=True),
    Column("payload", JSONVariant, nullable=False),
    Column("updated_at", DateTime, nullable=False, default=utc_now),
)

Index("ix_mlops_reg_task_entity_stage", model_registry.c.task_name, model_registry.c.entity_key, model_registry.c.stage)
Index("ix_mlops_drift_task_checked", drift_reports.c.task_name, drift_reports.c.checked_at)
Index("ix_mlops_jobs_task_status", retraining_jobs.c.task_name, retraining_jobs.c.status)


def ensure_mlops_schema() -> None:
    with engine.begin() as conn:
        conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {MLOPS_SCHEMA}"))
    mlops_metadata.create_all(bind=engine)
