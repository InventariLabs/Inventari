"""keep who asked for a document, by when, and why a step was refused

A member who may only ask for goods creates a draft internal issue for the
warehouse to take up. The document has to remember that person apart from who
confirmed it, and the day they need the goods by, apart from the day the
document is dated; they also have to read why a request was refused.

* Upgrade — adds ``requested_by`` and ``needed_by`` to ``documents`` and
  ``reason`` to ``document_status_changes``; existing rows have none of them.
* Downgrade — drops the three columns.

Revision ID: doc_requests01
Revises: doc_unscanned_quantity01
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_requests01'
down_revision: str | None = 'doc_unscanned_quantity01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('documents', sa.Column('requested_by', sa.UUID(), nullable=True))
    op.create_foreign_key(
        'documents_requested_by_fkey',
        'documents',
        'users',
        ['requested_by'],
        ['id'],
        ondelete='SET NULL',
    )
    op.add_column('documents', sa.Column('needed_by', sa.Date(), nullable=True))
    op.add_column(
        'document_status_changes', sa.Column('reason', sa.Text(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column('document_status_changes', 'reason')
    op.drop_column('documents', 'needed_by')
    op.drop_column('documents', 'requested_by')
