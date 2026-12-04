"""maker module — add line groups, the expected processing loss and good batches.

``maker_bom_lines.group_name`` names the class a line stands for, which a run
from ingredients may fill with another product. ``maker_recipes.
expected_loss_pct`` is the processing loss a recipe expects. A closed run keeps
what went in and came out by weight (``weight_in_g``, ``weight_out_g``), the
loss its recipe expected (``expected_loss_pct``) and whether it was marked as a
good batch (``good_batch``).

Revision ID: 028_line_groups_loss_and_good_batch
Revises: 027_drop_the_shelf_life_table
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '028_line_groups_loss_and_good_batch'
down_revision: str | None = '027_drop_the_shelf_life_table'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'maker_bom_lines', sa.Column('group_name', sa.String(60), nullable=True)
    )
    op.add_column(
        'maker_recipes',
        sa.Column('expected_loss_pct', sa.Numeric(5, 2), nullable=True),
    )
    op.create_check_constraint(
        'ck_maker_recipe_expected_loss',
        'maker_recipes',
        'expected_loss_pct >= 0 AND expected_loss_pct < 100',
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('weight_in_g', sa.Numeric(14, 2), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('weight_out_g', sa.Numeric(14, 2), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column('expected_loss_pct', sa.Numeric(5, 2), nullable=True),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column(
            'good_batch', sa.Boolean(), nullable=False, server_default='false'
        ),
    )


def downgrade() -> None:
    op.drop_column('maker_production_orders', 'good_batch')
    op.drop_column('maker_production_orders', 'expected_loss_pct')
    op.drop_column('maker_production_orders', 'weight_out_g')
    op.drop_column('maker_production_orders', 'weight_in_g')
    op.drop_constraint(
        'ck_maker_recipe_expected_loss', 'maker_recipes', type_='check'
    )
    op.drop_column('maker_recipes', 'expected_loss_pct')
    op.drop_column('maker_bom_lines', 'group_name')
