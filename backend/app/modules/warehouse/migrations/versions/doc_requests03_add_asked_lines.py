"""keep what a request asked for

The lines of a request are the warehouse's to change before it issues them, so
the products and quantities asked for are kept beside them.

* Upgrade — adds ``asked_lines`` to ``documents``; existing rows have none.
* Downgrade — drops the column.

Revision ID: doc_requests03
Revises: doc_requests02
Create Date: 2027-01-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'doc_requests03'
down_revision: str | None = 'doc_requests02'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'documents', sa.Column('asked_lines', postgresql.JSONB(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column('documents', 'asked_lines')
