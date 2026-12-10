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
    # Add unique index on (source, source_event_id) for upsert support
    op.create_index('ix_calendar_events_source_event_id_unique', 'calendar_events', ['source', 'source_event_id'], unique=True)


def downgrade() -> None:
    op.drop_index('ix_calendar_events_source_event_id_unique', table_name='calendar_events')
