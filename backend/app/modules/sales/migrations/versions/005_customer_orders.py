"""sales: what a customer asked for, its send key and the order's history

Revision ID: 005_customer_orders
Revises: 004_returns_standing_orders
Create Date: 2026-12-15

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from app.core.module_sdk import create_index_if_absent
from sqlalchemy.dialects import postgresql

revision: str = '005_customer_orders'
down_revision: str | None = '004_returns_standing_orders'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _added() -> tuple[sa.Column, ...]:
    return (
        sa.Column('asked', postgresql.JSONB()),
        sa.Column('submit_key', sa.String(64)),
        sa.Column('history', postgresql.JSONB()),
    )


def upgrade() -> None:
    present = {c['name'] for c in sa.inspect(op.get_bind()).get_columns('sales_orders')}
    for column in _added():
        if column.name not in present:
            op.add_column('sales_orders', column)
    create_index_if_absent(
        'uq_sales_orders_submit_key',
        'sales_orders',
        ['organization_id', 'partner_id', 'submit_key'],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index('uq_sales_orders_submit_key', table_name='sales_orders')
    for column in reversed(_added()):
        op.drop_column('sales_orders', column.name)
