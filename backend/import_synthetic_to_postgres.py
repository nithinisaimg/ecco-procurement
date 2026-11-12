"""
ECCO Procurement Intelligence — Synthetic Dataset PostgreSQL Importer

Safely imports the synthetic dataset into an isolated PostgreSQL schema named `synthetic`.
Does NOT touch, overwrite or alter existing production tables (`public.sku`, `public.purchase`, etc.).
"""

import os
from pathlib import Path
import pandas as pd
from sqlalchemy import text
from database import engine

CSV_DIR = Path(__file__).resolve().parent.parent / "data" / "synthetic" / "ECCO_Procurement_Synthetic_2020_2026"

TABLE_FILES = [
    ("dim_plant", "dim_plant.csv"),
    ("dim_purchasing_org", "dim_purchasing_org.csv"),
    ("dim_commodity", "dim_commodity.csv"),
    ("dim_vendor", "dim_vendor.csv"),
    ("dim_material", "dim_material.csv"),
    ("bridge_vendor_material", "bridge_vendor_material.csv"),
    ("bridge_material_commodity", "bridge_material_commodity.csv"),
    ("fact_commodity_monthly", "fact_commodity_monthly.csv"),
    ("fact_fx_monthly", "fact_fx_monthly.csv"),
    ("fact_vendor_performance_quarterly", "fact_vendor_performance_quarterly.csv"),
    ("data_quality_issue_register", "data_quality_issue_register.csv"),
    ("data_dictionary", "data_dictionary.csv"),
    ("fact_procurement_monthly", "fact_procurement_monthly.csv"),
]


def import_synthetic_schema():
    print("Connecting to PostgreSQL...")
    with engine.connect() as conn:
        print("Creating isolated schema `synthetic` if not exists...")
        conn.execute(text("CREATE SCHEMA IF NOT EXISTS synthetic;"))
        conn.commit()

    for table_name, file_name in TABLE_FILES:
        file_path = CSV_DIR / file_name
        if not file_path.exists():
            print(f"Skipping {file_name} (file not found)")
            continue

        print(f"Reading {file_name}...")
        df = pd.read_csv(file_path)
        print(f"Writing {len(df):,} rows to synthetic.{table_name}...")
        df.to_sql(
            table_name,
            con=engine,
            schema="synthetic",
            if_exists="replace",
            index=False,
            chunksize=5000,
        )
        print(f"✓ synthetic.{table_name} imported.")

    print("\nAll synthetic demonstration tables successfully imported into PostgreSQL schema `synthetic`.")


if __name__ == "__main__":
    import_synthetic_schema()
