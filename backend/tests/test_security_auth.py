import os
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("ENV", "test")

from main import app  # noqa: E402
from core.logging_config import InMemoryRateLimiter, redact_sensitive_text  # noqa: E402
from core.security import sanitize_csv_cell  # noqa: E402


class TestSecurityHardening(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_01_open_workspace_access_without_auth_routes(self) -> None:
        # Sign-in/auth endpoints are removed cleanly
        self.assertEqual(self.client.get("/api/v1/auth/session-status").status_code, 404)
        self.assertEqual(
            self.client.post("/api/v1/auth/login", json={"email": "a@b.com", "password": "pw"}).status_code,
            404,
        )
        # Workspace operational endpoints work openly without bearer tokens
        self.assertEqual(self.client.get("/api/v1/jobs").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/logs/audit").status_code, 200)

    def test_02_security_headers_cors_ssrf_and_upload_validation(self) -> None:
        # Security headers on health probe
        r = self.client.get("/api/v1/health/live")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(r.headers.get("X-Frame-Options"), "DENY")
        self.assertIsNotNone(r.headers.get("X-Request-ID"))

        # Explicit CORS denies untrusted origin reflection
        r_cors = self.client.options(
            "/api/v1/health/live",
            headers={"Origin": "https://untrusted-attacker.example", "Access-Control-Request-Method": "GET"},
        )
        self.assertNotEqual(r_cors.headers.get("access-control-allow-origin"), "*")
        self.assertNotEqual(
            r_cors.headers.get("access-control-allow-origin"),
            "https://untrusted-attacker.example",
        )

        # SSRF blocked cleanly
        r_ssrf = self.client.post(
            "/api/v1/sources/test-connection",
            json={"type": "HTTP", "connection_config": {"url": "http://169.254.169.254/latest/meta-data"}},
        )
        self.assertEqual(r_ssrf.status_code, 400)

        # Bad upload extension / fake xlsx rejected
        r_exe = self.client.post(
            "/api/v1/forecasting/datasets/inspect",
            files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
        )
        self.assertEqual(r_exe.status_code, 400)

        r_fake_xlsx = self.client.post(
            "/api/v1/forecasting/datasets/inspect",
            files={"file": ("spoof.xlsx", b"NOT_A_ZIP_HEADER", "application/octet-stream")},
        )
        self.assertEqual(r_fake_xlsx.status_code, 400)

        # CSV formula neutralization
        self.assertEqual(sanitize_csv_cell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0")
        self.assertEqual(sanitize_csv_cell("+SUM(1,2)"), "'+SUM(1,2)")
        self.assertEqual(sanitize_csv_cell("normal_sku"), "normal_sku")

        # Secret redaction filter check
        scrubbed = redact_sensitive_text(
            "Authorization: Bearer eyJhbGciOi.secret.sig postgresql://admin:SuperSecret@db:5432/app"
        )
        self.assertNotIn("eyJhbGciOi", scrubbed)
        self.assertNotIn("SuperSecret", scrubbed)

    def test_03_sliding_window_rate_limiter(self) -> None:
        limiter = InMemoryRateLimiter()
        for _ in range(5):
            ok, _ = limiter.allow("api:10.0.0.1", limit=5, window_seconds=60.0)
            self.assertTrue(ok)
        ok_sixth, retry_after = limiter.allow("api:10.0.0.1", limit=5, window_seconds=60.0)
        self.assertFalse(ok_sixth)
        self.assertGreaterEqual(retry_after, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
