"""Add crm_connections and crm_leads tables

Revision ID: 011_add_crm_tables
Revises: 010_platform_aspect_ratios
Create Date: 2026-12-03 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "011_add_crm_tables"
down_revision = "010_platform_aspect_ratios"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "crm_connections",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("provider", sa.String(length=50), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("access_token_encrypted", sa.Text(), nullable=True),
        sa.Column("refresh_token_encrypted", sa.Text(), nullable=True),
        sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("spreadsheet_id", sa.String(length=255), nullable=True),
        sa.Column("spreadsheet_name", sa.String(length=255), nullable=True),
        sa.Column("sheet_name", sa.String(length=255), nullable=True),
        sa.Column("webhook_token", sa.String(length=64), nullable=False),
        sa.Column("webhook_secret_encrypted", sa.Text(), nullable=False),
        sa.Column("available_columns", sa.JSON(), nullable=False),
        sa.Column("selected_columns", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("webhook_token"),
    )
    op.create_index("ix_crm_connections_company_id", "crm_connections", ["company_id"])
    op.create_index("ix_crm_connections_webhook_token", "crm_connections", ["webhook_token"], unique=True)

    op.create_table(
        "crm_leads",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("connection_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("external_row_id", sa.String(length=255), nullable=True),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("display_name", sa.String(length=255), nullable=True),
        sa.Column("email", sa.String(length=255), nullable=True),
        sa.Column("phone", sa.String(length=64), nullable=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["connection_id"], ["crm_connections.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("connection_id", "external_row_id", name="uq_crm_leads_connection_external_row"),
    )
    op.create_index("ix_crm_leads_company_id", "crm_leads", ["company_id"])
    op.create_index("ix_crm_leads_connection_id", "crm_leads", ["connection_id"])
    op.create_index("ix_crm_leads_status", "crm_leads", ["status"])
    op.create_index("ix_crm_leads_email", "crm_leads", ["email"])
    op.create_index("ix_crm_leads_company_created", "crm_leads", ["company_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_crm_leads_company_created", table_name="crm_leads")
    op.drop_index("ix_crm_leads_email", table_name="crm_leads")
    op.drop_index("ix_crm_leads_status", table_name="crm_leads")
    op.drop_index("ix_crm_leads_connection_id", table_name="crm_leads")
    op.drop_index("ix_crm_leads_company_id", table_name="crm_leads")
    op.drop_table("crm_leads")

    op.drop_index("ix_crm_connections_webhook_token", table_name="crm_connections")
    op.drop_index("ix_crm_connections_company_id", table_name="crm_connections")
    op.drop_table("crm_connections")
