"""a cook records the amounts really used, and puts leftovers away

Revision ID: 018_cooked_amounts_and_leftovers
Revises: 017_meal_plan_entry_created_at
Create Date: 2026-12-10

A picking line takes the amount the cook gives (``chosen_quantity``) in place
of the recipe's, and keeps what the stock it took cost (``consumed_cost``) so
that leftovers can be valued at their share of it. A finished session counts
the portions put back into stock (``leftover_portions``), and a recipe
remembers the product its leftovers are (``dish_template_id``).

Every column is empty on existing rows: those lines asked for the recipe's
amount, nothing was put away from them, and no recipe has named a product.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '018_cooked_amounts_and_leftovers'
down_revision: str | None = '017_meal_plan_entry_created_at'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'picking_session_items',
        sa.Column('chosen_quantity', sa.Numeric(10, 3), nullable=True),
    )
    op.add_column(
        'picking_session_items',
        sa.Column('consumed_cost', sa.Numeric(18, 6), nullable=True),
    )
    op.add_column(
        'picking_sessions',
        sa.Column('leftover_portions', sa.Numeric(10, 3), nullable=True),
    )
    op.add_column('recipes', sa.Column('dish_template_id', sa.Uuid(), nullable=True))
    op.create_foreign_key(
        'fk_recipes_dish_template_id',
        'recipes',
        'product_templates',
        ['dish_template_id'],
        ['id'],
        ondelete='SET NULL',
    )
    op.create_index('ix_recipes_dish_template_id', 'recipes', ['dish_template_id'])


def downgrade() -> None:
    op.drop_index('ix_recipes_dish_template_id', 'recipes')
    op.drop_constraint('fk_recipes_dish_template_id', 'recipes', type_='foreignkey')
    op.drop_column('recipes', 'dish_template_id')
    op.drop_column('picking_sessions', 'leftover_portions')
    op.drop_column('picking_session_items', 'consumed_cost')
    op.drop_column('picking_session_items', 'chosen_quantity')
