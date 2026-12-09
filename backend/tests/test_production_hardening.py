import os
import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("ENV", "test")

import commodity_rag  # noqa: E402
from main import app  # noqa: E402
from database import engine  # noqa: E402
from forecasting.mlops import SafeRetrainingManager, check_mlflow_health  # noqa: E402
from forecasting.schemas import model_registry, retraining_jobs  # noqa: E402


class TestProductionHardening(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_01_liveness_readiness_and_mlflow_health(self) -> None:
        r_live = self.client.get("/api/v1/health/live")
        self.assertEqual(r_live.status_code, 200)
        self.assertEqual(r_live.json()["status"], "alive")

        r_ready = self.client.get("/api/v1/health/ready")
        self.assertEqual(r_ready.status_code, 200)
        ready_json = r_ready.json()
        self.assertEqual(ready_json["status"], "ready")
        self.assertTrue(ready_json["checks"]["postgresql"])
        self.assertTrue(ready_json["checks"]["mlflow_tracking"])

        mlf = check_mlflow_health()
        self.assertTrue(mlf["healthy"])

    def test_02_schema_migrations_and_non_destructive_data_check(self) -> None:
        insp = inspect(engine)
        self.assertTrue(insp.has_table("users", schema="public"))
        self.assertTrue(insp.has_table("refresh_tokens", schema="public"))
        self.assertTrue(insp.has_table("background_jobs", schema="public"))
        self.assertTrue(insp.has_table("kb_index_meta", schema="commodity_intel"))

        exp_cols = {c["name"] for c in insp.get_columns("experiment_runs", schema="mlops")}
        self.assertIn("dataset_version", exp_cols)
        self.assertIn("features_used", exp_cols)

        with engine.connect() as conn:
            row_count = conn.execute(text("SELECT COUNT(*) FROM synthetic.fact_procurement_monthly")).scalar_one()
        self.assertEqual(int(row_count), 174638)

    def test_03_forecasting_preview_isolated_from_champion_and_registry(self) -> None:
        with engine.connect() as conn:
            reg_before = len(conn.execute(select(model_registry)).fetchall())

        r_prev = self.client.post(
            "/api/v1/forecasting/preview",
            json={
                "task_name": "demand_qty",
                "entity_key": "portfolio",
                "model_name": "sarima",
                "horizon": 6,
            },
        )
        self.assertEqual(r_prev.status_code, 200)
        body = r_prev.json()
        self.assertTrue(body["preview_only"])
        self.assertFalse(body["validated"])
        self.assertFalse(body["alters_champion"])
        self.assertEqual(len(body["points"]), 6)

        with engine.connect() as conn:
            reg_after = len(conn.execute(select(model_registry)).fetchall())
        self.assertEqual(reg_before, reg_after)

    def test_04_rag_dimension_alignment_retry_fallback_and_evaluation(self) -> None:
        self.assertIn("96-d SVD vectors", commodity_rag.RETRIEVAL_ARCHITECTURE_ASSESSMENT["pgvector_evaluation"]["reason"])
        self.assertEqual(commodity_rag.EMBEDDING_TARGET_DIM, 96)

        # Simulate OpenAI timeout failure -> deterministic fallback executes gracefully
        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test-fake-key", "GEMINI_API_KEY": ""}, clear=False):
            with patch("commodity_rag.httpx.post", side_effect=httpx.ReadTimeout("Simulated timeout")):
                res = commodity_rag.query_commodity_rag(
                    "Show supplier performance OTIF and on-time delivery",
                    log_query=False,
                )
        self.assertEqual(res["synthesis_mode"], "deterministic_hybrid_rag_sql")
        self.assertTrue(res["sufficient_evidence"])

        # Grounding check blocks script-injected or uncited LLM responses
        self.assertFalse(commodity_rag._is_llm_answer_grounded("<script>alert(1)</script> [World Bank]", [{"doc_id": "x"}], {}))
        self.assertFalse(commodity_rag._is_llm_answer_grounded("Random claim without brackets.", [{"doc_id": "x"}], {}))
        self.assertTrue(commodity_rag._is_llm_answer_grounded("Cotton index is 1.85 $/kg [World Bank, 2026-09-01].", [{"doc_id": "x"}], {}))

        ev = commodity_rag.evaluate_rag_system()
        self.assertGreaterEqual(ev["evaluated_cases"], 6)
        self.assertEqual(ev["metrics"]["adversarial_abstention_rate_pct"], 100.0)
        self.assertIn("avg_latency_ms", ev["metrics"])

    def test_05_async_background_jobs_and_failed_retrain_safety(self) -> None:
        r_job = self.client.post("/api/v1/commodity-intel/rag/rebuild?run_async=true")
        self.assertEqual(r_job.status_code, 200)
        job_id = r_job.json()["job_id"]
        self.assertTrue(job_id.startswith("job-"))

        # Poll job endpoint until finished cleanly
        status_payload = {}
        for _ in range(40):
            r_poll = self.client.get(f"/api/v1/jobs/{job_id}")
            self.assertEqual(r_poll.status_code, 200)
            status_payload = r_poll.json()
            if status_payload["status"] in ("completed", "failed"):
                break
            import time
            time.sleep(0.25)
        self.assertEqual(status_payload["status"], "completed")

        # Verify failed retraining job marks failed cleanly WITHOUT touching model_registry
        fake_job_id = f"failtest-{uuid.uuid4().hex[:8]}"
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        with engine.connect() as conn:
            reg_before = len(conn.execute(select(model_registry)).fetchall())
        with engine.begin() as conn:
            conn.execute(
                retraining_jobs.insert().values(
                    job_id=fake_job_id,
                    trigger_type="manual",
                    task_name="demand_qty",
                    status="queued",
                    candidate_count=0,
                    champion_promoted=False,
                    details={"entity_key": "__UNITTEST_FAILSAFE__"},
                    created_at=now,
                )
            )
        try:
            with patch("forecasting.mlops.run_and_register_experiment", side_effect=RuntimeError("Simulated failure")):
                SafeRetrainingManager._execute_safe(fake_job_id, "demand_qty", "__UNITTEST_FAILSAFE__")
            with engine.connect() as conn:
                job_row = conn.execute(select(retraining_jobs).where(retraining_jobs.c.job_id == fake_job_id)).mappings().one()
                reg_after = len(conn.execute(select(model_registry)).fetchall())
            self.assertEqual(job_row["status"], "failed")
            self.assertEqual(reg_before, reg_after)
        finally:
            with engine.begin() as conn:
                conn.execute(retraining_jobs.delete().where(retraining_jobs.c.job_id == fake_job_id))


if __name__ == "__main__":
    unittest.main(verbosity=2)
