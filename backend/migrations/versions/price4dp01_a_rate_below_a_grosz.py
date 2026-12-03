"""a product's purchase price keeps four decimal places

``items.purchase_price`` is the rate of one stock unit, and for goods
counted in grams or millilitres that is a fraction of a grosz or cent: a
20 g bag for 2.50 is 0.125 a gram, curing salt at 4 a kilogram is 0.004 a
gram. Two decimal places hold the first as 0.13 and the second as 0.00, so
the column takes four, the precision the valuation layers keep.

* Upgrade — widens ``numeric(10, 2)`` to ``numeric(12, 4)``; every stored
  value fits, unchanged. Changing the scale rewrites the table under its
  lock, once.
* Downgrade — narrows back; a value with more than two decimal places is
  rounded to two.

Revision ID: price4dp01
Revises: shelflife01
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'price4dp01'
down_revision: str | None = 'shelflife01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'items',
        'purchase_price',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(10, 2),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        'items',
        'purchase_price',
        type_=sa.Numeric(10, 2),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )
