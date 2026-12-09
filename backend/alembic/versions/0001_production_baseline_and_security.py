"""Production hardening baseline: auth/RBAC, background jobs, RAG index meta, and MLOps provenance.

Revision ID: 0001_production_baseline
Revises:
Create Date: 2026-12-03
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision = "0001_production_baseline"
down_revision = None
branch_labels = None
depends_on = None


def _has_table(conn, table_name: str, schema: str = "public") -> bool:
    return inspect(conn).has_table(table_name, schema=schema)


def _has_column(conn, table_name: str, column_name: str, schema: str = "public") -> bool:
    if not _has_table(conn, table_name, schema=schema):
        return False
    cols = {c["name"] for c in inspect(conn).get_columns(table_name, schema=schema)}
    return column_name in cols


def upgrade() -> None:
    conn = op.get_bind()
    dialect = conn.dialect.name

    # Ensure schemas exist on PostgreSQL without mutating existing rows
    if dialect == "postgresql":
        conn.execute(sa.text("CREATE SCHEMA IF NOT EXISTS mlops"))
        conn.execute(sa.text("CREATE SCHEMA IF NOT EXISTS commodity_intel"))

    if not _has_table(conn, "users", schema="public"):
        op.create_table(
            "users",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("email", sa.String(255), nullable=False, unique=True),
            sa.Column("full_name", sa.String(120), nullable=False),
            sa.Column("role", sa.String(32), nullable=False, server_default="viewer"),
            sa.Column("password_hash", sa.Text(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("last_login_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_users_email", "users", ["email"], unique=True)

    if not _has_table(conn, "refresh_tokens", schema="public"):
        op.create_table(
            "refresh_tokens",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("token_hash", sa.String(128), nullable=False, unique=True),
            sa.Column("expires_at", sa.DateTime(), nullable=False),
            sa.Column("revoked", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_refresh_tokens_token_hash", "refresh_tokens", ["token_hash"], unique=True)
        op.create_index("ix_refresh_tokens_user_active", "refresh_tokens", ["user_id", "revoked"])

    if not _has_table(conn, "background_jobs", schema="public"):
        op.create_table(
            "background_jobs",
            sa.Column("job_id", sa.String(64), primary_key=True),
            sa.Column("job_type", sa.String(64), nullable=False),
            sa.Column("status", sa.String(24), nullable=False),
            sa.Column("requested_by", sa.String(255), nullable=True),
            sa.Column("params", sa.JSON(), nullable=False),
            sa.Column("result", sa.JSON(), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("started_at", sa.DateTime(), nullable=True),
            sa.Column("finished_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_background_jobs_type_status", "background_jobs", ["job_type", "status"])

    # Extend mlops.experiment_runs with dataset_version and features_used provenance columns
    if _has_table(conn, "experiment_runs", schema="mlops"):
        if not _has_column(conn, "experiment_runs", "dataset_version", schema="mlops"):
            op.add_column(
                "experiment_runs",
                sa.Column("dataset_version", sa.Text(), nullable=True),
                schema="mlops",
            )
        if not _has_column(conn, "experiment_runs", "features_used", schema="mlops"):
            op.add_column(
                "experiment_runs",
                sa.Column("features_used", sa.JSON(), nullable=True),
                schema="mlops",
            )

    # Persistent RAG index metadata for stale-index & embedding dimension verification
    if not _has_table(conn, "kb_index_meta", schema="commodity_intel"):
        op.create_table(
            "kb_index_meta",
            sa.Column("meta_id", sa.String(32), primary_key=True),
            sa.Column("index_version", sa.String(64), nullable=False),
            sa.Column("vector_dim", sa.Integer(), nullable=False),
            sa.Column("doc_count", sa.Integer(), nullable=False),
            sa.Column("source_signature", sa.String(128), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            schema="commodity_intel",
        )


def downgrade() -> None:
    conn = op.get_bind()
    if _has_table(conn, "kb_index_meta", schema="commodity_intel"):
        op.drop_table("kb_index_meta", schema="commodity_intel")
    if _has_column(conn, "experiment_runs", "features_used", schema="mlops"):
        op.drop_column("experiment_runs", "features_used", schema="mlops")
    if _has_column(conn, "experiment_runs", "dataset_version", schema="mlops"):
        op.drop_column("experiment_runs", "dataset_version", schema="mlops")
    if _has_table(conn, "background_jobs", schema="public"):
        op.drop_table("background_jobs", schema="public")
    if _has_table(conn, "refresh_tokens", schema="public"):
        op.drop_table("refresh_tokens", schema="public")
    if _has_table(conn, "users", schema="public"):
        op.drop_table("users", schema="public")
