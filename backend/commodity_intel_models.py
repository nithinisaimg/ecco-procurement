"""
ECCO Procurement Intelligence — AI Commodity Intelligence & RAG Schema Models

Isolated PostgreSQL schema (`commodity_intel`) for the Raw Material Commodity
Mapping dataset, external commodity source registry, normalized historical and
latest price series, LangGraph retrieval jobs, and the dedicated RAG knowledge base.

Preserves `public` and `synthetic` tables untouched.
"""

from datetime import datetime
from typing import Dict, List

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    MetaData,
    Numeric,
    String,
    Table,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB

COMMODITY_INTEL_SCHEMA = "commodity_intel"

commodity_intel_metadata = MetaData(schema=COMMODITY_INTEL_SCHEMA)

# Use JSONB on PostgreSQL while keeping generic JSON compatibility cleanly
JSONVariant = JSON().with_variant(JSONB(), "postgresql")


import_batches = Table(
    "import_batches",
    commodity_intel_metadata,
    Column("batch_id", Integer, primary_key=True, autoincrement=True),
    Column("filename", Text, nullable=False),
    Column("file_path", Text, nullable=False),
    Column("file_sha256", Text, nullable=False),
    Column("encoding_used", Text, nullable=False),
    Column("status", Text, nullable=False, default="completed"),
    Column("total_csv_rows", Integer, nullable=False, default=0),
    Column("non_empty_rows", Integer, nullable=False, default=0),
    Column("raw_rows_loaded", Integer, nullable=False, default=0),
    Column("normalized_rows_loaded", Integer, nullable=False, default=0),
    Column("summary_rows_flagged", Integer, nullable=False, default=0),
    Column("blank_rows_skipped", Integer, nullable=False, default=0),
    Column("validation_report", JSONVariant, nullable=False),
    Column("imported_at", DateTime, nullable=False, default=datetime.utcnow),
)


source_registry = Table(
    "source_registry",
    commodity_intel_metadata,
    Column("source_key", Text, primary_key=True),
    Column("source_name", Text, nullable=False),
    Column("adapter_type", Text, nullable=False),
    Column("base_url", Text, nullable=True),
    Column("access_mode", Text, nullable=False),
    Column("is_automated", Boolean, nullable=False, default=False),
    Column("supported_frequencies", JSONVariant, nullable=False),
    Column("default_frequency", Text, nullable=False),
    Column("requires_env_key", Text, nullable=True),
    Column("last_status", Text, nullable=False, default="ready"),
    Column("last_checked_at", DateTime, nullable=True),
    Column("last_message", Text, nullable=True),
    Column("mapped_material_count", Integer, nullable=False, default=0),
    Column("total_mapped_spend", Numeric(18, 2), nullable=False, default=0),
    Column("notes", Text, nullable=True),
)


raw_mapping_rows = Table(
    "raw_mapping_rows",
    commodity_intel_metadata,
    Column("raw_row_id", BigInteger, primary_key=True, autoincrement=True),
    Column(
        "batch_id",
        Integer,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.import_batches.batch_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("csv_row_number", Integer, nullable=False),
    Column("is_summary_row", Boolean, nullable=False, default=False),
    Column("raw_material_7", Text, nullable=True),
    Column("raw_material_group", Text, nullable=True),
    Column("raw_sum_order_val", Text, nullable=True),
    Column("raw_supplier", Text, nullable=True),
    Column("raw_ranking", Text, nullable=True),
    Column("raw_material_description", Text, nullable=True),
    Column("raw_material_content", Text, nullable=True),
    Column("raw_commodities_composition", Text, nullable=True),
    Column("raw_index_reference", Text, nullable=True),
    Column("raw_category_manager", Text, nullable=True),
    Column("raw_comments", Text, nullable=True),
    Column("raw_website", Text, nullable=True),
    Column("raw_commodity_to_use", Text, nullable=True),
    Column("raw_unnamed_13", Text, nullable=True),
    Column("raw_spend", Text, nullable=True),
    Column("raw_spend_pct", Text, nullable=True),
    Column("raw_payload", JSONVariant, nullable=False),
    Column("imported_at", DateTime, nullable=False, default=datetime.utcnow),
)


normalized_mappings = Table(
    "normalized_mappings",
    commodity_intel_metadata,
    Column("mapping_id", BigInteger, primary_key=True, autoincrement=True),
    Column(
        "batch_id",
        Integer,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.import_batches.batch_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column(
        "raw_row_id",
        BigInteger,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.raw_mapping_rows.raw_row_id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    ),
    Column("material_key", Text, nullable=False, unique=True),
    Column("material_id", Text, nullable=True, index=True),
    Column("has_missing_material_id", Boolean, nullable=False, default=False),
    Column("material_group_raw", Text, nullable=True),
    Column("material_group_code", Text, nullable=True, index=True),
    Column("material_group_name", Text, nullable=True, index=True),
    Column("supplier_raw", Text, nullable=True),
    Column("supplier_id", Text, nullable=True, index=True),
    Column("supplier_name", Text, nullable=True, index=True),
    Column("ranking", Integer, nullable=True, index=True),
    Column("material_description", Text, nullable=True),
    Column("material_content", Text, nullable=True),
    Column("commodities_composition", Text, nullable=True),
    Column("index_reference", Text, nullable=True),
    Column("category_manager", Text, nullable=True, index=True),
    Column("comments", Text, nullable=True),
    Column("website_raw", Text, nullable=True),
    Column("website_url", Text, nullable=True),
    Column(
        "source_key",
        Text,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.source_registry.source_key"),
        nullable=False,
        index=True,
    ),
    Column("commodity_to_use", Text, nullable=True, index=True),
    Column("normalized_commodity_name", Text, nullable=True, index=True),
    Column("commodity_series_key", Text, nullable=True, index=True),
    Column("spend_amount", Numeric(18, 2), nullable=True),
    Column("spend_pct", Numeric(10, 4), nullable=True),
    Column("summary_callout_label", Text, nullable=True),
    Column("summary_callout_spend", Numeric(18, 2), nullable=True),
    Column("summary_callout_pct", Numeric(10, 4), nullable=True),
    Column("is_top_100", Boolean, nullable=False, default=False, index=True),
    Column("is_discontinued", Boolean, nullable=False, default=False),
    Column("dq_flags", JSONVariant, nullable=False),
    Column("created_at", DateTime, nullable=False, default=datetime.utcnow),
)


commodity_prices = Table(
    "commodity_prices",
    commodity_intel_metadata,
    Column("price_id", BigInteger, primary_key=True, autoincrement=True),
    Column(
        "source_key",
        Text,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.source_registry.source_key"),
        nullable=False,
        index=True,
    ),
    Column("commodity_key", Text, nullable=False, index=True),
    Column("commodity_name", Text, nullable=False),
    Column("series_code", Text, nullable=False),
    Column("frequency", Text, nullable=False, index=True),
    Column("observation_date", Date, nullable=False, index=True),
    Column("period_label", Text, nullable=False),
    Column("original_value", Numeric(18, 6), nullable=False),
    Column("original_unit", Text, nullable=False),
    Column("original_currency", Text, nullable=False),
    Column("normalized_value", Numeric(18, 6), nullable=False),
    Column("normalized_unit", Text, nullable=False),
    Column("normalized_currency", Text, nullable=False),
    Column("source_url", Text, nullable=False),
    Column("retrieval_timestamp", DateTime, nullable=False, default=datetime.utcnow),
    Column("job_id", Text, nullable=True, index=True),
    Column("raw_metadata", JSONVariant, nullable=True),
    UniqueConstraint(
        "source_key",
        "commodity_key",
        "frequency",
        "observation_date",
        "original_unit",
        name="uq_commodity_price_observation",
    ),
)

Index(
    "ix_commodity_prices_lookup",
    commodity_prices.c.commodity_key,
    commodity_prices.c.frequency,
    commodity_prices.c.observation_date.desc(),
)


retrieval_jobs = Table(
    "retrieval_jobs",
    commodity_intel_metadata,
    Column("job_id", Text, primary_key=True),
    Column("requested_scope", Text, nullable=False),
    Column("requested_commodities", JSONVariant, nullable=False),
    Column("requested_sources", JSONVariant, nullable=False),
    Column("frequency", Text, nullable=False),
    Column("date_from", Date, nullable=True),
    Column("date_to", Date, nullable=True),
    Column("status", Text, nullable=False, default="queued", index=True),
    Column("current_stage", Text, nullable=False, default="Ready"),
    Column("total_items", Integer, nullable=False, default=0),
    Column("completed_items", Integer, nullable=False, default=0),
    Column("records_fetched", Integer, nullable=False, default=0),
    Column("records_inserted", Integer, nullable=False, default=0),
    Column("records_updated", Integer, nullable=False, default=0),
    Column("records_skipped", Integer, nullable=False, default=0),
    Column("error_message", Text, nullable=True),
    Column("agent_trace", JSONVariant, nullable=False),
    Column("created_at", DateTime, nullable=False, default=datetime.utcnow),
    Column("started_at", DateTime, nullable=True),
    Column("finished_at", DateTime, nullable=True),
)


retrieval_job_items = Table(
    "retrieval_job_items",
    commodity_intel_metadata,
    Column("item_id", BigInteger, primary_key=True, autoincrement=True),
    Column(
        "job_id",
        Text,
        ForeignKey(f"{COMMODITY_INTEL_SCHEMA}.retrieval_jobs.job_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("commodity_key", Text, nullable=False),
    Column("commodity_name", Text, nullable=False),
    Column("source_key", Text, nullable=False),
    Column("status", Text, nullable=False, default="ready"),
    Column("stage", Text, nullable=False, default="Ready"),
    Column("records_fetched", Integer, nullable=False, default=0),
    Column("records_inserted", Integer, nullable=False, default=0),
    Column("records_updated", Integer, nullable=False, default=0),
    Column("records_skipped", Integer, nullable=False, default=0),
    Column("actual_frequency", Text, nullable=True),
    Column("date_range_actual", Text, nullable=True),
    Column("error_detail", Text, nullable=True),
    Column("updated_at", DateTime, nullable=False, default=datetime.utcnow),
)


kb_documents = Table(
    "kb_documents",
    commodity_intel_metadata,
    Column("doc_id", Text, primary_key=True),
    Column("doc_type", Text, nullable=False, index=True),
    Column("title", Text, nullable=False),
    Column("content", Text, nullable=False),
    Column("source_key", Text, nullable=True, index=True),
    Column("commodity_key", Text, nullable=True, index=True),
    Column("material_key", Text, nullable=True, index=True),
    Column("observation_date", Date, nullable=True),
    Column("metadata", JSONVariant, nullable=False),
    Column("embedding", JSONVariant, nullable=True),
    Column("updated_at", DateTime, nullable=False, default=datetime.utcnow),
)


kb_index_meta = Table(
    "kb_index_meta",
    commodity_intel_metadata,
    Column("meta_id", String(32), primary_key=True),
    Column("index_version", String(64), nullable=False),
    Column("vector_dim", Integer, nullable=False),
    Column("doc_count", Integer, nullable=False),
    Column("source_signature", String(128), nullable=False),
    Column("updated_at", DateTime, nullable=False, default=datetime.utcnow),
)


rag_query_logs = Table(
    "rag_query_logs",
    commodity_intel_metadata,
    Column("log_id", BigInteger, primary_key=True, autoincrement=True),
    Column("question", Text, nullable=False),
    Column("intent", Text, nullable=False, index=True),
    Column("confidence_score", Float, nullable=False, default=0.0),
    Column("confidence_label", Text, nullable=False),
    Column("top_retrieval_score", Float, nullable=False, default=0.0),
    Column("answered", Boolean, nullable=False, default=True, index=True),
    Column("failed_reason", Text, nullable=True),
    Column("created_at", DateTime, nullable=False, default=datetime.utcnow),
)


# Canonical catalog linking source_registry entries & tracked commodity series
DEFAULT_SOURCE_CATALOG: List[Dict[str, object]] = [
    {
        "source_key": "world_bank",
        "source_name": "World Bank Commodity Markets (Pink Sheet)",
        "adapter_type": "world_bank_pink_sheet",
        "base_url": "https://www.worldbank.org/en/research/commodity-markets",
        "access_mode": "public_excel_http",
        "is_automated": True,
        "supported_frequencies": ["monthly"],
        "default_frequency": "monthly",
        "requires_env_key": None,
        "last_status": "ready",
        "notes": (
            "Official monthly historical & latest Excel workbook (CMO-Historical-Data-Monthly.xlsx) "
            "published under Allow:/ robots policy. Provides Energy Index (2010=100), Cotton A Index ($/kg), "
            "Crude oil average/Brent ($/bbl), Natural rubber TSR20 & RSS3 ($/kg), and Aluminum ($/mt)."
        ),
    },
    {
        "source_key": "fred",
        "source_name": "FRED — St. Louis Fed Economic Data (PPI WPU09120325)",
        "adapter_type": "fred_series",
        "base_url": "https://fred.stlouisfed.org/series/WPU09120325",
        "access_mode": "public_csv_or_api",
        "is_automated": True,
        "supported_frequencies": ["monthly"],
        "default_frequency": "monthly",
        "requires_env_key": "FRED_API_KEY (optional; public fredgraph.csv supported)",
        "last_status": "ready",
        "notes": (
            "Producer Price Index by Commodity: Pulp, Paper, and Allied Products: Corrugated Recyclable Paper "
            "(WPU09120325, Index 1982=100, monthly). Uses public fredgraph.csv endpoint when FRED_API_KEY is unset."
        ),
    },
    {
        "source_key": "anrpc",
        "source_name": "Association of Natural Rubber Producing Countries (ANRPC)",
        "adapter_type": "anrpc_daily_rubber",
        "base_url": "https://www.anrpc.org/anrpc-daily-price",
        "access_mode": "public_html_and_excel",
        "is_automated": True,
        "supported_frequencies": ["daily", "weekly", "monthly"],
        "default_frequency": "daily",
        "requires_env_key": None,
        "last_status": "ready",
        "notes": (
            "Daily physical natural rubber prices (SMR 20, STR 20, SIR 20, Bangkok RSS3) from the live "
            "ANRPC daily price table (US$/kg) plus downloadable ANRPC Excel archive (US cents/kg normalized to USD/kg)."
        ),
    },
    {
        "source_key": "sunsirs",
        "source_name": "SunSirs China Commodity Data Group",
        "adapter_type": "sunsirs_api_or_csv_export",
        "base_url": "https://www.sunsirs.com/uk/sdetail-month--.html",
        "access_mode": "official_api_or_licensed_csv_export",
        "is_automated": False,
        "supported_frequencies": ["daily", "monthly"],
        "default_frequency": "monthly",
        "requires_env_key": "SUNSIRS_API_URL + SUNSIRS_API_KEY, or SUNSIRS_EXPORT_DIR",
        "last_status": "blocked",
        "notes": (
            "HTTPS endpoint enforces `<meta name='robots' content='noindex,noarchive'>` and JavaScript cookie challenge "
            "`HW_CHECK` with 0 static table rows; commercial API requires corporate subscription (`support@sunsirs.com`). "
            "Configure `SUNSIRS_API_URL`/`SUNSIRS_API_KEY` or `SUNSIRS_EXPORT_DIR` CSV exports (`date,value,unit,currency`), "
            "or compare against transparent World Bank alternative benchmarks."
        ),
    },
    {
        "source_key": "icis_ihs",
        "source_name": "ICIS / S&P Global (IHS Markit) Petrochemical & Polymer Indices",
        "adapter_type": "subscription_api",
        "base_url": None,
        "access_mode": "requires_subscription_key",
        "is_automated": False,
        "supported_frequencies": ["weekly", "monthly"],
        "default_frequency": "monthly",
        "requires_env_key": "ICIS_API_KEY / IHS_API_KEY",
        "last_status": "requires_credentials",
        "notes": (
            "Commercial subscription benchmarks referenced in the mapping sheet (`ICIS`, `ICIS, IHS (for shoe application only)`). "
            "Requires enterprise credentials (`ICIS_API_KEY` or `IHS_API_KEY`) to enable automated ingestion."
        ),
    },
    {
        "source_key": "discontinued",
        "source_name": "Discontinued / Stop-Buying Materials",
        "adapter_type": "none",
        "base_url": None,
        "access_mode": "no_external_source",
        "is_automated": False,
        "supported_frequencies": [],
        "default_frequency": "monthly",
        "requires_env_key": None,
        "last_status": "discontinued",
        "notes": "Materials flagged with '-' website or '*stop buying' procurement comments.",
    },
    {
        "source_key": "unmapped",
        "source_name": "Unmapped / Pending Benchmark Assignment",
        "adapter_type": "none",
        "base_url": None,
        "access_mode": "no_external_source",
        "is_automated": False,
        "supported_frequencies": [],
        "default_frequency": "monthly",
        "requires_env_key": None,
        "last_status": "unmapped",
        "notes": "Materials beyond Rank 100 or awaiting category manager external website/index mapping.",
    },
]
