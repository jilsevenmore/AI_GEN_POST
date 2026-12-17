"""merge meta fields head

Revision ID: 3eb7bed835d9
Revises: 015_fix_tithi_event_type, add_meta_fields_20261214
Create Date: 2026-12-14 16:23:06.933206

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '3eb7bed835d9'
down_revision: Union[str, None] = ('015_fix_tithi_event_type', 'add_meta_fields_20261214')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
