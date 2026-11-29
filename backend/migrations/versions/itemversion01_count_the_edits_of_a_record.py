"""count the edits of a record, so an edit made on an old copy is refused

``version`` goes up by one with every update of the row; the ORM puts the
number it read into the UPDATE's WHERE clause, so a write over a row somebody
changed since it was read updates nothing and is refused instead of quietly
replacing their change. A screen sends the number it showed as ``If-Match``.

The column has a constant default, which PostgreSQL stores in the catalogue
rather than writing into every existing row: every record already there
starts at 1 without the table being rewritten.

Revision ID: itemversion01
Revises: itemexportjob01
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'itemversion01'
down_revision: str | None = 'itemexportjob01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'items',
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
    )


def downgrade() -> None:
    op.drop_column('items', 'version')
