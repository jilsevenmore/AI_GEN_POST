"""add meta fields to jobs and contents

Revision ID: add_meta_fields_20261214
Revises: 20261210_1527_b15057ae0646_add_unique_index_source_source_event_id
Create Date: 2026-12-14 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'add_meta_fields_20261214'
down_revision: Union[str, None] = 'b15057ae0646'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add meta_title and meta_description to jobs table (IF NOT EXISTS for idempotency)
    op.execute('ALTER TABLE jobs ADD COLUMN IF NOT EXISTS meta_title VARCHAR(60)')
    op.execute('ALTER TABLE jobs ADD COLUMN IF NOT EXISTS meta_description VARCHAR(160)')

    # Add meta_title and meta_description to contents table (IF NOT EXISTS for idempotency)
    op.execute('ALTER TABLE contents ADD COLUMN IF NOT EXISTS meta_title VARCHAR(60)')
    op.execute('ALTER TABLE contents ADD COLUMN IF NOT EXISTS meta_description VARCHAR(160)')


def downgrade() -> None:
    op.drop_column('jobs', 'meta_description')
    op.drop_column('jobs', 'meta_title')
    op.drop_column('contents', 'meta_description')
    op.drop_column('contents', 'meta_title')
