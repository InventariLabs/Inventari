"""sales: an order line keeps its unit price to the places a price is kept with

Lines already written keep the figure they have.

Revision ID: 007_unit_price_places
Revises: 006_order_fulfillment
Create Date: 2026-12-30

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '007_unit_price_places'
down_revision: str | None = '006_order_fulfillment'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _resize(precision: int, scale: int) -> None:
    columns = sa.inspect(op.get_bind()).get_columns('sales_order_lines')
    current = next(c['type'] for c in columns if c['name'] == 'unit_price')
    assert isinstance(current, sa.Numeric)
    if (current.precision, current.scale) != (precision, scale):
        op.alter_column(
            'sales_order_lines',
            'unit_price',
            type_=sa.Numeric(precision, scale),
            existing_type=current,
            existing_nullable=True,
        )


def upgrade() -> None:
    _resize(14, 6)


def downgrade() -> None:
    _resize(12, 2)
