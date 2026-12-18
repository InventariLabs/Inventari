"""keep an ingredient's own price to four decimal places

``recipe_ingredients.price`` holds the price of one unit of the ingredient,
and for a spice bought by the gram that is a fraction of a grosz or cent:
a 20 g bag for 2.50 is 0.125 a gram, curing salt at 4 a kilogram is 0.004 a
gram. Two decimal places store the first as 0.13 and the second as 0.00, so
the column takes four, the precision the cost ledger keeps.

* Upgrade — widens ``numeric(10, 2)`` to ``numeric(12, 4)``; every stored
  value fits, unchanged.
* Downgrade — narrows back; a value with more than two decimal places is
  rounded to two.

Revision ID: 015_price_below_a_grosz
Revises: 014_backfill_imported_allergens
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '015_price_below_a_grosz'
down_revision: str | None = '014_backfill_imported_allergens'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'recipe_ingredients',
        'price',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(10, 2),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        'recipe_ingredients',
        'price',
        type_=sa.Numeric(10, 2),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )
