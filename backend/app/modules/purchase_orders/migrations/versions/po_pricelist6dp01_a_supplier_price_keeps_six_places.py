"""supplier price keeps six decimal places

``po_partner_pricelist.unit_price`` is the rate of one stock unit. For goods
kept in grams or millilitres four places hold a price per kilogram only to ten
groszy: 12.99 a kilogram is 0.01299 a gram. The column takes the six places an
order line, a record's price and a cost layer keep.

* Upgrade — widens ``numeric(12, 4)`` to ``numeric(14, 6)``; every stored
  value fits, unchanged.
* Downgrade — narrows back; a value with more than four decimal places is
  rounded to four, and one that would round to zero becomes 0.0001, because
  the table refuses a price that is not positive.

Revision ID: po_pricelist6dp01
Revises: po_received_unit01
Create Date: 2027-01-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'po_pricelist6dp01'
down_revision: str | None = 'po_received_unit01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'po_partner_pricelist',
        'unit_price',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        'po_partner_pricelist',
        'unit_price',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=False,
        postgresql_using='GREATEST(ROUND(unit_price, 4), 0.0001)',
    )
