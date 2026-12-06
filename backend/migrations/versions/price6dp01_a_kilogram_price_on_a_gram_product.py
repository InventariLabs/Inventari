"""a per-unit price keeps six decimal places

``items.purchase_price`` and the cost layers' ``unit_cost`` are the rate of
one stock unit. For goods kept in grams or millilitres that is a thousandth of
the price people know, and four places hold a price per kilogram only to the
nearest ten groszy or cents: 7.99 a kilogram was kept as 0.0080 a gram and
read back as 8.00. Six places hold it to a thousandth of a grosz or cent.

* Upgrade — widens ``items.purchase_price``,
  ``stock_valuation_layers.unit_cost`` and ``unit_cost_before`` from
  ``numeric(12, 4)`` to ``numeric(14, 6)``; the eight digits before the point
  stay, so every stored value fits, unchanged. Changing the scale rewrites
  each table under its lock, once.
* Downgrade — narrows back; a value with more than four decimal places is
  rounded to four.

Revision ID: price6dp01
Revises: price4dp01
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'price6dp01'
down_revision: str | None = 'price4dp01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = (
    ('items', 'purchase_price', True),
    ('stock_valuation_layers', 'unit_cost', False),
    ('stock_valuation_layers', 'unit_cost_before', True),
)


def upgrade() -> None:
    for table, column, nullable in _COLUMNS:
        op.alter_column(
            table,
            column,
            type_=sa.Numeric(14, 6),
            existing_type=sa.Numeric(12, 4),
            existing_nullable=nullable,
        )


def downgrade() -> None:
    for table, column, nullable in _COLUMNS:
        op.alter_column(
            table,
            column,
            type_=sa.Numeric(12, 4),
            existing_type=sa.Numeric(14, 6),
            existing_nullable=nullable,
        )
