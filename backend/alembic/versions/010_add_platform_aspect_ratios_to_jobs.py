"""Add platform_aspect_ratios field to jobs table

Revision ID: 010_platform_aspect_ratios
Revises: 009_add_password_reset_fields
Create Date: 2026-11-26 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '010_platform_aspect_ratios'
down_revision = '009_add_password_reset_fields'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'jobs',
        sa.Column(
            'platform_aspect_ratios',
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'{}'::json"),
        ),
    )


def downgrade() -> None:
    op.drop_column('jobs', 'platform_aspect_ratios')
