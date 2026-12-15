import os
import ssl
import sys
import tempfile
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("ENV", "test")

from main import app  # noqa: E402
from commodity_sources.registry import (  # noqa: E402
    get_adapter_for_source,
    list_automated_commodity_specs,
)
from commodity_sources.sunsirs import (  # noqa: E402
    ALTERNATIVE_PUBLIC_BENCHMARKS,
    STATUS_ANTIBOT_CHALLENGE,
    STATUS_API_ACCESS_REQUIRED,
    STATUS_CONNECTION_TIMEOUT,
    STATUS_DATA_NOT_FOUND,
    STATUS_HTTP_ERROR,
    STATUS_INGESTION_FAILED,
    STATUS_INGESTION_SUCCESS,
    STATUS_SSL_CERTIFICATE_ERROR,
    SunsirsAdapter,
)


def _mock_client_factory(handler):
    class _MockClient:
        def __init__(self, *args, **kwargs):
            self.verify = kwargs.get("verify", True)

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url, **kwargs):
            return handler(url, verify=self.verify, **kwargs)

    return _MockClient


class TestSunsirsIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)
        cls.adapter = SunsirsAdapter()

    # Scenario 1 (Simulated): Clean HTML table exposed without challenge
    def test_01_simulated_website_accessible_parses_real_table(self) -> None:
        html = """
        <html>
          <head><title>SunSirs Monthly Spot Data</title></head>
          <body>
            <table>
              <tr><th>Date</th><th>Commodity</th><th>Spot Price</th></tr>
              <tr><td>2026-01-01</td><td>Polyester FDY</td><td>7450.50</td></tr>
              <tr><td>2026-02-01</td><td>Polyester FDY</td><td>7520.00</td></tr>
            </table>
          </body>
        </html>
        """

        def handler(url, verify=True, **kwargs):
            self.assertTrue(verify)
            req = httpx.Request("GET", url)
            return httpx.Response(200, text=html, request=req)

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_polyester_fdy",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.classification, STATUS_INGESTION_SUCCESS)
        self.assertEqual(res.ingestion_method, "direct_web")
        self.assertEqual(res.records_fetched, 2)
        self.assertEqual(res.observations[0].normalized_value, Decimal("7450.50"))
        self.assertEqual(res.diagnostics.get("connection_state"), "CONNECTED")

    # Scenario 2 (Simulated): Website unreachable / network connect failure
    def test_02_simulated_website_inaccessible(self) -> None:
        def handler(url, **kwargs):
            raise httpx.ConnectError("Name or service not known", request=httpx.Request("GET", url))

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_polyester_fdy",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "failed")
        self.assertEqual(res.classification, STATUS_HTTP_ERROR)
        self.assertNotEqual(res.classification, STATUS_ANTIBOT_CHALLENGE)
        self.assertEqual(res.records_fetched, 0)

    # Scenario 3 (Simulated): SSL certificate validation failure
    def test_03_simulated_ssl_certificate_error(self) -> None:
        def handler(url, verify=True, **kwargs):
            self.assertTrue(verify)
            ssl_exc = ssl.SSLCertVerificationError(1, "[SSL: CERTIFICATE_VERIFY_FAILED] SEC_E_UNTRUSTED_ROOT")
            err = httpx.ConnectError("TLS certificate verify failed", request=httpx.Request("GET", url))
            err.__cause__ = ssl_exc
            raise err

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_adipic_acid",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "failed")
        self.assertEqual(res.classification, STATUS_SSL_CERTIFICATE_ERROR)
        self.assertEqual(res.error_code, STATUS_SSL_CERTIFICATE_ERROR)
        self.assertIn("TLS", res.error_message or "")

    # Scenario 4 (Simulated): Connection / read timeout is NOT mislabeled as anti-bot
    def test_04_simulated_connection_timeout_not_mislabeled_antibot(self) -> None:
        def handler(url, **kwargs):
            raise httpx.ReadTimeout("Timed out reading response", request=httpx.Request("GET", url))

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_cotton",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "failed")
        self.assertEqual(res.classification, STATUS_CONNECTION_TIMEOUT)
        self.assertNotEqual(res.classification, STATUS_ANTIBOT_CHALLENGE)
        self.assertEqual(res.records_fetched, 0)

    # Scenario 5 (Simulated from exact observed SunSirs HTML + Real probe check)
    def test_05_antibot_hw_check_and_noindex_classification(self) -> None:
        captured_html = (
            '<html><head><meta name="robots" content="noindex,noarchive"></head>'
            '<body><script>(function(_0x1){document.cookie="HW_CHECK=abc; path=/";'
            'setTimeout(function(){location.href=location.href;},300);})("v1");</script>'
            '<p>生意社</p></body></html>'
        )

        def handler(url, **kwargs):
            return httpx.Response(200, text=captured_html, request=httpx.Request("GET", url))

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_polyester_fdy",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "blocked")
        self.assertEqual(res.classification, STATUS_ANTIBOT_CHALLENGE)
        self.assertTrue(res.diagnostics.get("has_hw_check"))
        self.assertTrue(res.diagnostics.get("has_noindex"))
        self.assertEqual(res.records_fetched, 0)
        self.assertEqual(res.fallback_commodity_keys, ALTERNATIVE_PUBLIC_BENCHMARKS["sunsirs_polyester_fdy"])

    # Scenario 6: Valid CSV ingestion (`date,value,unit,currency`) & currency normalization
    def test_06_valid_csv_ingestion_and_normalization(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "sunsirs_polyester_fdy.csv"
            csv_path.write_text(
                "date,value,unit,currency\n"
                "2025-01-01,7150.25,RMB/mt,RMB\n"
                "2025/02,7280,CNY/mt,CNY\n"
                "2025-03-01,7410.50,CNY/mt,CNY\n",
                encoding="utf-8",
            )
            res = self.adapter.fetch_observations("sunsirs_polyester_fdy", export_dir_override=Path(tmpdir))

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.classification, STATUS_INGESTION_SUCCESS)
        self.assertEqual(res.ingestion_method, "licensed_csv_export")
        self.assertEqual(res.diagnostics.get("fallback_mode"), "CSV_FALLBACK_ACTIVE")
        self.assertEqual(res.records_fetched, 3)
        self.assertEqual(res.observations[0].original_currency, "CNY")
        self.assertEqual(res.observations[0].normalized_unit, "CNY/mt")
        self.assertEqual(res.observations[1].observation_date, date(2025, 2, 1))

    # Scenario 7: Invalid CSV schema / malformed rows fails explicitly without fabrication
    def test_07_invalid_csv_ingestion_fails_explicitly(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "sunsirs_benzene.csv"
            csv_path.write_text("col_a,col_b\nfoo,bar\n", encoding="utf-8")
            res = self.adapter.fetch_observations("sunsirs_benzene", export_dir_override=Path(tmpdir))

        self.assertEqual(res.status, "failed")
        self.assertEqual(res.classification, STATUS_INGESTION_FAILED)
        self.assertEqual(res.records_fetched, 0)
        self.assertIn("missing required", (res.error_message or "").lower())

    # Scenario 8: Duplicate CSV records detected and skipped cleanly
    def test_08_duplicate_csv_records_detected(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "sunsirs_methanol.csv"
            csv_path.write_text(
                "date,value,unit,currency\n"
                "2025-04-01,2520,CNY/mt,CNY\n"
                "2025-04-01,2520,CNY/mt,CNY\n"
                "2025-05-01,2490,CNY/mt,CNY\n",
                encoding="utf-8",
            )
            res = self.adapter.fetch_observations("sunsirs_methanol", export_dir_override=Path(tmpdir))

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.records_fetched, 2)
        self.assertEqual(res.diagnostics.get("duplicate_rows_skipped"), 1)

    # Scenario 9: Missing / null / negative values are skipped safely (never coerced to zero)
    def test_09_missing_and_negative_values_skipped_not_fabricated(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "sunsirs_cotton.csv"
            csv_path.write_text(
                "date,value,unit,currency\n"
                "2025-01-01,,CNY/mt,CNY\n"
                "2025-02-01,NA,CNY/mt,CNY\n"
                "2025-03-01,-100,CNY/mt,CNY\n"
                "2025-04-01,14850,CNY/mt,CNY\n",
                encoding="utf-8",
            )
            res = self.adapter.fetch_observations("sunsirs_cotton", export_dir_override=Path(tmpdir))

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.records_fetched, 1)
        self.assertEqual(res.records_skipped_invalid, 3)
        self.assertEqual(res.diagnostics.get("missing_values"), 2)
        self.assertEqual(res.observations[0].normalized_value, Decimal("14850"))

    # Scenario 10: Empty CSV directory proceeds transparently to diagnostic classification
    def test_10_empty_csv_directory_graceful_handling(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            def handler(url, **kwargs):
                return httpx.Response(404, text="Not Found", request=httpx.Request("GET", url))

            res = self.adapter.fetch_observations(
                "sunsirs_polyamide_fdy",
                export_dir_override=Path(tmpdir),
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "failed")
        self.assertEqual(res.classification, STATUS_DATA_NOT_FOUND)
        self.assertEqual(res.records_fetched, 0)

    # Scenario 11: Multi-year historical & multi-commodity CSV ingestion + window filter
    def test_11_historical_multi_commodity_csv_and_date_filter(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            shared = Path(tmpdir) / "sunsirs_bulk_export.csv"
            shared.write_text(
                "commodity_key,date,value,unit,currency\n"
                "sunsirs_adipic_acid,2023-06-01,9400,CNY/mt,CNY\n"
                "sunsirs_adipic_acid,2020-01-01,8100,CNY/mt,CNY\n"
                "sunsirs_adipic_acid,2026-03-01,9650,CNY/mt,CNY\n"
                "sunsirs_cotton,2023-06-01,15200,CNY/mt,CNY\n",
                encoding="utf-8",
            )
            res = self.adapter.fetch_observations(
                "sunsirs_adipic_acid",
                date_from=date(2022, 1, 1),
                date_to=date(2026, 12, 31),
                export_dir_override=Path(tmpdir),
            )

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.records_fetched, 2)
        self.assertEqual([o.observation_date for o in res.observations], [date(2023, 6, 1), date(2026, 3, 1)])

    # Scenario 12: Alternative public adapters preserved & API telemetry distinguishes proxies cleanly
    def test_12_alternative_adapters_and_api_telemetry_distinction(self) -> None:
        for skey in ("world_bank", "fred", "anrpc"):
            self.assertIsNotNone(get_adapter_for_source(skey))
        auto_sources = {sp.source_key for sp in list_automated_commodity_specs()}
        self.assertTrue({"world_bank", "fred", "anrpc"}.issubset(auto_sources))

        r_src = self.client.get("/api/v1/commodity-intel/sources")
        self.assertEqual(r_src.status_code, 200)
        sources = {s["source_key"]: s for s in r_src.json()["sources"]}
        self.assertIn("sunsirs", sources)
        ss = sources["sunsirs"]
        self.assertIn("records_imported", ss)
        self.assertIn("last_successful_sync_at", ss)
        self.assertIn("last_attempted_sync_at", ss)
        self.assertIn("current_ingestion_method", ss)
        self.assertIn("status_classification", ss)
        self.assertIn("alternative_benchmarks", ss)

    # Extra Scenario 13: Official API auth requirement handling cleanly classified
    def test_13_official_api_auth_required_classification(self) -> None:
        with patch.dict(
            os.environ,
            {"SUNSIRS_API_URL": "https://api.sunsirs.com/v1/spot", "SUNSIRS_API_KEY": "test_dummy_token"},
            clear=False,
        ):
            def mock_get(url, **kwargs):
                return httpx.Response(401, json={"error": "unauthorized"}, request=httpx.Request("GET", url))

            with patch.object(httpx.Client, "get", side_effect=mock_get):
                res = self.adapter.fetch_observations("sunsirs_polyester_fdy")

        self.assertEqual(res.status, "requires_credentials")
        self.assertEqual(res.classification, STATUS_API_ACCESS_REQUIRED)

    # Extra Scenario 14: Exact SunSirs monthly Spot Price Chart format + archive links + Cotton Lint precision
    def test_14_simulated_sunsirs_monthly_chart_format_and_archive_pagination(self) -> None:
        html_nov = """
        <html>
          <head><title>100 Spot Commodities Price Chart - 11/2026</title></head>
          <body>
            <h1>100 Spot Commodities Price Chart - 11/2026</h1>
            <a href="/uk/sdetail-month-2026-10.html">2026-10</a>
            <table>
              <tr><th>Commodity</th><th>Sectors</th><th>11-01</th><th>11-30</th><th>Change</th></tr>
              <tr><td>Cotton yarn</td><td>Textile</td><td>22100.00</td><td>21950.00</td><td>-0.68%</td></tr>
              <tr><td>Cotton Lint</td><td>Textile</td><td>16400.00</td><td>16817.00</td><td>+2.54%</td></tr>
              <tr><td>Polyester FDY</td><td>Textile</td><td>9670.00</td><td>8903.33</td><td>-7.93%</td></tr>
            </table>
          </body>
        </html>
        """
        html_oct = """
        <html>
          <head><title>100 Spot Commodities Price Chart - 10/2026</title></head>
          <body>
            <h1>100 Spot Commodities Price Chart - 10/2026</h1>
            <table>
              <tr><th>Commodity</th><th>Sectors</th><th>10-01</th><th>10-31</th><th>Change</th></tr>
              <tr><td>Cotton yarn</td><td>Textile</td><td>22300.00</td><td>22100.00</td><td>-0.90%</td></tr>
              <tr><td>Cotton Lint</td><td>Textile</td><td>15900.00</td><td>16400.00</td><td>+3.14%</td></tr>
              <tr><td>Polyester FDY</td><td>Textile</td><td>9510.00</td><td>9670.00</td><td>+1.68%</td></tr>
            </table>
          </body>
        </html>
        """
        requested_urls = []

        def handler(url, verify=True, **kwargs):
            self.assertTrue(verify)
            requested_urls.append(str(url))
            if "2026-10" in str(url):
                return httpx.Response(200, text=html_oct, request=httpx.Request("GET", url))
            return httpx.Response(200, text=html_nov, request=httpx.Request("GET", url))

        with patch.dict(os.environ, {"SUNSIRS_EXPORT_DIR": "", "SUNSIRS_API_URL": "", "SUNSIRS_API_KEY": ""}, clear=False):
            res = self.adapter.fetch_observations(
                "sunsirs_cotton",
                http_client_factory=_mock_client_factory(handler),
            )

        self.assertEqual(res.status, "completed")
        self.assertEqual(res.ingestion_method, "direct_web")
        self.assertEqual(res.records_fetched, 2)
        self.assertEqual([o.observation_date for o in res.observations], [date(2026, 10, 1), date(2026, 11, 1)])
        # Must select Cotton Lint rather than Cotton yarn
        self.assertEqual(res.observations[0].normalized_value, Decimal("16400.00"))
        self.assertEqual(res.observations[1].normalized_value, Decimal("16817.00"))
        self.assertEqual(res.diagnostics.get("pages_parsed"), 2)
        self.assertEqual(len(requested_urls), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
