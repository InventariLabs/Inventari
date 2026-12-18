"""maker module — a typed ingredient price keeps six decimal places.

``maker_ingredient_prices.unit_price`` is per the product's stock unit, the
unit its cost layers are held in. For a product kept in grams that is a
thousandth of the price per kilogram, and four places held 6.99 a kilogram as
0.0070 a gram, which read back as 7.00. The column takes the six places the
record price and the cost layers keep.

* Upgrade — widens ``numeric(12, 4)`` to ``numeric(14, 6)``; every stored
  value fits, unchanged.
* Downgrade — narrows back; a value with more than four decimal places is
  rounded to four.

Revision ID: 029_typed_price_six_places
Revises: 028_line_groups_loss_good_batch
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '029_typed_price_six_places'
down_revision: str | None = '028_line_groups_loss_good_batch'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'maker_ingredient_prices',
        'unit_price',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        'maker_ingredient_prices',
        'unit_price',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=False,
    )
