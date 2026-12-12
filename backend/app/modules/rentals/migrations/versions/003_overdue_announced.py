"""rentals: the marker that a late booking was announced

Revision ID: 003_overdue_announced
Revises: 002_kits_and_reminders
Create Date: 2026-12-12

``rentals.overdue`` goes out once per booking, when the scheduled pass first
finds it handed out and past its end. The marker is what keeps every later
pass from announcing it again.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '003_overdue_announced'
down_revision: str | None = '002_kits_and_reminders'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'rental_bookings',
        sa.Column('overdue_announced_at', sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('rental_bookings', 'overdue_announced_at')
