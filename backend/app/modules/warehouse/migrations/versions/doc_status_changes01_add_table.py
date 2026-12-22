"""record every document status change with its own moment and actor.

A document row kept only the latest stamp of each kind, and a rejection
cleared the confirmation while a cancellation left it behind; rebuilt from
those columns the timeline lost steps and misdated the submission as the
decision. A per-document history keeps each transition in order, including
the refusal and the cancellation.

Revision ID: doc_status_changes01
Revises: doc_damaged_layers01
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_status_changes01'
down_revision: str | None = 'doc_damaged_layers01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'document_status_changes',
        sa.Column('id', sa.UUID(), primary_key=True),
        sa.Column(
            'organization_id',
            sa.UUID(),
            sa.ForeignKey('organizations.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column(
            'document_id',
            sa.UUID(),
            sa.ForeignKey('documents.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('status', sa.String(20), nullable=False),
        sa.Column('old_status', sa.String(20), nullable=True),
        sa.Column('position', sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column(
            'changed_by',
            sa.UUID(),
            sa.ForeignKey('users.id', ondelete='SET NULL'),
            nullable=True,
        ),
        sa.Column('changed_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        'ix_document_status_changes_document',
        'document_status_changes',
        ['document_id', 'position'],
    )
    op.create_index(
        'ix_document_status_changes_organization_id',
        'document_status_changes',
        ['organization_id'],
    )


def downgrade() -> None:
    op.drop_index(
        'ix_document_status_changes_organization_id',
        table_name='document_status_changes',
    )
    op.drop_index(
        'ix_document_status_changes_document',
        table_name='document_status_changes',
    )
    op.drop_table('document_status_changes')
