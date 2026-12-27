"""a provider people sign in with

``sign_in_providers`` holds the installation's OpenID Connect provider, its
client secret encrypted.

Revision ID: signinprov01
Revises: prodbarcodes01
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'signinprov01'
down_revision: str | None = 'prodbarcodes01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'sign_in_providers',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(80), nullable=False),
        sa.Column('issuer', sa.String(255), nullable=False),
        sa.Column('client_id', sa.String(255), nullable=False),
        sa.Column('client_secret_enc', sa.String(), nullable=False),
        sa.Column('is_enabled', sa.Boolean(), nullable=False),
        sa.Column('proved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('passwords_disabled', sa.Boolean(), nullable=False),
        sa.Column('creates_members', sa.Boolean(), nullable=False),
        sa.Column('member_role', sa.String(50), nullable=False),
        sa.Column('member_domains', postgresql.JSONB(), nullable=False),
        sa.Column('organization_id', sa.Uuid(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ['organization_id'], ['organizations.id'], ondelete='SET NULL'
        ),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('sign_in_providers')
