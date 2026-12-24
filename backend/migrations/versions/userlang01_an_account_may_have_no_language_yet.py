"""an account may have no language yet

``users.preferred_language`` takes NULL: nobody has chosen a language for the
account, and the first sign-in stores the browser's. No existing row changes.

Revision ID: userlang01
Revises: movekey01
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'userlang01'
down_revision: str | None = 'movekey01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'users', 'preferred_language', existing_type=sa.String(10), nullable=True
    )


def downgrade() -> None:
    op.execute(
        "UPDATE users SET preferred_language = 'en' WHERE preferred_language IS NULL"
    )
    op.alter_column(
        'users', 'preferred_language', existing_type=sa.String(10), nullable=False
    )
