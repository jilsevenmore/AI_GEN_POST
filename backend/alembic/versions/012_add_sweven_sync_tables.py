"""Add sweven_connections and sweven_webhook_deliveries tables

Revision ID: 012_add_sweven_sync_tables
Revises: 011_add_crm_tables
Create Date: 2026-12-03 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "012_add_sweven_sync_tables"
down_revision = "011_add_crm_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sweven_connections",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("sweven_base_url", sa.String(length=500), nullable=False),
        sa.Column("sweven_client_id", sa.String(length=64), nullable=False),
        sa.Column("sweven_tenant_slug", sa.String(length=255), nullable=False),
        sa.Column("sweven_tenant_name", sa.String(length=255), nullable=True),
        sa.Column("sweven_integration_id", sa.String(length=64), nullable=False),
        sa.Column("webhook_url", sa.String(length=500), nullable=False),
        sa.Column("webhook_secret_encrypted", sa.Text(), nullable=False),
        sa.Column("connected_by_email", sa.String(length=255), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("company_id"),
    )
    op.create_index("ix_sweven_connections_company_id", "sweven_connections", ["company_id"], unique=True)

    op.create_table(
        "sweven_webhook_deliveries",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("connection_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("lead_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("event_type", sa.String(length=50), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("http_status", sa.Integer(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["connection_id"], ["sweven_connections.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["lead_id"], ["crm_leads.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sweven_webhook_deliveries_company_id", "sweven_webhook_deliveries", ["company_id"])
    op.create_index("ix_sweven_webhook_deliveries_connection_id", "sweven_webhook_deliveries", ["connection_id"])
    op.create_index("ix_sweven_webhook_deliveries_lead_id", "sweven_webhook_deliveries", ["lead_id"])
    op.create_index("ix_sweven_webhook_deliveries_status", "sweven_webhook_deliveries", ["status"])
    op.create_index("ix_sweven_deliveries_company_created", "sweven_webhook_deliveries", ["company_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_sweven_deliveries_company_created", table_name="sweven_webhook_deliveries")
    op.drop_index("ix_sweven_webhook_deliveries_status", table_name="sweven_webhook_deliveries")
    op.drop_index("ix_sweven_webhook_deliveries_lead_id", table_name="sweven_webhook_deliveries")
    op.drop_index("ix_sweven_webhook_deliveries_connection_id", table_name="sweven_webhook_deliveries")
    op.drop_index("ix_sweven_webhook_deliveries_company_id", table_name="sweven_webhook_deliveries")
    op.drop_table("sweven_webhook_deliveries")
    op.drop_index("ix_sweven_connections_company_id", table_name="sweven_connections")
    op.drop_table("sweven_connections")
