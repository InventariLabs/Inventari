"""add version to documents, so an edit made on an old copy is refused.

Revision ID: doc_version01
Revises: doc_created_by_module01
Create Date: 2026-11-29

``version`` goes up by one with every update of the row; the ORM puts the
number it read into the UPDATE's WHERE clause, so a save over a document
somebody changed since it was read updates nothing and is refused instead of
replacing their change. The constant default is stored in the catalogue, so
every document already there starts at 1 without the table being rewritten.

Downgrade drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_version01'
down_revision: str | None = 'doc_created_by_module01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'documents',
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
    )


def downgrade() -> None:
    op.drop_column('documents', 'version')
