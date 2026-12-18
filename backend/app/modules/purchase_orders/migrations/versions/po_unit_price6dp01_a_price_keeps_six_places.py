"""purchase order line price keeps six decimal places

``purchase_order_lines.unit_price`` is the rate of one line unit, and a
receipt copies it onto the document line and then into the cost layer. For
goods kept in grams or millilitres that rate is a thousandth of the price
people know: 2.50 for 20 g is 0.125 a gram, and a price of 0.004 a gram has
to be storable. The column takes the six places a record's price and a cost
layer keep, so an order can state the price a receipt will need.

* Upgrade — widens ``numeric(12, 2)`` to ``numeric(14, 6)``; every stored
  value fits, unchanged.
* Downgrade — narrows back; a value with more than two decimal places is
  rounded to two.

Revision ID: po_unit_price6dp01
Revises: po_tzaware01
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'po_unit_price6dp01'
down_revision: str | None = 'po_tzaware01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'purchase_order_lines',
        'unit_price',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 2),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        'purchase_order_lines',
        'unit_price',
        type_=sa.Numeric(12, 2),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=True,
    )
