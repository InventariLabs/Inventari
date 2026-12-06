"""maker module — a run's own rates keep six decimal places.

A product kept in grams is priced per gram, and the cost layers a run draws
keep that fraction of a grosz. The run's line rate, its estimate rate, the
unit cost it closes at and a portion's booked rate held only four places, so
1000 g taken at 0.00699 a gram read back as 0.0070 and the way back posted
7.00 where the shelf had given up 6.99.

The four columns take the six places the cost layers keep. Every stored value
fits unchanged; a value with more than six places is rounded to six.

* Upgrade — widens ``numeric(12, 4)`` to ``numeric(14, 6)``.
* Downgrade — narrows back and rounds to four places.

Revision ID: 030_run_rates_six_places
Revises: 029_typed_price_six_places
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '030_run_rates_six_places'
down_revision: str | None = '029_typed_price_six_places'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

def upgrade() -> None:
    op.alter_column(
        'maker_production_orders',
        'unit_cost_snapshot',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_order_lines',
        'unit_cost_snapshot',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_order_lines',
        'estimated_unit_cost_snapshot',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_portions',
        'unit_cost',
        type_=sa.Numeric(14, 6),
        existing_type=sa.Numeric(12, 4),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        'maker_production_orders',
        'unit_cost_snapshot',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_order_lines',
        'unit_cost_snapshot',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_order_lines',
        'estimated_unit_cost_snapshot',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=True,
    )
    op.alter_column(
        'maker_production_portions',
        'unit_cost',
        type_=sa.Numeric(12, 4),
        existing_type=sa.Numeric(14, 6),
        existing_nullable=True,
    )
