"""add unique index source_source_event_id

Revision ID: b15057ae0646
Revises: a37b146bd5da
Create Date: 2026-12-10 15:27:44.361752

"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'b15057ae0646'
down_revision: Union[str, None] = 'a37b146bd5da'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add unique index on (source, source_event_id) for upsert support.
    # IF NOT EXISTS: a37b146bd5da already creates this same index, so a plain
    # CREATE INDEX fails with DuplicateTableError on any database that runs
    # the full chain (or was already stamped at a37b146bd5da).
    op.execute(
        'CREATE UNIQUE INDEX IF NOT EXISTS ix_calendar_events_source_event_id_unique '
        'ON calendar_events (source, source_event_id)'
    )


def downgrade() -> None:
    op.execute('DROP INDEX IF EXISTS ix_calendar_events_source_event_id_unique')
