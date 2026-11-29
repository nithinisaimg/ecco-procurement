"""
ECCO Procurement Intelligence — Relational Schema for Synthetic 2020-2026 Dataset

Defines the normalized relational schema (`synthetic` PostgreSQL schema) matching
the ER diagram and data dictionary of ECCO_Procurement_Synthetic_2020_2026 while
preserving `public` application/ETL metadata tables untouched.
"""

from datetime import datetime
from typing import Dict, List, Tuple

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    MetaData,
    Numeric,
    Table,
    Text,
)


SYNTHETIC_SCHEMA = "synthetic"
STAGING_SCHEMA = "synthetic_staging"

DATASET_PROVENANCE = "ECCO_Procurement_Synthetic_2020_2026 Demonstration Package"
DATASET_DISCLAIMER = (
    "IMPORTANT: This is fully synthetic demonstration data, NOT authentic ECCO "
    "procurement, vendor, commodity or currency data. All prices, FX rates, "
    "lead times, quality and performance observations are simulated."
)


# Canonical mapping of dataset CSV files -> table names and expected ordered columns
DATASET_TABLE_SPECS: List[Tuple[str, str, List[str]]] = [
    (
        "dim_purchasing_org",
        "dim_purchasing_org.csv",
        ["purch_org_id", "purch_org_name"],
    ),
    (
        "dim_plant",
        "dim_plant.csv",
        ["plant_id", "plant_name", "country_code", "local_currency", "purch_org_id"],
    ),
    (
        "dim_commodity",
        "dim_commodity.csv",
        ["commodity_id", "commodity_name", "index_unit", "source_label", "source_type"],
    ),
    (
        "dim_vendor",
        "dim_vendor.csv",
        [
            "vendor_id",
            "vendor_name",
            "vendor_country",
            "preferred_currency",
            "approved_status",
            "payment_terms_days",
            "incoterm",
            "vendor_tier",
        ],
    ),
    (
        "dim_material",
        "dim_material.csv",
        [
            "material_id",
            "material_7",
            "material_description",
            "material_group_id",
            "material_group_name",
            "base_uom",
            "product_category",
            "active_from",
            "active_to",
        ],
    ),
    (
        "bridge_vendor_material",
        "bridge_vendor_material.csv",
        [
            "vendor_material_id",
            "material_id",
            "vendor_id",
            "plant_id",
            "contract_id",
            "approved_from",
            "approved_to",
            "contract_currency",
            "quoted_unit_price",
            "lead_time_days",
            "min_order_qty",
            "allocation_target_pct",
        ],
    ),
    (
        "bridge_material_commodity",
        "bridge_material_commodity.csv",
        [
            "material_id",
            "commodity_id",
            "exposure_weight",
            "lag_months",
            "mapping_confidence",
            "valid_from",
        ],
    ),
    (
        "fact_commodity_monthly",
        "fact_commodity_monthly.csv",
        [
            "commodity_id",
            "month",
            "index_price",
            "index_currency",
            "index_unit",
            "publication_status",
            "benchmark_region",
        ],
    ),
    (
        "fact_fx_monthly",
        "fact_fx_monthly.csv",
        [
            "month",
            "from_currency",
            "to_currency",
            "units_per_eur",
            "rate_type",
            "source_label",
        ],
    ),
    (
        "fact_vendor_performance_quarterly",
        "fact_vendor_performance_quarterly.csv",
        [
            "performance_id",
            "vendor_id",
            "plant_id",
            "quarter_start",
            "quarter_end",
            "delivery_lines",
            "on_time_delivery_pct",
            "defect_rate_pct",
            "avg_actual_lead_days",
            "price_variance_pct",
            "capacity_utilization_pct",
        ],
    ),
    (
        "data_quality_issue_register",
        "data_quality_issue_register.csv",
        [
            "issue_id",
            "issue_code",
            "table_name",
            "record_id",
            "business_key",
            "description",
            "recommended_handling",
        ],
    ),
    (
        "data_dictionary",
        "data_dictionary.csv",
        [
            "table_name",
            "column_name",
            "data_type",
            "description",
            "nullable",
            "table_grain",
            "primary_key",
            "expected_relationship",
            "example_value",
        ],
    ),
    (
        "fact_procurement_monthly",
        "fact_procurement_monthly.csv",
        [
            "procurement_id",
            "purch_org_id",
            "material_7",
            "material_id",
            "vendor_id",
            "vendor_material_id",
            "material_description",
            "plant_id",
            "material_group_id",
            "month",
            "order_value_local",
            "order_currency",
            "po_qty",
            "po_uom",
            "gr_qty",
            "gr_uom",
            "unit_price_local",
            "order_value_eur",
            "is_zero_activity",
            "source_system",
            "document_grain",
        ],
    ),
]


# Mapping of DQ01-DQ12 rules to target columns, tables, and severity for API reporting
DQ_RULE_CATALOG: Dict[str, Dict[str, str]] = {
    "DQ01": {
        "issue_name": "Missing order value",
        "target_table": "fact_procurement_monthly",
        "target_column": "order_value_local",
        "severity": "CRITICAL",
        "recommended_handling": "NULL numeric; retained as missing, not zero",
    },
    "DQ02": {
        "issue_name": "Missing PO quantity",
        "target_table": "fact_procurement_monthly",
        "target_column": "po_qty",
        "severity": "CRITICAL",
        "recommended_handling": "Cannot calculate unit price",
    },
    "DQ03": {
        "issue_name": "GR exceeds PO",
        "target_table": "fact_procurement_monthly",
        "target_column": "gr_qty",
        "severity": "WARNING",
        "recommended_handling": "Possible timing, returns, unit or reconciliation issue",
    },
    "DQ04": {
        "issue_name": "Negative goods receipt",
        "target_table": "fact_procurement_monthly",
        "target_column": "gr_qty",
        "severity": "CRITICAL",
        "recommended_handling": "Return or reversal; do not discard without event context",
    },
    "DQ05": {
        "issue_name": "Price spike",
        "target_table": "fact_procurement_monthly",
        "target_column": "order_value_local",
        "severity": "WARNING",
        "recommended_handling": "Extreme unit-price outlier",
    },
    "DQ06": {
        "issue_name": "Invalid currency",
        "target_table": "fact_procurement_monthly",
        "target_column": "order_currency",
        "severity": "CRITICAL",
        "recommended_handling": "Non-ISO currency code",
    },
    "DQ07": {
        "issue_name": "Invalid vendor key",
        "target_table": "fact_procurement_monthly",
        "target_column": "vendor_id",
        "severity": "CRITICAL",
        "recommended_handling": "FK mismatch requires master-data resolution via vendor_material_id",
    },
    "DQ08": {
        "issue_name": "Duplicate business key",
        "target_table": "fact_procurement_monthly",
        "target_column": "vendor_material_id,month",
        "severity": "CRITICAL",
        "recommended_handling": "Repeated aggregate row; avoid double counting",
    },
    "DQ09": {
        "issue_name": "Incorrect quantity unit",
        "target_table": "fact_procurement_monthly",
        "target_column": "po_uom",
        "severity": "WARNING",
        "recommended_handling": "Unit conversion needed",
    },
    "DQ10": {
        "issue_name": "Missing month for expected series",
        "target_table": "fact_procurement_monthly",
        "target_column": "vendor_material_id,month",
        "severity": "WARNING",
        "recommended_handling": "No row exists, not equivalent to zero purchase",
    },
    "DQ11": {
        "issue_name": "Zero quantity with spend",
        "target_table": "fact_procurement_monthly",
        "target_column": "po_qty,order_value_local",
        "severity": "WARNING",
        "recommended_handling": "Possible freight, adjustment or posting error",
    },
    "DQ12": {
        "issue_name": "Delayed GR",
        "target_table": "fact_procurement_monthly",
        "target_column": "gr_qty",
        "severity": "WARNING",
        "recommended_handling": "PO in month but receipt delayed or unmatched",
    },
}


def build_synthetic_metadata(
    schema_name: str = SYNTHETIC_SCHEMA,
    enforce_constraints: bool = True,
) -> MetaData:
    """
    Build SQLAlchemy MetaData describing the relational dataset tables.

    When `enforce_constraints=False` (used for staging tables), foreign keys
    and secondary indexes are omitted to enable high-speed COPY ingestion
    prior to validation and atomic replacement.
    """
    metadata = MetaData(schema=schema_name)

    def fk(target: str) -> list:
        return [ForeignKey(f"{schema_name}.{target}")] if enforce_constraints else []

    Table(
        "dim_purchasing_org",
        metadata,
        Column("purch_org_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("purch_org_name", Text, nullable=False),
    )

    Table(
        "dim_plant",
        metadata,
        Column("plant_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("plant_name", Text, nullable=False),
        Column("country_code", Text, nullable=False),
        Column("local_currency", Text, nullable=False),
        Column("purch_org_id", Text, *fk("dim_purchasing_org.purch_org_id"), nullable=False),
    )

    Table(
        "dim_commodity",
        metadata,
        Column("commodity_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("commodity_name", Text, nullable=False),
        Column("index_unit", Text, nullable=False),
        Column("source_label", Text, nullable=False),
        Column("source_type", Text, nullable=False),
    )

    Table(
        "dim_vendor",
        metadata,
        Column("vendor_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("vendor_name", Text, nullable=False),
        Column("vendor_country", Text, nullable=False),
        Column("preferred_currency", Text, nullable=False),
        Column("approved_status", Text, nullable=False),
        Column("payment_terms_days", Integer, nullable=False),
        Column("incoterm", Text, nullable=False),
        Column("vendor_tier", Text, nullable=False),
    )

    Table(
        "dim_material",
        metadata,
        Column("material_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("material_7", Text, nullable=False),
        Column("material_description", Text, nullable=False),
        Column("material_group_id", Text, nullable=False),
        Column("material_group_name", Text, nullable=False),
        Column("base_uom", Text, nullable=False),
        Column("product_category", Text, nullable=False),
        Column("active_from", Date, nullable=False),
        Column("active_to", Date, nullable=True),
    )

    Table(
        "bridge_vendor_material",
        metadata,
        Column("vendor_material_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("material_id", Text, *fk("dim_material.material_id"), nullable=False),
        Column("vendor_id", Text, *fk("dim_vendor.vendor_id"), nullable=False),
        Column("plant_id", Text, *fk("dim_plant.plant_id"), nullable=False),
        Column("contract_id", Text, nullable=False),
        Column("approved_from", Date, nullable=False),
        Column("approved_to", Date, nullable=True),
        Column("contract_currency", Text, nullable=False),
        Column("quoted_unit_price", Numeric(18, 4), nullable=False),
        Column("lead_time_days", Integer, nullable=False),
        Column("min_order_qty", Integer, nullable=False),
        Column("allocation_target_pct", Integer, nullable=False),
    )

    Table(
        "bridge_material_commodity",
        metadata,
        Column("material_id", Text, *fk("dim_material.material_id"), primary_key=enforce_constraints, nullable=False),
        Column("commodity_id", Text, *fk("dim_commodity.commodity_id"), primary_key=enforce_constraints, nullable=False),
        Column("exposure_weight", Numeric(10, 4), nullable=False),
        Column("lag_months", Integer, nullable=False),
        Column("mapping_confidence", Text, nullable=False),
        Column("valid_from", Date, nullable=False),
    )

    Table(
        "fact_commodity_monthly",
        metadata,
        Column("commodity_id", Text, *fk("dim_commodity.commodity_id"), primary_key=enforce_constraints, nullable=False),
        Column("month", Date, primary_key=enforce_constraints, nullable=False),
        Column("index_price", Numeric(18, 4), nullable=True),
        Column("index_currency", Text, nullable=False),
        Column("index_unit", Text, nullable=False),
        Column("publication_status", Text, nullable=False),
        Column("benchmark_region", Text, nullable=False),
    )

    Table(
        "fact_fx_monthly",
        metadata,
        Column("month", Date, primary_key=enforce_constraints, nullable=False),
        Column("from_currency", Text, primary_key=enforce_constraints, nullable=False),
        Column("to_currency", Text, primary_key=enforce_constraints, nullable=False),
        Column("units_per_eur", Numeric(18, 7), nullable=False),
        Column("rate_type", Text, nullable=False),
        Column("source_label", Text, nullable=False),
    )

    # Note: fact_procurement_monthly deliberately does NOT put an FK on vendor_id
    # because DQ07 intentionally injects vendor_id='999999'. Canonical joins use
    # vendor_material_id -> bridge_vendor_material.vendor_material_id.
    fact_proc = Table(
        "fact_procurement_monthly",
        metadata,
        Column("procurement_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("purch_org_id", Text, *fk("dim_purchasing_org.purch_org_id"), nullable=False),
        Column("material_7", Text, nullable=False),
        Column("material_id", Text, *fk("dim_material.material_id"), nullable=False),
        Column("vendor_id", Text, nullable=False),
        Column("vendor_material_id", Text, *fk("bridge_vendor_material.vendor_material_id"), nullable=False),
        Column("material_description", Text, nullable=False),
        Column("plant_id", Text, *fk("dim_plant.plant_id"), nullable=False),
        Column("material_group_id", Text, nullable=False),
        Column("month", Date, nullable=False),
        Column("order_value_local", Numeric(18, 2), nullable=True),
        Column("order_currency", Text, nullable=False),
        Column("po_qty", Numeric(18, 3), nullable=True),
        Column("po_uom", Text, nullable=False),
        Column("gr_qty", Numeric(18, 3), nullable=False),
        Column("gr_uom", Text, nullable=False),
        Column("unit_price_local", Numeric(18, 4), nullable=True),
        Column("order_value_eur", Numeric(18, 2), nullable=True),
        Column("is_zero_activity", Integer, nullable=False),
        Column("source_system", Text, nullable=False),
        Column("document_grain", Text, nullable=False),
    )

    fact_vp = Table(
        "fact_vendor_performance_quarterly",
        metadata,
        Column("performance_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("vendor_id", Text, *fk("dim_vendor.vendor_id"), nullable=False),
        Column("plant_id", Text, *fk("dim_plant.plant_id"), nullable=False),
        Column("quarter_start", Date, nullable=False),
        Column("quarter_end", Date, nullable=False),
        Column("delivery_lines", Integer, nullable=False),
        Column("on_time_delivery_pct", Numeric(6, 2), nullable=False),
        Column("defect_rate_pct", Numeric(6, 2), nullable=False),
        Column("avg_actual_lead_days", Integer, nullable=False),
        Column("price_variance_pct", Numeric(8, 2), nullable=False),
        Column("capacity_utilization_pct", Numeric(6, 2), nullable=False),
    )

    dq_reg = Table(
        "data_quality_issue_register",
        metadata,
        Column("issue_id", Text, primary_key=enforce_constraints, nullable=False),
        Column("issue_code", Text, nullable=False),
        Column("table_name", Text, nullable=False),
        Column("record_id", Text, nullable=False),
        Column("business_key", Text, nullable=False),
        Column("description", Text, nullable=False),
        Column("recommended_handling", Text, nullable=False),
    )

    Table(
        "data_dictionary",
        metadata,
        Column("table_name", Text, primary_key=enforce_constraints, nullable=False),
        Column("column_name", Text, primary_key=enforce_constraints, nullable=False),
        Column("data_type", Text, nullable=False),
        Column("description", Text, nullable=False),
        Column("nullable", Text, nullable=False),
        Column("table_grain", Text, nullable=False),
        Column("primary_key", Text, nullable=False),
        Column("expected_relationship", Text, nullable=False),
        Column("example_value", Text, nullable=True),
    )

    Table(
        "dataset_manifest",
        metadata,
        Column("id", Integer, primary_key=enforce_constraints, nullable=False),
        Column("dataset_name", Text, nullable=False),
        Column("period_start", Date, nullable=False),
        Column("period_end", Date, nullable=False),
        Column("sku_count", Integer, nullable=False),
        Column("vendor_count", Integer, nullable=False),
        Column("relationship_count", Integer, nullable=False),
        Column("commodity_count", Integer, nullable=False),
        Column("synthetic", Boolean, nullable=False, default=True),
        Column("seed", BigInteger, nullable=True),
        Column("provenance", Text, nullable=False),
        Column("disclaimer", Text, nullable=False),
        Column("file_row_counts", JSON, nullable=False),
        Column("issue_counts", JSON, nullable=False),
        Column("imported_at", DateTime, nullable=False, default=datetime.utcnow),
    )

    if enforce_constraints:
        Index(f"ix_{schema_name}_proc_month", fact_proc.c.month)
        Index(f"ix_{schema_name}_proc_vm", fact_proc.c.vendor_material_id)
        Index(f"ix_{schema_name}_proc_mat", fact_proc.c.material_id)
        Index(f"ix_{schema_name}_proc_ven", fact_proc.c.vendor_id)
        Index(f"ix_{schema_name}_proc_plant", fact_proc.c.plant_id)
        Index(f"ix_{schema_name}_proc_zero", fact_proc.c.is_zero_activity)
        Index(f"ix_{schema_name}_proc_vm_month", fact_proc.c.vendor_material_id, fact_proc.c.month)
        Index(f"ix_{schema_name}_vp_vpq", fact_vp.c.vendor_id, fact_vp.c.plant_id, fact_vp.c.quarter_start)
        Index(f"ix_{schema_name}_dq_code", dq_reg.c.issue_code)
        Index(f"ix_{schema_name}_dq_rec", dq_reg.c.record_id)

    return metadata
