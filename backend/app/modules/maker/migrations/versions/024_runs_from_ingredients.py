"""maker module — a production run can start from the ingredients put in.

A run started that way states what went into it instead of what should come
out, and its output is an estimate. The order keeps how it was estimated, how
many batches' worth went in, what one batch gave at that time and the
quantity of every ingredient (``estimate_method``, ``batches_put_in``,
``estimate_yield_qty``, ``ingredient_inputs``); all four are NULL on a run
planned by its output. A recipe keeps the estimate method last used on it
(``maker_recipes.estimate_method``).

Revision ID: 024_runs_from_ingredients
Revises: 023_output_cost_layer
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '024_runs_from_ingredients'
down_revision: str | None = '023_output_cost_layer'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'maker_recipes', sa.Column('estimate_method', sa.String(16), nullable=True)
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('estimate_method', sa.String(16), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('batches_put_in', sa.Numeric(18, 6), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('estimate_yield_qty', sa.Numeric(12, 4), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('ingredient_inputs', postgresql.JSONB(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('maker_production_orders', 'ingredient_inputs')
    op.drop_column('maker_production_orders', 'estimate_yield_qty')
    op.drop_column('maker_production_orders', 'batches_put_in')
    op.drop_column('maker_production_orders', 'estimate_method')
    op.drop_column('maker_recipes', 'estimate_method')
