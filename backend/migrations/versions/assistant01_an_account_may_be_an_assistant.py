"""an account may be an assistant

``users.is_assistant`` marks an account an AI agent or an automation acts
through. The check constraint is the last line of the ceiling: such a row is
never an administrator or a manager, never a superuser, and carries no
password hash. No existing row changes.

Revision ID: assistant01
Revises: userlang01
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'assistant01'
down_revision: str | None = 'userlang01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'users',
        sa.Column('is_assistant', sa.Boolean(), server_default='false', nullable=False),
    )
    op.create_check_constraint(
        'ck_users_assistant_ceiling',
        'users',
        "NOT is_assistant OR (role IN ('viewer', 'user') "
        "AND NOT is_superuser AND hashed_password = '!')",
    )


def downgrade() -> None:
    # Without the column an assistant would read as an ordinary member whose
    # keys still work, so it is switched off and its keys die with it.
    op.execute('UPDATE users SET is_active = false WHERE is_assistant')
    op.drop_constraint('ck_users_assistant_ceiling', 'users', type_='check')
    op.drop_column('users', 'is_assistant')
