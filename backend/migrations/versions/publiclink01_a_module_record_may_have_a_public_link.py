"""a module's record may have a public link

``public_links`` holds the links that open one record of a module without an
account: the token's hash, and the token sealed so the address can be shown
again.

Revision ID: publiclink01
Revises: signinprov01
Create Date: 2026-12-27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'publiclink01'
down_revision: str | None = 'signinprov01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RECORD = ['organization_id', 'module', 'record_id']


def upgrade() -> None:
    op.create_table(
        'public_links',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('organization_id', sa.Uuid(), nullable=False),
        sa.Column('module', sa.String(100), nullable=False),
        sa.Column('record_id', sa.Uuid(), nullable=False),
        sa.Column('token_sha256', sa.String(64), nullable=False),
        sa.Column('token_sealed', sa.Text(), nullable=False),
        sa.Column('status', sa.String(10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_by', sa.Uuid(), nullable=True),
        sa.Column('ended_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('ended_by', sa.Uuid(), nullable=True),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'REPLACED', 'OFF')", name='ck_public_links_status'
        ),
        sa.ForeignKeyConstraint(
            ['organization_id'], ['organizations.id'], ondelete='CASCADE'
        ),
        sa.ForeignKeyConstraint(['created_by'], ['users.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['ended_by'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('token_sha256'),
    )
    op.create_index('ix_public_links_record', 'public_links', _RECORD)
    op.create_index(
        'uq_public_links_one_active',
        'public_links',
        _RECORD,
        unique=True,
        postgresql_where=sa.text("status = 'ACTIVE'"),
    )


def downgrade() -> None:
    op.drop_table('public_links')
