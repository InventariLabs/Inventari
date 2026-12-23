"""record when an API key was revoked.

Revision ID: 010_keys_carry_revocation_time
Revises: 009_key_prefix_column_narrows
Create Date: 2026-12-22

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '010_keys_carry_revocation_time'
down_revision: str | None = '009_key_prefix_column_narrows'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # `IF NOT EXISTS`: a table built from current metadata already has it when
    # the chain is replayed over such a table. A key revoked earlier keeps an
    # empty time: the table never held one.
    op.execute(
        sa.text('ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS revoked_at timestamptz')
    )


def downgrade() -> None:
    op.drop_column('api_keys', 'revoked_at')
