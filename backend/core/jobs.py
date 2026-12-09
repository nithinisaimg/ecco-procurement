"""
Unified Background Job Runner & Status Store (`public.background_jobs`).

Executes heavy workloads (forecast evaluations, RAG KB rebuilds, retraining sweeps)
off the main HTTP request loop with persistent status, progress, and sanitized errors.
"""

from __future__ import annotations

import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy import Column, DateTime, JSON, String, Text, desc, select, update

from core.logging_config import redact_sensitive_text
from database import Base, engine

logger = logging.getLogger("ecco.jobs")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class BackgroundJobModel(Base):
    __tablename__ = "background_jobs"

    job_id = Column(String(64), primary_key=True)
    job_type = Column(String(64), nullable=False, index=True)
    status = Column(String(24), nullable=False, index=True)  # queued | running | completed | failed
    requested_by = Column(String(255), nullable=True)
    params = Column(JSON, nullable=False, default=dict)
    result = Column(JSON, nullable=True)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now)
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)


def ensure_jobs_table() -> None:
    Base.metadata.create_all(bind=engine, tables=[BackgroundJobModel.__table__])


class BackgroundJobManager:
    """Bounded worker pool submitting asynchronous tasks tracked in PostgreSQL."""

    def __init__(self, max_workers: int = 2) -> None:
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="ecco-job")

    @staticmethod
    def _serialize(row: Any) -> Dict[str, Any]:
        d = dict(row)
        for ts_col in ("created_at", "started_at", "finished_at"):
            if d.get(ts_col) is not None:
                d[ts_col] = d[ts_col].isoformat() + "Z"
        return d

    def submit(
        self,
        *,
        job_type: str,
        params: Dict[str, Any],
        fn: Callable[[], Dict[str, Any]],
        requested_by: Optional[str] = None,
    ) -> Dict[str, Any]:
        ensure_jobs_table()
        job_id = f"job-{uuid.uuid4().hex[:12]}"
        now = _utc_now()
        with engine.begin() as conn:
            conn.execute(
                BackgroundJobModel.__table__.insert().values(
                    job_id=job_id,
                    job_type=job_type,
                    status="queued",
                    requested_by=requested_by,
                    params=params,
                    result=None,
                    error_message=None,
                    created_at=now,
                )
            )
        self._executor.submit(self._run_job, job_id, job_type, fn)
        return self.get_job(job_id) or {"job_id": job_id, "job_type": job_type, "status": "queued"}

    def _run_job(self, job_id: str, job_type: str, fn: Callable[[], Dict[str, Any]]) -> None:
        with engine.begin() as conn:
            conn.execute(
                update(BackgroundJobModel)
                .where(BackgroundJobModel.job_id == job_id)
                .values(status="running", started_at=_utc_now())
            )
        try:
            output = fn()
            with engine.begin() as conn:
                conn.execute(
                    update(BackgroundJobModel)
                    .where(BackgroundJobModel.job_id == job_id)
                    .values(
                        status="completed",
                        result=output,
                        finished_at=_utc_now(),
                    )
                )
        except Exception as exc:
            safe_msg = redact_sensitive_text(str(exc))[:500]
            logger.exception("Background job %s (%s) failed", job_id, job_type)
            with engine.begin() as conn:
                conn.execute(
                    update(BackgroundJobModel)
                    .where(BackgroundJobModel.job_id == job_id)
                    .values(
                        status="failed",
                        error_message=safe_msg,
                        finished_at=_utc_now(),
                    )
                )

    def get_job(self, job_id: str) -> Optional[Dict[str, Any]]:
        ensure_jobs_table()
        with engine.connect() as conn:
            row = conn.execute(
                select(BackgroundJobModel).where(BackgroundJobModel.job_id == job_id)
            ).mappings().first()
        return self._serialize(row) if row else None

    def list_jobs(self, limit: int = 30, job_type: Optional[str] = None) -> List[Dict[str, Any]]:
        ensure_jobs_table()
        stmt = select(BackgroundJobModel).order_by(desc(BackgroundJobModel.created_at)).limit(min(limit, 100))
        if job_type:
            stmt = stmt.where(BackgroundJobModel.job_type == job_type)
        with engine.connect() as conn:
            rows = conn.execute(stmt).mappings().all()
        return [self._serialize(r) for r in rows]


JOB_MANAGER = BackgroundJobManager(max_workers=2)
