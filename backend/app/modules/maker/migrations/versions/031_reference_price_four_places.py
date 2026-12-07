"""maker module — a reference sale price keeps four places.

``maker_recipes.reference_price`` and the run's copy,
``maker_production_orders.reference_price_snapshot``, move from NUMERIC(12,2)
to NUMERIC(12,4). A product kept in grams is sold by the gram, so its sale
price is a rate like the cost it is measured against; two places refused
0.001 a gram and rounded a stored one to 0.00. Four is the precision of the
unit cost the result subtracts it from.

* Upgrade — widens both columns; every stored value fits, unchanged.
* Downgrade — narrows both; a value with more than two decimal places is
  rounded to two, which is the precision the old schema accepted.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '031_reference_price_four_places'
down_revision: str | None = '030_result_per_unit_four_places'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'maker_recipes',
        'reference_price',
        existing_type=sa.Numeric(12, 2),
        type_=sa.Numeric(12, 4),
    )
    op.alter_column(
        'maker_production_orders',
        'reference_price_snapshot',
        existing_type=sa.Numeric(12, 2),
        type_=sa.Numeric(12, 4),
    )


def downgrade() -> None:
    op.alter_column(
        'maker_production_orders',
        'reference_price_snapshot',
        existing_type=sa.Numeric(12, 4),
        type_=sa.Numeric(12, 2),
    )
    op.alter_column(
        'maker_recipes',
        'reference_price',
        existing_type=sa.Numeric(12, 4),
        type_=sa.Numeric(12, 2),
    )
