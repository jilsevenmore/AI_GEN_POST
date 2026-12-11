"""add generate_image to jobs

Revision ID: 014_add_generate_image_to_jobs
Revises: b15057ae0646
Create Date: 2026-12-11 00:00:00.000000

The Job model gained a `generate_image` boolean (image-generation toggle)
without a corresponding migration, so any query selecting jobs failed with
UndefinedColumnError. This adds the missing column; existing rows get the
model/schema default of false.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '014_add_generate_image_to_jobs'
down_revision: Union[str, None] = 'b15057ae0646'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'jobs',
        sa.Column('generate_image', sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column('jobs', 'generate_image')
