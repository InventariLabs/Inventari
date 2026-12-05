"""maker module — a run's result per unit keeps four places.

``maker_production_orders.result_per_unit`` moves from NUMERIC(12,2) to
NUMERIC(12,4). A product counted in grams can earn a fraction of a grosz per
gram, and rounded to whole grosze that figure disagrees with the batch total
it multiplies out to. ``result_per_batch`` stays NUMERIC(12,2): it is an
amount of money, not a rate.

Revision ID: 029_result_per_unit_four_places
Revises: 028_line_groups_loss_good_batch
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '029_result_per_unit_four_places'
down_revision: str | None = '028_line_groups_loss_good_batch'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        'maker_production_orders',
        'result_per_unit',
        existing_type=sa.Numeric(12, 2),
        type_=sa.Numeric(12, 4),
    )


def downgrade() -> None:
    op.alter_column(
        'maker_production_orders',
        'result_per_unit',
        existing_type=sa.Numeric(12, 4),
        type_=sa.Numeric(12, 2),
    )
