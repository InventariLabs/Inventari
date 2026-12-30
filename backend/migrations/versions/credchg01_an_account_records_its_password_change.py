"""an account records when its password was replaced

``users.credentials_changed_at``: API keys issued before it are refused. NULL
means no change has been recorded, so no existing key changes its answer.

Revision ID: credchg01
Revises: movedate02
Create Date: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'credchg01'
down_revision: str | None = 'movedate02'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'users',
        sa.Column('credentials_changed_at', sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('users', 'credentials_changed_at')
