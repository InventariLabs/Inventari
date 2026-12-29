"""a member keeps their own focus module

``users.focus_module`` holds the one module a member chose to see. NULL, the
value every existing account gets, is the whole application.

Revision ID: userfocus01
Revises: publiclink01
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'userfocus01'
down_revision: str | None = 'publiclink01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('users', sa.Column('focus_module', sa.String(50), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'focus_module')
