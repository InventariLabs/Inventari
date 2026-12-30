"""a public page may take requests

``public_requests`` holds what people without an account asked of one record of a
module: a name, a quantity, the hash of the secret that withdraws it, and the day
after which the row is deleted.

Revision ID: publicrequest01
Revises: isbncode01
Create Date: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'publicrequest01'
down_revision: str | None = 'isbncode01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'public_requests',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('organization_id', sa.Uuid(), nullable=False),
        sa.Column('module', sa.String(100), nullable=False),
        sa.Column('record_id', sa.Uuid(), nullable=False),
        sa.Column('item_id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(100), nullable=False),
        sa.Column('asked', sa.Numeric(12, 3), nullable=False),
        sa.Column('quantity', sa.Numeric(12, 3), nullable=False),
        sa.Column('secret_sha256', sa.String(64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('delete_after', sa.Date(), nullable=False),
        sa.ForeignKeyConstraint(
            ['organization_id'], ['organizations.id'], ondelete='CASCADE'
        ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('secret_sha256'),
    )
    op.create_index(
        'ix_public_requests_record',
        'public_requests',
        ['organization_id', 'module', 'record_id'],
    )
    op.create_index(
        'ix_public_requests_delete_after', 'public_requests', ['delete_after']
    )


def downgrade() -> None:
    op.drop_table('public_requests')
