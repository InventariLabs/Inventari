"""sales: how an order is handed over, in delivery or in person

Revision ID: 006_order_fulfillment
Revises: 005_customer_orders
Create Date: 2026-12-20

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '006_order_fulfillment'
down_revision: str | None = '005_customer_orders'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    present = {c['name'] for c in sa.inspect(op.get_bind()).get_columns('sales_orders')}
    if 'fulfillment' not in present:
        op.add_column(
            'sales_orders',
            sa.Column(
                'fulfillment',
                sa.String(10),
                nullable=False,
                server_default='delivery',
            ),
        )


def downgrade() -> None:
    op.drop_column('sales_orders', 'fulfillment')
