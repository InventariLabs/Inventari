"""order_link: customers' links and the orders sent through them

Revision ID: 001_initial
Revises:
Create Date: 2026-12-15

"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = '001_initial'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _id(name: str = 'id', **kwargs: Any) -> sa.Column:
    return sa.Column(name, sa.Uuid(), **kwargs)


def _at(name: str, **kwargs: Any) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), **kwargs)


def _owner(name: str, table: str, *, ondelete: str = 'CASCADE') -> sa.Column:
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey(f'{table}.id', ondelete=ondelete),
        nullable=ondelete != 'CASCADE',
    )


def upgrade() -> None:
    present = sa.inspect(op.get_bind()).get_table_names()
    if 'order_links' not in present:
        op.create_table(
            'order_links',
            _id(primary_key=True),
            _owner('organization_id', 'organizations'),
            _owner('partner_id', 'partners'),
            sa.Column('token_sha256', sa.String(64), nullable=False, unique=True),
            sa.Column('token_sealed', sa.Text(), nullable=False),
            sa.Column('status', sa.String(10), nullable=False),
            _owner('replaces_id', 'order_links', ondelete='SET NULL'),
            _at('created_at', nullable=False, server_default=sa.func.now()),
            _owner('created_by', 'users', ondelete='SET NULL'),
            _at('ended_at'),
            _owner('ended_by', 'users', ondelete='SET NULL'),
            _at('last_opened_at'),
            _at('last_used_at'),
            sa.Column('sent_to', sa.String(320)),
            _at('resent_at'),
            sa.CheckConstraint(
                "status IN ('ACTIVE', 'REPLACED', 'OFF')",
                name='ck_order_links_status',
            ),
        )
        op.create_index(
            'ix_order_links_organization_id', 'order_links', ['organization_id']
        )
        op.create_index('ix_order_links_partner_id', 'order_links', ['partner_id'])
        op.create_index(
            'uq_order_links_one_active',
            'order_links',
            ['organization_id', 'partner_id'],
            unique=True,
            postgresql_where=sa.text("status = 'ACTIVE'"),
        )
    if 'order_link_orders' not in present:
        op.create_table(
            'order_link_orders',
            _id(primary_key=True),
            _owner('organization_id', 'organizations'),
            _owner('partner_id', 'partners'),
            _owner('link_id', 'order_links'),
            _id('order_id', nullable=False),
            sa.Column('number', sa.String(50), nullable=False),
            sa.Column('submit_key', sa.String(64), nullable=False),
            _at('created_at', nullable=False, server_default=sa.func.now()),
        )
        op.create_index(
            'ix_order_link_orders_organization_id',
            'order_link_orders',
            ['organization_id'],
        )
        op.create_index(
            'ix_order_link_orders_link_id', 'order_link_orders', ['link_id']
        )
        op.create_index(
            'uq_order_link_orders_key',
            'order_link_orders',
            ['organization_id', 'partner_id', 'submit_key'],
            unique=True,
        )


def downgrade() -> None:
    op.drop_table('order_link_orders')
    op.drop_table('order_links')
