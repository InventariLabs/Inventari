"""add the module that created a document.

Revision ID: doc_created_by_module01
Revises: doc_cost_variance01
Create Date: 2026-11-29

A module that creates a document through ``warehouse_api`` may later change
its lines or cancel it, and only that module may. The document records which
module created it at the moment it is created; a document a person created
names none. Existing documents name none: nothing recorded who created them,
and the column is not guessed.

Downgrade drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_created_by_module01'
down_revision: str | None = 'doc_cost_variance01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'documents',
        sa.Column('created_by_module', sa.String(64), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('documents', 'created_by_module')
