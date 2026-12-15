"""
SunSirs China Commodity Data Group Source Adapter

Verified Technical & Compliance Findings:
- `https://www.sunsirs.com/robots.txt` returns `HTTP 200` (`User-agent: * / Allow: /`).
- `http://www.sunsirs.com/uk/sdetail-month--.html` issues HTTP 301 -> `https://...`.
- `https://www.sunsirs.com/uk/sdetail-month--.html` exhibits dual server behavior:
  (a) intermittent `643`-byte HTML challenge (`<meta name="robots" content="noindex,noarchive">`
      and JS `HW_CHECK` cookie challenge with 0 table rows), OR
  (b) genuine `HTTP 200` (~208 KB) open HTML containing the `"100 Spot Commodities Price Chart"`
      monthly table (`table_count=1`, ~443 rows) and `/uk/sdetail-month-YYYY-MM.html` archives.
- Commercial REST API access and bulk exports are subscription-gated via SunSirs
  enterprise data services (`corp.sunsirs.com` / `support@sunsirs.com`).

Priority Order Supported Safely:
1. Official Authorized SunSirs API (`SUNSIRS_API_URL` + `SUNSIRS_API_KEY`, verified TLS,
   credentials transmitted strictly in headers and never logged).
2. Licensed User-Exported CSV Ingestion (`SUNSIRS_EXPORT_DIR`) supporting standard
   `date,value,unit,currency` files and multi-commodity CSV sheets with full date,
   numeric, unit, currency, missing-value, and duplicate checks.
3. Direct Strict-TLS Public HTML Monthly Table & Archive Reader (`verify=True`, honest
   User-Agent + standard `Accept: text/html,...`, short 300s cache, polite rate limit).
   Immediately classifies `HW_CHECK` challenges as `ANTIBOT_CHALLENGE` without bypasses.
4. Explicit Alternative Public Benchmark Mapping (World Bank Cotton A / Energy / Crude Oil)
   reported transparently as separate proxy benchmarks — never labeled as SunSirs data.
"""

from __future__ import annotations

import csv
import json
import logging
import os
import re
import ssl
import threading
import time
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from .base import (
    DEFAULT_USER_AGENT,
    BaseCommodityAdapter,
    CommoditySpec,
    NormalizedPriceObservation,
    SourceFetchResult,
)

logger = logging.getLogger("ecco.commodity.sunsirs")

SUNSIRS_URL = "https://www.sunsirs.com/uk/sdetail-month--.html"
SUNSIRS_HTTP_LEGACY_URL = "http://www.sunsirs.com/uk/sdetail-month--.html"

# Canonical Phase 5 status classifications
STATUS_CONNECTED = "CONNECTED"
STATUS_SSL_CERTIFICATE_ERROR = "SSL_CERTIFICATE_ERROR"
STATUS_CONNECTION_TIMEOUT = "CONNECTION_TIMEOUT"
STATUS_HTTP_ERROR = "HTTP_ERROR"
STATUS_ANTIBOT_CHALLENGE = "ANTIBOT_CHALLENGE"
STATUS_DATA_NOT_FOUND = "DATA_NOT_FOUND"
STATUS_API_ACCESS_REQUIRED = "API_ACCESS_REQUIRED"
STATUS_CSV_FALLBACK_ACTIVE = "CSV_FALLBACK_ACTIVE"
STATUS_INGESTION_SUCCESS = "INGESTION_SUCCESS"
STATUS_INGESTION_FAILED = "INGESTION_FAILED"

_VALID_CURRENCIES = {"CNY", "USD", "EUR", "RMB", "GBP", "VND", "THB", "IDR", "INR", "BRL", "TRY"}
_DATE_FORMATS = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%Y.%m.%d",
    "%Y-%m",
    "%Y/%m",
    "%Y%m%d",
)
_MONTH_YM_RE = re.compile(r"^(\d{4})[-/](\d{1,2})$")
_SSL_MARKERS = (
    "ssl",
    "certificate_verify_failed",
    "sec_e_untrusted_root",
    "cert",
    "self signed",
    "certificate verify failed",
)


SUNSIRS_SERIES: Dict[str, CommoditySpec] = {
    "sunsirs_polyester_fdy": CommoditySpec(
        commodity_key="sunsirs_polyester_fdy",
        commodity_name="Polyester FDY (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_POLYESTER_FDY",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 14 ECCO Top-100 textile/lining materials.",
        extra={"table_names": ["polyester fdy"]},
    ),
    "sunsirs_adipic_acid": CommoditySpec(
        commodity_key="sunsirs_adipic_acid",
        commodity_name="Adipic Acid (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_ADIPIC_ACID",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 14 ECCO Top-100 Desma polyurethane materials.",
        extra={"table_names": ["adipic acid"]},
    ),
    "sunsirs_polyamide_fdy": CommoditySpec(
        commodity_key="sunsirs_polyamide_fdy",
        commodity_name="Polyamide FDY (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_POLYAMIDE_FDY",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 10 ECCO Top-100 Gore/synthetic lining materials.",
        extra={"table_names": ["polyamide fdy"]},
    ),
    "sunsirs_benzene": CommoditySpec(
        commodity_key="sunsirs_benzene",
        commodity_name="Benzene (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_BENZENE",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 2 ECCO Top-100 chemical/colorant materials.",
        extra={"table_names": ["benzene"]},
    ),
    "sunsirs_cotton": CommoditySpec(
        commodity_key="sunsirs_cotton",
        commodity_name="Cotton (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_COTTON",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped on SunSirs in sheet alongside World Bank Cotton A Index.",
        extra={"table_names": ["cotton lint", "cotton"]},
    ),
    "sunsirs_methanol": CommoditySpec(
        commodity_key="sunsirs_methanol",
        commodity_name="Methanol (SunSirs)",
        source_key="sunsirs",
        series_code="SUNSIRS_METHANOL",
        native_frequency="monthly",
        supported_frequencies=["daily", "monthly"],
        default_unit="CNY/mt",
        currency="CNY",
        notes="Mapped for 1 ECCO Top-100 chemical material.",
        extra={"table_names": ["methanol"]},
    ),
}

# Explicit alternative public benchmarks (strictly reported as proxies, never labeled as SunSirs)
ALTERNATIVE_PUBLIC_BENCHMARKS: Dict[str, List[str]] = {
    "sunsirs_cotton": ["wb_cotton_a_index"],
    "sunsirs_polyester_fdy": ["wb_energy_index", "wb_crude_oil_avg"],
    "sunsirs_adipic_acid": ["wb_energy_index", "wb_crude_oil_avg"],
    "sunsirs_polyamide_fdy": ["wb_energy_index", "wb_crude_oil_avg"],
    "sunsirs_benzene": ["wb_crude_oil_brent", "wb_energy_index"],
    "sunsirs_methanol": ["wb_energy_index", "wb_crude_oil_avg"],
}


def _emit_structured_log(
    level: int,
    *,
    requested_resource: str,
    response_status: Optional[int],
    classification: str,
    error_description: Optional[str],
    records_processed: int,
    data_source_used: str,
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    payload: Dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "source_key": "sunsirs",
        "requested_resource": requested_resource,
        "response_status": response_status,
        "classification": classification,
        "error_description": error_description,
        "records_processed": records_processed,
        "data_source_used": data_source_used,
    }
    if extra:
        payload.update(extra)
    logger.log(level, "SUNSIRS_INGESTION %s", json.dumps(payload, default=str))


def _parse_date_flexible(raw_value: str) -> Optional[date]:
    cleaned = raw_value.strip().strip('"').strip("'")
    if not cleaned:
        return None
    # Strip ISO time suffix if present (e.g. 2026-01-15T00:00:00Z)
    if "T" in cleaned and len(cleaned) >= 10:
        cleaned = cleaned.split("T", 1)[0]
    if " " in cleaned and len(cleaned.split(" ", 1)[0]) >= 8:
        cleaned = cleaned.split(" ", 1)[0]

    ym_match = _MONTH_YM_RE.match(cleaned)
    if ym_match:
        yr, mo = int(ym_match.group(1)), int(ym_match.group(2))
        if 1990 <= yr <= 2100 and 1 <= mo <= 12:
            return date(yr, mo, 1)
        return None

    for fmt in _DATE_FORMATS:
        try:
            dt = datetime.strptime(cleaned, fmt).date()
            if fmt in ("%Y-%m", "%Y/%m"):
                dt = date(dt.year, dt.month, 1)
            if 1990 <= dt.year <= 2100:
                return dt
        except ValueError:
            continue
    return None


def _parse_decimal_positive(raw_value: Any) -> Optional[Decimal]:
    if raw_value is None:
        return None
    text_val = str(raw_value).strip().replace(",", "")
    if not text_val or text_val.lower() in {"nan", "null", "none", "na", "n/a", "-", "--"}:
        return None
    try:
        dec = Decimal(text_val)
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec <= Decimal("0"):
        return None
    return dec


def _normalize_currency(raw_currency: Optional[str], default_currency: str) -> Tuple[Optional[str], bool]:
    if raw_currency is None or not raw_currency.strip():
        return default_currency, True
    code = raw_currency.strip().upper()
    if code == "RMB":
        code = "CNY"
    if code in _VALID_CURRENCIES:
        return code, True
    if len(code) == 3 and code.isalpha():
        return code, True
    return None, False


def _sanitize_text_token(value: str) -> str:
    cleaned = value.strip()
    if cleaned and cleaned[0] in ("=", "+", "-", "@", "\t", "\r"):
        cleaned = "'" + cleaned
    return cleaned


def _is_ssl_exception(exc: Exception) -> bool:
    cur: Optional[BaseException] = exc
    while cur is not None:
        if isinstance(cur, ssl.SSLError):
            return True
        msg = str(cur).lower()
        if any(marker in msg for marker in _SSL_MARKERS):
            return True
        cur = cur.__cause__ or cur.__context__
    return False


def _extract_html_title_and_signals(html_text: str) -> Dict[str, Any]:
    lower = html_text.lower()
    soup = BeautifulSoup(html_text, "html.parser")
    meta_robots = [
        (m.get("content") or "").lower()
        for m in soup.find_all("meta")
        if (m.get("name") or "").lower() == "robots"
    ]
    has_noindex = any("noindex" in mc for mc in meta_robots) or "noindex" in lower
    has_noarchive = any("noarchive" in mc for mc in meta_robots) or "noarchive" in lower
    has_hw_check = "hw_check" in lower
    has_cookie_challenge = (
        has_hw_check
        or ("document.cookie" in lower and ("location.href" in lower or "location.reload" in lower))
    )
    has_captcha_or_waf = any(
        tok in lower for tok in ("captcha", "g-recaptcha", "turnstile", "hcaptcha", "verify you are human")
    )
    table_count = len(soup.find_all("table"))
    return {
        "has_noindex": has_noindex,
        "has_noarchive": has_noarchive,
        "has_hw_check": has_hw_check,
        "has_cookie_challenge": has_cookie_challenge,
        "has_captcha_or_waf": has_captcha_or_waf,
        "table_count": table_count,
        "has_script": bool(soup.find("script")),
        "html_bytes": len(html_text.encode("utf-8", errors="ignore")),
    }


_MONTH_TITLE_RE = re.compile(r"(?:Price\s*Chart|Spot\s*Price)\s*[-–]\s*(\d{1,2})/(20\d{2})", re.I)
_ARCHIVE_MONTH_URL_RE = re.compile(r"/uk/sdetail-month-(20\d{2})-(\d{2})\.html", re.I)


def _extract_sunsirs_monthly_table(
    html_text: str,
    spec: CommoditySpec,
    source_url: str,
) -> Tuple[List[NormalizedPriceObservation], List[str]]:
    """
    Parse genuine SunSirs public monthly table HTML:
      Heading/Title: `100 Spot Commodities Price Chart - 11/2026`
      Header row:    `['Commodity', 'Sectors', '11-01', '11-30', 'Change']`
      Data row:      `['Polyester FDY', 'Textile', '9,670.00', '8,903.33', '-7.93%']`
    Also discovers sibling monthly archive URLs (`/uk/sdetail-month-YYYY-MM.html`).
    Never solves JS anti-bot challenges; reads public HTML tables only.
    """
    soup = BeautifulSoup(html_text, "html.parser")
    text_blob = soup.get_text(" ", strip=True)
    m_date = _MONTH_TITLE_RE.search(text_blob)
    if not m_date:
        m_url = _ARCHIVE_MONTH_URL_RE.search(source_url)
        if m_url:
            yr, mo = int(m_url.group(1)), int(m_url.group(2))
        else:
            return [], []
    else:
        mo, yr = int(m_date.group(1)), int(m_date.group(2))

    if not (1990 <= yr <= 2100 and 1 <= mo <= 12):
        return [], []
    obs_date = date(yr, mo, 1)

    # Discover archive month URLs embedded cleanly in page links
    archive_urls: List[str] = []
    seen_arch: set[str] = set()
    for a_tag in soup.find_all("a", href=True):
        href = str(a_tag.get("href") or "").strip()
        if _ARCHIVE_MONTH_URL_RE.search(href):
            full = urljoin(SUNSIRS_URL, href)
            if full not in seen_arch:
                seen_arch.add(full)
                archive_urls.append(full)

    target_names = [t.lower() for t in (spec.extra.get("table_names") or [])]
    if not target_names:
        target_names = [
            spec.commodity_name.replace("(SunSirs)", "").strip().lower(),
            spec.commodity_key.replace("sunsirs_", "").replace("_", " ").lower(),
        ]

    observations: List[NormalizedPriceObservation] = []
    for table in soup.find_all("table"):
        rows = table.find_all("tr")
        if not rows:
            continue
        hdr = [c.get_text(" ", strip=True).lower() for c in rows[0].find_all(["th", "td"])]
        if not hdr or "commodity" not in hdr[0]:
            continue
        start_label = hdr[2] if len(hdr) > 2 else ""
        end_label = hdr[3] if len(hdr) > 3 else ""

        # Prefer exact match first (e.g. 'cotton lint' before fallback 'cotton')
        best_match: Optional[Tuple[int, List[str]]] = None
        for tr in rows[1:]:
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["td", "th"])]
            if len(cells) < 4:
                continue
            cname = cells[0].strip().lower()
            for rank_idx, cand in enumerate(target_names):
                if cname == cand:
                    if best_match is None or rank_idx < best_match[0]:
                        best_match = (rank_idx, cells)
                    break

        if best_match is not None:
            cells = best_match[1]
            start_val = _parse_decimal_positive(cells[2])
            close_val = _parse_decimal_positive(cells[3]) or start_val
            if close_val is not None:
                observations.append(
                    NormalizedPriceObservation(
                        source_key="sunsirs",
                        commodity_key=spec.commodity_key,
                        commodity_name=spec.commodity_name,
                        series_code=spec.series_code,
                        frequency="monthly",
                        observation_date=obs_date,
                        period_label=obs_date.strftime("%Y-%m"),
                        original_value=close_val,
                        original_unit=spec.default_unit,
                        original_currency=spec.currency,
                        normalized_value=close_val,
                        normalized_unit=spec.default_unit,
                        normalized_currency=spec.currency,
                        source_url=source_url,
                        raw_metadata={
                            "ingestion_mode": "direct_web_html",
                            "matched_label": cells[0],
                            "sector": cells[1],
                            "period_start_label": start_label,
                            "period_end_label": end_label,
                            "period_start_value": float(start_val) if start_val is not None else None,
                            "change_pct": cells[4] if len(cells) > 4 else None,
                        },
                    )
                )
            break

    return observations, archive_urls


def _parse_open_html_table(
    html_text: str,
    spec: CommoditySpec,
    requested_frequency: str,
    source_url: str,
) -> List[NormalizedPriceObservation]:
    """
    Parse commodity rows from genuine public HTML tables (both SunSirs monthly spot
    summary format and generic `date | commodity | price` tables). Never executes JS.
    """
    sunsirs_obs, _ = _extract_sunsirs_monthly_table(html_text, spec, source_url)
    if sunsirs_obs:
        return sunsirs_obs

    soup = BeautifulSoup(html_text, "html.parser")
    observations: List[NormalizedPriceObservation] = []
    seen: set[date] = set()
    target_tokens = {
        spec.commodity_key.replace("sunsirs_", "").replace("_", " ").lower(),
        spec.commodity_name.replace("(SunSirs)", "").strip().lower(),
    }

    for table in soup.find_all("table"):
        for tr in table.find_all("tr"):
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["td", "th"])]
            if len(cells) < 2:
                continue
            row_joined = " ".join(cells).lower()
            if len(cells) >= 3 and not any(tok in row_joined for tok in target_tokens):
                continue
            obs_date: Optional[date] = None
            price_val: Optional[Decimal] = None
            for cell in cells:
                if obs_date is None:
                    d_try = _parse_date_flexible(cell)
                    if d_try is not None:
                        obs_date = d_try
                        continue
                if price_val is None:
                    p_try = _parse_decimal_positive(cell)
                    if p_try is not None and (not obs_date or str(obs_date.year) != cell.strip()):
                        price_val = p_try
            if obs_date and price_val is not None and obs_date not in seen:
                seen.add(obs_date)
                observations.append(
                    NormalizedPriceObservation(
                        source_key="sunsirs",
                        commodity_key=spec.commodity_key,
                        commodity_name=spec.commodity_name,
                        series_code=spec.series_code,
                        frequency=requested_frequency,
                        observation_date=obs_date,
                        period_label=obs_date.strftime("%Y-%m"),
                        original_value=price_val,
                        original_unit=spec.default_unit,
                        original_currency=spec.currency,
                        normalized_value=price_val,
                        normalized_unit=spec.default_unit,
                        normalized_currency=spec.currency,
                        source_url=source_url,
                        raw_metadata={"ingestion_mode": "direct_web_html"},
                    )
                )
    return sorted(observations, key=lambda o: o.observation_date)


class SunsirsAdapter(BaseCommodityAdapter):
    source_key = "sunsirs"
    _web_cache_lock = threading.Lock()
    _cached_pages: Dict[str, str] = {}
    _cached_at: float = 0.0
    _cache_ttl_sec: float = 300.0

    def list_supported_commodities(self) -> List[CommoditySpec]:
        return list(SUNSIRS_SERIES.values())

    @staticmethod
    def _resolve_export_dir(override_dir: Optional[Path] = None) -> Optional[Path]:
        if override_dir is not None:
            return Path(override_dir)
        env_dir = os.getenv("SUNSIRS_EXPORT_DIR", "").strip()
        return Path(env_dir) if env_dir else None

    @classmethod
    def inspect_configuration(cls, export_dir_override: Optional[Path] = None) -> Dict[str, Any]:
        api_url = os.getenv("SUNSIRS_API_URL", "").strip()
        api_key = os.getenv("SUNSIRS_API_KEY", "").strip()
        exp_dir = cls._resolve_export_dir(export_dir_override)

        csv_files: List[str] = []
        dir_exists = bool(exp_dir and exp_dir.exists() and exp_dir.is_dir())
        if dir_exists and exp_dir is not None:
            csv_files = sorted(p.name for p in exp_dir.glob("*.csv") if p.is_file())

        api_ready = bool(api_url and api_key)
        csv_ready = dir_exists and len(csv_files) > 0
        if api_ready:
            method = "official_api"
        elif csv_ready:
            method = "licensed_csv_export"
        elif api_url or api_key:
            method = "api_partial_credentials"
        else:
            method = "blocked_antibot_or_unconfigured"

        return {
            "official_api_configured": api_ready,
            "official_api_partial": bool((api_url or api_key) and not api_ready),
            "export_dir_configured": bool(exp_dir),
            "export_dir_exists": dir_exists,
            "export_csv_files": csv_files,
            "export_csv_count": len(csv_files),
            "is_automated": api_ready or csv_ready,
            "current_ingestion_method": method,
            "alternative_benchmarks": ALTERNATIVE_PUBLIC_BENCHMARKS,
        }

    @classmethod
    def is_configured(cls, export_dir_override: Optional[Path] = None) -> bool:
        info = cls.inspect_configuration(export_dir_override=export_dir_override)
        return bool(info["is_automated"])

    @classmethod
    def clear_web_cache(cls) -> None:
        with cls._web_cache_lock:
            cls._cached_pages.clear()
            cls._cached_at = 0.0

    @staticmethod
    def _discover_csv_files(spec: CommoditySpec, export_dir: Path) -> Tuple[List[Path], str]:
        """
        Discover matching CSV files inside `export_dir`:
        - Exact match `{commodity_key}.csv` or `{series_code.lower()}.csv`
        - Any `*.csv` file inside `export_dir` containing a commodity selector column matching `spec`
        """
        exact_names = {
            f"{spec.commodity_key}.csv".lower(),
            f"{spec.series_code}.csv".lower(),
            f"{spec.commodity_key.replace('sunsirs_', '')}.csv".lower(),
        }
        all_csvs = sorted(p for p in export_dir.glob("*.csv") if p.is_file())
        if not all_csvs:
            return [], "empty_directory"

        exact_matches = [p for p in all_csvs if p.name.lower() in exact_names]
        multi_matches: List[Path] = []
        spec_tokens = {
            spec.commodity_key.lower(),
            spec.series_code.lower(),
            spec.commodity_name.lower(),
            spec.commodity_name.replace("(SunSirs)", "").strip().lower(),
        }

        for p in all_csvs:
            if p in exact_matches:
                continue
            try:
                with p.open("r", encoding="utf-8-sig", newline="") as fh:
                    reader = csv.DictReader(fh)
                    fields = {f.strip().lower() for f in (reader.fieldnames or [])}
                    if not ({"commodity", "commodity_key", "series_code", "name"} & fields):
                        continue
                    for idx, row in enumerate(reader):
                        if idx > 500:
                            break
                        norm_row = {(k or "").strip().lower(): (v or "").strip().lower() for k, v in row.items()}
                        cand_toks = {
                            norm_row.get("commodity_key", ""),
                            norm_row.get("series_code", ""),
                            norm_row.get("commodity", ""),
                            norm_row.get("name", ""),
                        }
                        if cand_toks & spec_tokens:
                            multi_matches.append(p)
                            break
            except Exception:
                continue

        discovered = exact_matches + multi_matches
        return discovered, ("matched" if discovered else "no_matching_series_file")

    def _try_local_export(
        self,
        spec: CommoditySpec,
        export_dir: Path,
        *,
        date_from: Optional[date],
        date_to: Optional[date],
        requested_frequency: str,
    ) -> Optional[SourceFetchResult]:
        if not export_dir.exists() or not export_dir.is_dir():
            _emit_structured_log(
                logging.WARNING,
                requested_resource=str(export_dir),
                response_status=None,
                classification=STATUS_INGESTION_FAILED,
                error_description="Configured SUNSIRS_EXPORT_DIR does not exist or is not a directory.",
                records_processed=0,
                data_source_used="licensed_csv_export",
            )
            return None

        csv_files, discovery_state = self._discover_csv_files(spec, export_dir)
        if not csv_files:
            _emit_structured_log(
                logging.INFO,
                requested_resource=str(export_dir),
                response_status=None,
                classification=STATUS_DATA_NOT_FOUND,
                error_description=(
                    "SUNSIRS_EXPORT_DIR is empty."
                    if discovery_state == "empty_directory"
                    else f"No matching CSV export found for `{spec.commodity_key}`."
                ),
                records_processed=0,
                data_source_used="licensed_csv_export",
                extra={"discovery_state": discovery_state},
            )
            return None

        observations: List[NormalizedPriceObservation] = []
        seen_keys: set[Tuple[date, str]] = set()
        rows_read = 0
        skipped_invalid = 0
        missing_values = 0
        duplicate_rows_skipped = 0
        filtered_out_of_range = 0
        parse_errors: List[str] = []
        warnings: List[str] = []

        spec_tokens = {
            spec.commodity_key.lower(),
            spec.series_code.lower(),
            spec.commodity_name.lower(),
            spec.commodity_name.replace("(SunSirs)", "").strip().lower(),
        }

        for target_file in csv_files:
            try:
                raw_text = None
                for enc in ("utf-8-sig", "cp1252", "latin1"):
                    try:
                        raw_text = target_file.read_text(encoding=enc)
                        break
                    except UnicodeDecodeError:
                        continue
                if raw_text is None:
                    raise ValueError("Unsupported file encoding.")

                reader = csv.DictReader(raw_text.splitlines())
                if not reader.fieldnames:
                    parse_errors.append(f"{target_file.name}: empty or missing CSV header")
                    continue

                header_norm = {f.strip().lower() for f in reader.fieldnames if f}
                has_date_col = bool({"date", "observation_date"} & header_norm)
                has_val_col = bool({"value", "price"} & header_norm)
                if not (has_date_col and has_val_col):
                    parse_errors.append(
                        f"{target_file.name}: missing required `date` and `value` columns (found {sorted(header_norm)})"
                    )
                    continue

                is_multi_commodity = bool({"commodity", "commodity_key", "series_code", "name"} & header_norm)

                for row in reader:
                    rows_read += 1
                    norm_row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}

                    if is_multi_commodity:
                        row_comm = (
                            norm_row.get("commodity_key")
                            or norm_row.get("series_code")
                            or norm_row.get("commodity")
                            or norm_row.get("name")
                            or ""
                        ).lower()
                        if row_comm and row_comm not in spec_tokens:
                            continue

                    raw_ds = norm_row.get("date") or norm_row.get("observation_date") or ""
                    raw_vs = norm_row.get("value") or norm_row.get("price") or ""

                    if not raw_vs or raw_vs.lower() in {"nan", "null", "none", "na", "n/a", "-", "--"}:
                        missing_values += 1
                        skipped_invalid += 1
                        continue

                    obs_date = _parse_date_flexible(raw_ds)
                    val = _parse_decimal_positive(raw_vs)
                    if obs_date is None or val is None:
                        skipped_invalid += 1
                        continue

                    if date_from and obs_date < date_from:
                        filtered_out_of_range += 1
                        continue
                    if date_to and obs_date > date_to:
                        filtered_out_of_range += 1
                        continue

                    raw_unit = _sanitize_text_token(norm_row.get("unit") or spec.default_unit)
                    if not raw_unit or len(raw_unit) > 32:
                        skipped_invalid += 1
                        continue
                    norm_unit = raw_unit.replace("RMB/", "CNY/")

                    norm_curr, curr_ok = _normalize_currency(norm_row.get("currency"), spec.currency)
                    if not curr_ok or norm_curr is None:
                        skipped_invalid += 1
                        continue

                    dup_key = (obs_date, norm_unit)
                    if dup_key in seen_keys:
                        duplicate_rows_skipped += 1
                        continue
                    seen_keys.add(dup_key)

                    observations.append(
                        NormalizedPriceObservation(
                            source_key="sunsirs",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            series_code=spec.series_code,
                            frequency=requested_frequency,
                            observation_date=obs_date,
                            period_label=obs_date.strftime("%Y-%m"),
                            original_value=val,
                            original_unit=raw_unit,
                            original_currency=norm_curr,
                            normalized_value=val,
                            normalized_unit=norm_unit,
                            normalized_currency=norm_curr,
                            source_url=str(target_file),
                            raw_metadata={
                                "ingestion_mode": "licensed_csv_export",
                                "classification": STATUS_CSV_FALLBACK_ACTIVE,
                            },
                        )
                    )
            except Exception as exc:
                parse_errors.append(f"{target_file.name}: {exc}")

        if skipped_invalid:
            warnings.append(
                f"Skipped {skipped_invalid} invalid/missing CSV row(s) ({missing_values} missing prices)."
            )
        if duplicate_rows_skipped:
            warnings.append(f"Deduplicated {duplicate_rows_skipped} duplicate date/unit CSV row(s).")

        diagnostics = {
            "files_matched": [p.name for p in csv_files],
            "rows_read": rows_read,
            "records_processed": len(observations),
            "records_skipped_invalid": skipped_invalid,
            "missing_values": missing_values,
            "duplicate_rows_skipped": duplicate_rows_skipped,
            "filtered_out_of_range": filtered_out_of_range,
            "parse_errors": parse_errors,
            "fallback_mode": STATUS_CSV_FALLBACK_ACTIVE,
        }

        if parse_errors and not observations:
            err_desc = "; ".join(parse_errors)
            _emit_structured_log(
                logging.ERROR,
                requested_resource=str(csv_files[0]),
                response_status=None,
                classification=STATUS_INGESTION_FAILED,
                error_description=err_desc,
                records_processed=0,
                data_source_used="licensed_csv_export",
                extra=diagnostics,
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                records_fetched=0,
                records_skipped_invalid=skipped_invalid,
                source_url=str(csv_files[0]),
                error_code=STATUS_INGESTION_FAILED,
                classification=STATUS_INGESTION_FAILED,
                ingestion_method="licensed_csv_export",
                fallback_commodity_keys=list(ALTERNATIVE_PUBLIC_BENCHMARKS.get(spec.commodity_key, [])),
                error_message=f"SunSirs CSV ingestion failed: {err_desc}",
                diagnostics=diagnostics,
                warnings=warnings,
            )

        if not observations:
            msg = (
                f"CSV file(s) {[p.name for p in csv_files]} yielded 0 valid rows "
                f"(skipped_invalid={skipped_invalid}, missing={missing_values}, out_of_range={filtered_out_of_range})."
            )
            cls_code = STATUS_INGESTION_FAILED if skipped_invalid > 0 else STATUS_DATA_NOT_FOUND
            _emit_structured_log(
                logging.WARNING,
                requested_resource=str(csv_files[0]),
                response_status=None,
                classification=cls_code,
                error_description=msg,
                records_processed=0,
                data_source_used="licensed_csv_export",
                extra=diagnostics,
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                records_fetched=0,
                records_skipped_invalid=skipped_invalid,
                source_url=str(csv_files[0]),
                error_code=cls_code,
                classification=cls_code,
                ingestion_method="licensed_csv_export",
                fallback_commodity_keys=list(ALTERNATIVE_PUBLIC_BENCHMARKS.get(spec.commodity_key, [])),
                error_message=msg,
                diagnostics=diagnostics,
                warnings=warnings,
            )

        sorted_obs = sorted(observations, key=lambda o: o.observation_date)
        _emit_structured_log(
            logging.INFO,
            requested_resource=str(csv_files[0]),
            response_status=None,
            classification=STATUS_INGESTION_SUCCESS,
            error_description=None,
            records_processed=len(sorted_obs),
            data_source_used="licensed_csv_export",
            extra=diagnostics,
        )
        return SourceFetchResult(
            source_key="sunsirs",
            commodity_key=spec.commodity_key,
            commodity_name=spec.commodity_name,
            status="completed",
            requested_frequency=requested_frequency,
            actual_frequency=requested_frequency,
            frequency_note=(
                f"Ingested {len(sorted_obs)} licensed SunSirs CSV observations (`CSV_FALLBACK_ACTIVE`)."
            ),
            observations=sorted_obs,
            records_fetched=len(sorted_obs),
            records_skipped_invalid=skipped_invalid,
            source_url=str(csv_files[0]),
            classification=STATUS_INGESTION_SUCCESS,
            ingestion_method="licensed_csv_export",
            fallback_commodity_keys=list(ALTERNATIVE_PUBLIC_BENCHMARKS.get(spec.commodity_key, [])),
            diagnostics=diagnostics,
            warnings=warnings,
        )

    def _try_official_api(
        self,
        spec: CommoditySpec,
        *,
        date_from: Optional[date],
        date_to: Optional[date],
        requested_frequency: str,
    ) -> Optional[SourceFetchResult]:
        api_url = os.getenv("SUNSIRS_API_URL", "").strip()
        api_key = os.getenv("SUNSIRS_API_KEY", "").strip()
        if not api_url and not api_key:
            return None

        alternatives = list(ALTERNATIVE_PUBLIC_BENCHMARKS.get(spec.commodity_key, []))
        if not api_url or not api_key:
            msg = "Incomplete SunSirs API configuration: both SUNSIRS_API_URL and SUNSIRS_API_KEY are required."
            _emit_structured_log(
                logging.WARNING,
                requested_resource="env:SUNSIRS_API_URL",
                response_status=None,
                classification=STATUS_API_ACCESS_REQUIRED,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="requires_credentials",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=SUNSIRS_URL,
                error_code=STATUS_API_ACCESS_REQUIRED,
                classification=STATUS_API_ACCESS_REQUIRED,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        parsed_url = urlparse(api_url)
        if parsed_url.scheme != "https" or not parsed_url.netloc:
            msg = "SUNSIRS_API_URL must be a valid https:// endpoint."
            _emit_structured_log(
                logging.ERROR,
                requested_resource="invalid_sunsirs_api_url",
                response_status=None,
                classification=STATUS_INGESTION_FAILED,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=SUNSIRS_URL,
                error_code=STATUS_INGESTION_FAILED,
                classification=STATUS_INGESTION_FAILED,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        params: Dict[str, str] = {"series": spec.series_code, "frequency": requested_frequency}
        if date_from:
            params["date_from"] = date_from.isoformat()
        if date_to:
            params["date_to"] = date_to.isoformat()

        headers = {
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "application/json",
            "Authorization": f"Bearer {api_key}",
            "X-API-Key": api_key,
        }
        redacted_resource = f"{parsed_url.scheme}://{parsed_url.netloc}{parsed_url.path}"

        try:
            with httpx.Client(
                verify=True,
                follow_redirects=True,
                timeout=httpx.Timeout(connect=10.0, read=20.0, write=10.0, pool=10.0),
                headers=headers,
            ) as client:
                resp = client.get(api_url, params=params)
        except httpx.TimeoutException as exc:
            msg = f"Official SunSirs API request timed out: {type(exc).__name__}"
            _emit_structured_log(
                logging.WARNING,
                requested_resource=redacted_resource,
                response_status=None,
                classification=STATUS_CONNECTION_TIMEOUT,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=redacted_resource,
                error_code=STATUS_CONNECTION_TIMEOUT,
                classification=STATUS_CONNECTION_TIMEOUT,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )
        except Exception as exc:
            cls_code = STATUS_SSL_CERTIFICATE_ERROR if _is_ssl_exception(exc) else STATUS_HTTP_ERROR
            msg = f"Official SunSirs API connection failed ({cls_code}): {exc}"
            _emit_structured_log(
                logging.ERROR,
                requested_resource=redacted_resource,
                response_status=None,
                classification=cls_code,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=redacted_resource,
                error_code=cls_code,
                classification=cls_code,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        if resp.status_code in {401, 402, 403}:
            msg = f"SunSirs API rejected credentials or subscription tier (HTTP {resp.status_code})."
            _emit_structured_log(
                logging.WARNING,
                requested_resource=redacted_resource,
                response_status=resp.status_code,
                classification=STATUS_API_ACCESS_REQUIRED,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="requires_credentials",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=redacted_resource,
                error_code=STATUS_API_ACCESS_REQUIRED,
                classification=STATUS_API_ACCESS_REQUIRED,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        if resp.status_code >= 400:
            msg = f"SunSirs API returned HTTP {resp.status_code}."
            _emit_structured_log(
                logging.ERROR,
                requested_resource=redacted_resource,
                response_status=resp.status_code,
                classification=STATUS_HTTP_ERROR,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=redacted_resource,
                error_code=STATUS_HTTP_ERROR,
                classification=STATUS_HTTP_ERROR,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        try:
            body = resp.json()
        except Exception as exc:
            msg = f"SunSirs API returned invalid JSON payload: {exc}"
            _emit_structured_log(
                logging.ERROR,
                requested_resource=redacted_resource,
                response_status=resp.status_code,
                classification=STATUS_INGESTION_FAILED,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                source_url=redacted_resource,
                error_code=STATUS_INGESTION_FAILED,
                classification=STATUS_INGESTION_FAILED,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        raw_items = body.get("observations") or body.get("data") or body.get("items") or []
        observations: List[NormalizedPriceObservation] = []
        seen: set[Tuple[date, str]] = set()
        skipped = 0
        for item in raw_items:
            if not isinstance(item, dict):
                skipped += 1
                continue
            obs_dt = _parse_date_flexible(str(item.get("date") or item.get("observation_date") or ""))
            val = _parse_decimal_positive(item.get("value") if item.get("value") is not None else item.get("price"))
            if obs_dt is None or val is None:
                skipped += 1
                continue
            if date_from and obs_dt < date_from:
                continue
            if date_to and obs_dt > date_to:
                continue
            unit = _sanitize_text_token(str(item.get("unit") or spec.default_unit))
            curr, curr_ok = _normalize_currency(item.get("currency"), spec.currency)
            if not curr_ok or curr is None:
                skipped += 1
                continue
            if (obs_dt, unit) in seen:
                continue
            seen.add((obs_dt, unit))
            observations.append(
                NormalizedPriceObservation(
                    source_key="sunsirs",
                    commodity_key=spec.commodity_key,
                    commodity_name=spec.commodity_name,
                    series_code=spec.series_code,
                    frequency=requested_frequency,
                    observation_date=obs_dt,
                    period_label=obs_dt.strftime("%Y-%m"),
                    original_value=val,
                    original_unit=unit,
                    original_currency=curr,
                    normalized_value=val,
                    normalized_unit=unit.replace("RMB/", "CNY/"),
                    normalized_currency=curr,
                    source_url=redacted_resource,
                    raw_metadata={"ingestion_mode": "official_api"},
                )
            )

        if not observations:
            msg = f"Official SunSirs API returned 0 valid records for `{spec.commodity_key}`."
            _emit_structured_log(
                logging.WARNING,
                requested_resource=redacted_resource,
                response_status=resp.status_code,
                classification=STATUS_DATA_NOT_FOUND,
                error_description=msg,
                records_processed=0,
                data_source_used="official_api",
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="failed",
                requested_frequency=requested_frequency,
                actual_frequency=requested_frequency,
                records_skipped_invalid=skipped,
                source_url=redacted_resource,
                error_code=STATUS_DATA_NOT_FOUND,
                classification=STATUS_DATA_NOT_FOUND,
                ingestion_method="official_api",
                fallback_commodity_keys=alternatives,
                error_message=msg,
            )

        sorted_obs = sorted(observations, key=lambda o: o.observation_date)
        _emit_structured_log(
            logging.INFO,
            requested_resource=redacted_resource,
            response_status=resp.status_code,
            classification=STATUS_INGESTION_SUCCESS,
            error_description=None,
            records_processed=len(sorted_obs),
            data_source_used="official_api",
        )
        return SourceFetchResult(
            source_key="sunsirs",
            commodity_key=spec.commodity_key,
            commodity_name=spec.commodity_name,
            status="completed",
            requested_frequency=requested_frequency,
            actual_frequency=requested_frequency,
            observations=sorted_obs,
            records_fetched=len(sorted_obs),
            records_skipped_invalid=skipped,
            source_url=redacted_resource,
            classification=STATUS_INGESTION_SUCCESS,
            ingestion_method="official_api",
            fallback_commodity_keys=alternatives,
            diagnostics={"http_status": resp.status_code, "records_processed": len(sorted_obs)},
        )

    def _probe_website_safely(
        self,
        spec: CommoditySpec,
        *,
        date_from: Optional[date],
        date_to: Optional[date],
        requested_frequency: str,
        target_url: str = SUNSIRS_URL,
        http_client_factory: Optional[Callable[..., httpx.Client]] = None,
        max_archive_pages: int = 7,
    ) -> SourceFetchResult:
        """
        Perform strict HTTPS retrieval/diagnostic check against SunSirs (`verify=True`).
        Uses short in-memory caching + polite rate limiting across discovered public monthly
        archives (`/uk/sdetail-month-YYYY-MM.html`). Never disables TLS verification and
        never solves/bypasses `HW_CHECK` or CAPTCHA challenges.
        """
        alternatives = list(ALTERNATIVE_PUBLIC_BENCHMARKS.get(spec.commodity_key, []))
        timeout_cfg = httpx.Timeout(connect=15.0, read=30.0, write=10.0, pool=10.0)
        client_cls = http_client_factory or httpx.Client
        use_cache = http_client_factory is None and target_url == SUNSIRS_URL

        pages_collected: Dict[str, str] = {}
        primary_url_resolved = target_url
        primary_status = 200
        primary_signals: Dict[str, Any] = {}
        served_from_cache = False

        if use_cache:
            cls = type(self)
            with cls._web_cache_lock:
                if cls._cached_pages and (time.monotonic() - cls._cached_at) < cls._cache_ttl_sec:
                    pages_collected = dict(cls._cached_pages)
                    primary_url_resolved = next(iter(pages_collected.keys()))
                    primary_signals = _extract_html_title_and_signals(pages_collected[primary_url_resolved])
                    served_from_cache = True

        if not pages_collected:
            headers = {
                "User-Agent": DEFAULT_USER_AGENT,
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            }
            try:
                with client_cls(
                    verify=True,
                    follow_redirects=True,
                    timeout=timeout_cfg,
                    headers=headers,
                ) as client:
                    max_attempts = 2 if http_client_factory is None else 1
                    resp: Optional[httpx.Response] = None
                    for attempt_idx in range(max_attempts):
                        try:
                            resp = client.get(target_url)
                            break
                        except httpx.TimeoutException:
                            if attempt_idx + 1 >= max_attempts:
                                raise
                            time.sleep(1.2)
                    assert resp is not None
                    primary_status = int(resp.status_code)
                    primary_url_resolved = str(resp.url)
                    body_text = resp.text or ""
                    primary_signals = _extract_html_title_and_signals(body_text)
                    diagnostics = {
                        "requested_url": target_url,
                        "final_url": primary_url_resolved,
                        "http_status": primary_status,
                        **primary_signals,
                    }

                    if primary_status in {401, 402} or (
                        primary_status == 403
                        and not primary_signals["has_cookie_challenge"]
                        and not primary_signals["has_captcha_or_waf"]
                    ):
                        err_msg = (
                            f"SunSirs endpoint returned HTTP {primary_status}; commercial enterprise API subscription (`corp.sunsirs.com` / `support@sunsirs.com`) "
                            "or licensed CSV export (`SUNSIRS_EXPORT_DIR`) is required."
                        )
                        _emit_structured_log(
                            logging.WARNING,
                            requested_resource=target_url,
                            response_status=primary_status,
                            classification=STATUS_API_ACCESS_REQUIRED,
                            error_description=err_msg,
                            records_processed=0,
                            data_source_used="direct_web_probe",
                            extra=diagnostics,
                        )
                        return SourceFetchResult(
                            source_key="sunsirs",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            status="requires_credentials",
                            requested_frequency=requested_frequency,
                            actual_frequency=requested_frequency,
                            source_url=target_url,
                            error_code=STATUS_API_ACCESS_REQUIRED,
                            classification=STATUS_API_ACCESS_REQUIRED,
                            ingestion_method="requires_credentials",
                            fallback_commodity_keys=alternatives,
                            error_message=err_msg,
                            diagnostics=diagnostics,
                        )

                    if primary_status in {404, 410}:
                        err_msg = f"SunSirs resource returned HTTP {primary_status} (DATA_NOT_FOUND)."
                        _emit_structured_log(
                            logging.ERROR,
                            requested_resource=target_url,
                            response_status=primary_status,
                            classification=STATUS_DATA_NOT_FOUND,
                            error_description=err_msg,
                            records_processed=0,
                            data_source_used="direct_web_probe",
                            extra=diagnostics,
                        )
                        return SourceFetchResult(
                            source_key="sunsirs",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            status="failed",
                            requested_frequency=requested_frequency,
                            actual_frequency=requested_frequency,
                            source_url=target_url,
                            error_code=STATUS_DATA_NOT_FOUND,
                            classification=STATUS_DATA_NOT_FOUND,
                            ingestion_method="blocked",
                            fallback_commodity_keys=alternatives,
                            error_message=err_msg,
                            diagnostics=diagnostics,
                        )

                    if primary_status >= 400 and not (
                        primary_signals["has_cookie_challenge"] or primary_signals["has_captcha_or_waf"]
                    ):
                        err_msg = f"SunSirs endpoint returned HTTP {primary_status} ({STATUS_HTTP_ERROR})."
                        _emit_structured_log(
                            logging.ERROR,
                            requested_resource=target_url,
                            response_status=primary_status,
                            classification=STATUS_HTTP_ERROR,
                            error_description=err_msg,
                            records_processed=0,
                            data_source_used="direct_web_probe",
                            extra=diagnostics,
                        )
                        return SourceFetchResult(
                            source_key="sunsirs",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            status="failed",
                            requested_frequency=requested_frequency,
                            actual_frequency=requested_frequency,
                            source_url=target_url,
                            error_code=STATUS_HTTP_ERROR,
                            classification=STATUS_HTTP_ERROR,
                            ingestion_method="blocked",
                            fallback_commodity_keys=alternatives,
                            error_message=err_msg,
                            diagnostics=diagnostics,
                        )

                    if (
                        primary_signals["has_cookie_challenge"] or primary_signals["has_captcha_or_waf"]
                    ) and primary_signals["table_count"] == 0:
                        err_msg = (
                            f"SunSirs returned HTTP {primary_status} ({primary_signals['html_bytes']} bytes) containing `<meta name='robots' content='noindex,noarchive'>` "
                            "and a JavaScript `HW_CHECK` anti-bot cookie challenge (`document.cookie = \"HW_CHECK\"...`) with 0 commodity table rows. "
                            "Anti-bot bypass is disallowed; configure `SUNSIRS_EXPORT_DIR` CSV exports or commercial API credentials (`SUNSIRS_API_URL`/`SUNSIRS_API_KEY`)."
                        )
                        _emit_structured_log(
                            logging.WARNING,
                            requested_resource=target_url,
                            response_status=primary_status,
                            classification=STATUS_ANTIBOT_CHALLENGE,
                            error_description=err_msg,
                            records_processed=0,
                            data_source_used="direct_web_probe",
                            extra=diagnostics,
                        )
                        return SourceFetchResult(
                            source_key="sunsirs",
                            commodity_key=spec.commodity_key,
                            commodity_name=spec.commodity_name,
                            status="blocked",
                            requested_frequency=requested_frequency,
                            actual_frequency=requested_frequency,
                            source_url=target_url,
                            error_code=STATUS_ANTIBOT_CHALLENGE,
                            classification=STATUS_ANTIBOT_CHALLENGE,
                            ingestion_method="blocked",
                            fallback_commodity_keys=alternatives,
                            error_message=err_msg,
                            diagnostics=diagnostics,
                        )

                    pages_collected[primary_url_resolved] = body_text

                    # Collect public monthly archive pages discovered inside the valid primary HTML
                    if primary_status == 200 and primary_signals["table_count"] > 0 and max_archive_pages > 0:
                        _, discovered_archives = _extract_sunsirs_monthly_table(
                            body_text, spec, primary_url_resolved
                        )
                        fetched_arch = 0
                        for arch_url in discovered_archives:
                            if fetched_arch >= max_archive_pages:
                                break
                            if arch_url in {target_url, primary_url_resolved} or arch_url in pages_collected:
                                continue
                            if http_client_factory is None:
                                time.sleep(0.8)
                            try:
                                if http_client_factory is None:
                                    arch_resp = client.get(
                                        arch_url,
                                        timeout=httpx.Timeout(connect=8.0, read=10.0, write=8.0, pool=8.0),
                                    )
                                else:
                                    arch_resp = client.get(arch_url)
                            except Exception:
                                # Stop polling archive links cleanly while retaining collected months
                                break
                            if int(arch_resp.status_code) != 200:
                                break
                            arch_html = arch_resp.text or ""
                            arch_sig = _extract_html_title_and_signals(arch_html)
                            if (arch_sig["has_cookie_challenge"] or arch_sig["has_captcha_or_waf"]) and arch_sig["table_count"] == 0:
                                break
                            pages_collected[str(arch_resp.url)] = arch_html
                            fetched_arch += 1

                if use_cache and pages_collected and primary_signals.get("table_count", 0) > 0:
                    cls = type(self)
                    with cls._web_cache_lock:
                        cls._cached_pages.clear()
                        cls._cached_pages.update(pages_collected)
                        cls._cached_at = time.monotonic()

            except httpx.TimeoutException as exc:
                err_msg = (
                    f"Connection timed out waiting for `{target_url}` ({type(exc).__name__}). "
                    "Cannot distinguish page contents until origin responds; no fallback values fabricated."
                )
                _emit_structured_log(
                    logging.WARNING,
                    requested_resource=target_url,
                    response_status=None,
                    classification=STATUS_CONNECTION_TIMEOUT,
                    error_description=err_msg,
                    records_processed=0,
                    data_source_used="direct_web_probe",
                )
                return SourceFetchResult(
                    source_key="sunsirs",
                    commodity_key=spec.commodity_key,
                    commodity_name=spec.commodity_name,
                    status="failed",
                    requested_frequency=requested_frequency,
                    actual_frequency=requested_frequency,
                    source_url=target_url,
                    error_code=STATUS_CONNECTION_TIMEOUT,
                    classification=STATUS_CONNECTION_TIMEOUT,
                    ingestion_method="blocked",
                    fallback_commodity_keys=alternatives,
                    error_message=err_msg,
                    diagnostics={"requested_url": target_url, "exception": type(exc).__name__},
                )
            except Exception as exc:
                is_ssl = _is_ssl_exception(exc)
                cls_code = STATUS_SSL_CERTIFICATE_ERROR if is_ssl else STATUS_HTTP_ERROR
                err_msg = (
                    f"SSL/TLS certificate validation failed connecting to `{target_url}` ({exc}). TLS verification remains strictly enabled."
                    if is_ssl
                    else f"Network request to `{target_url}` failed ({type(exc).__name__}: {exc})."
                )
                _emit_structured_log(
                    logging.ERROR,
                    requested_resource=target_url,
                    response_status=None,
                    classification=cls_code,
                    error_description=err_msg,
                    records_processed=0,
                    data_source_used="direct_web_probe",
                )
                return SourceFetchResult(
                    source_key="sunsirs",
                    commodity_key=spec.commodity_key,
                    commodity_name=spec.commodity_name,
                    status="failed",
                    requested_frequency=requested_frequency,
                    actual_frequency=requested_frequency,
                    source_url=target_url,
                    error_code=cls_code,
                    classification=cls_code,
                    ingestion_method="blocked",
                    fallback_commodity_keys=alternatives,
                    error_message=err_msg,
                    diagnostics={"requested_url": target_url, "exception": type(exc).__name__},
                )

        diagnostics = {
            "requested_url": target_url,
            "final_url": primary_url_resolved,
            "http_status": primary_status,
            "pages_parsed": len(pages_collected),
            "served_from_cache": served_from_cache,
            **primary_signals,
        }

        dedup_rows: List[NormalizedPriceObservation] = []
        seen_obs: set[Tuple[date, str]] = set()
        for page_url, page_html in pages_collected.items():
            for obs in _parse_open_html_table(page_html, spec, requested_frequency, page_url):
                key = (obs.observation_date, obs.original_unit)
                if key in seen_obs:
                    continue
                seen_obs.add(key)
                dedup_rows.append(obs)

        parsed_rows = sorted(dedup_rows, key=lambda o: o.observation_date)
        if date_from:
            parsed_rows = [o for o in parsed_rows if o.observation_date >= date_from]
        if date_to:
            parsed_rows = [o for o in parsed_rows if o.observation_date <= date_to]

        if parsed_rows:
            _emit_structured_log(
                logging.INFO,
                requested_resource=primary_url_resolved,
                response_status=primary_status,
                classification=STATUS_INGESTION_SUCCESS,
                error_description=None,
                records_processed=len(parsed_rows),
                data_source_used="direct_web",
                extra=diagnostics,
            )
            return SourceFetchResult(
                source_key="sunsirs",
                commodity_key=spec.commodity_key,
                commodity_name=spec.commodity_name,
                status="completed",
                requested_frequency=requested_frequency,
                actual_frequency="monthly",
                frequency_note=(
                    f"Extracted {len(parsed_rows)} verified public SunSirs monthly spot observations across "
                    f"{len(pages_collected)} public page(s) via strict HTTPS (verify=True)."
                ),
                observations=parsed_rows,
                records_fetched=len(parsed_rows),
                source_url=primary_url_resolved,
                classification=STATUS_INGESTION_SUCCESS,
                ingestion_method="direct_web",
                fallback_commodity_keys=alternatives,
                diagnostics={**diagnostics, "connection_state": STATUS_CONNECTED},
            )

        # Connected cleanly (no anti-bot signature), yet 0 matching monthly spot rows found
        err_msg = (
            f"Connected to SunSirs (HTTP {primary_status}, {primary_signals.get('html_bytes', 0)} bytes, {primary_signals.get('table_count', 0)} HTML tables), "
            f"but no structured historical rows matched `{spec.commodity_key}`. Requires commercial subscription API (`SUNSIRS_API_URL`/`SUNSIRS_API_KEY`) or CSV export (`SUNSIRS_EXPORT_DIR`)."
        )
        _emit_structured_log(
            logging.WARNING,
            requested_resource=target_url,
            response_status=primary_status,
            classification=STATUS_DATA_NOT_FOUND,
            error_description=err_msg,
            records_processed=0,
            data_source_used="direct_web_probe",
            extra={**diagnostics, "connection_state": STATUS_CONNECTED},
        )
        return SourceFetchResult(
            source_key="sunsirs",
            commodity_key=spec.commodity_key,
            commodity_name=spec.commodity_name,
            status="failed",
            requested_frequency=requested_frequency,
            actual_frequency=requested_frequency,
            source_url=primary_url_resolved,
            error_code=STATUS_DATA_NOT_FOUND,
            classification=STATUS_DATA_NOT_FOUND,
            ingestion_method="blocked",
            fallback_commodity_keys=alternatives,
            error_message=err_msg,
            diagnostics={**diagnostics, "connection_state": STATUS_CONNECTED},
        )

    def fetch_observations(
        self,
        commodity_key: str,
        *,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        requested_frequency: str = "monthly",
        export_dir_override: Optional[Path] = None,
        http_client_factory: Optional[Callable[..., httpx.Client]] = None,
    ) -> SourceFetchResult:
        spec = SUNSIRS_SERIES.get(
            commodity_key,
            CommoditySpec(
                commodity_key=commodity_key,
                commodity_name=commodity_key,
                source_key="sunsirs",
                series_code=commodity_key.upper(),
                native_frequency="monthly",
                supported_frequencies=["monthly"],
                default_unit="CNY/mt",
                currency="CNY",
            ),
        )

        # Priority 1: Official Enterprise API (only if authorized URL + key configured)
        api_result = self._try_official_api(
            spec,
            date_from=date_from,
            date_to=date_to,
            requested_frequency=requested_frequency,
        )
        if api_result is not None and api_result.status == "completed":
            return api_result

        # Priority 2: Licensed CSV Export Ingestion (`SUNSIRS_EXPORT_DIR`)
        export_dir = self._resolve_export_dir(export_dir_override)
        if export_dir is not None:
            csv_result = self._try_local_export(
                spec,
                export_dir,
                date_from=date_from,
                date_to=date_to,
                requested_frequency=requested_frequency,
            )
            if csv_result is not None:
                return csv_result

        # If official API attempted and failed with concrete error while CSV fallback is absent, report API error directly
        if api_result is not None:
            return api_result

        # Priority 3: Read-only HTTPS website diagnostic (distinguishes timeouts/SSL/HTTP/anti-bot cleanly)
        return self._probe_website_safely(
            spec,
            date_from=date_from,
            date_to=date_to,
            requested_frequency=requested_frequency,
            http_client_factory=http_client_factory,
        )
