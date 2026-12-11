"""normalize legacy calendar event_type values (tithi -> festival)

Revision ID: 015_fix_tithi_event_type
Revises: 014_add_generate_image_to_jobs
Create Date: 2026-12-11 00:00:00.000000

The panchang sync stored event_type='tithi' for Hindu calendar entries.
That value is outside the CalendarEventType API enum
(festival/birthday/meeting/reminder), so GET /calendar/events failed
response validation with a 500 whenever such rows were included.
The producer now emits 'festival'; this converts existing rows. Any other
non-enum value is also normalized to 'festival' for the same rows'
panchang origin check first, then 'reminder' as a safe fallback.
"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = '015_fix_tithi_event_type'
down_revision: Union[str, None] = '014_add_generate_image_to_jobs'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

VALID = "('festival', 'birthday', 'meeting', 'reminder')"


def upgrade() -> None:
    # Panchang-origin rows (incl. the known 'tithi' value) are festivals.
    op.execute(
        "UPDATE calendar_events SET event_type = 'festival' "
        f"WHERE event_type NOT IN {VALID} "
        "AND source_event_id LIKE 'panchang:%'"
    )
    # Anything else unknown: safe fallback so the API enum always validates.
    op.execute(
        "UPDATE calendar_events SET event_type = 'reminder' "
        f"WHERE event_type NOT IN {VALID}"
    )


def downgrade() -> None:
    # Only panchang tithi entries can be identified unambiguously.
    op.execute(
        "UPDATE calendar_events SET event_type = 'tithi' "
        "WHERE event_type = 'festival' "
        "AND source_event_id LIKE 'panchang:%:tithi:%'"
    )
