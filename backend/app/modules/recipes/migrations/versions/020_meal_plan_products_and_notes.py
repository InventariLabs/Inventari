"""a meal holds a recipe, a product with its quantity, or a free note

Revision ID: 020_meal_plan_products_and_notes
Revises: 019_ingredient_price_currency
Create Date: 2026-12-29

``meal_plan_entries`` may name a product in place of a recipe (``template_id``,
``quantity``, ``uom_id``), or neither, leaving only its ``notes``. ``eaten_at``
says when a planned product left the stock. Existing rows all name a recipe and
need nothing filled in.

Downgrade — deletes the products and notes planned since, which the older
schema cannot hold. The stock an eaten product took stays taken.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '020_meal_plan_products_and_notes'
down_revision: str | None = '019_ingredient_price_currency'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = 'meal_plan_entries'

_CHECKS = {
    'ck_meal_plan_entries_one_kind': 'recipe_id IS NULL OR template_id IS NULL',
    'ck_meal_plan_entries_not_empty': (
        'recipe_id IS NOT NULL OR template_id IS NOT NULL OR notes IS NOT NULL'
    ),
    'ck_meal_plan_entries_product_quantity': (
        'template_id IS NULL OR (quantity IS NOT NULL AND quantity > 0)'
    ),
}


def upgrade() -> None:
    op.alter_column(_TABLE, 'recipe_id', existing_type=sa.Uuid(), nullable=True)
    op.add_column(_TABLE, sa.Column('template_id', sa.Uuid(), nullable=True))
    op.add_column(_TABLE, sa.Column('quantity', sa.Numeric(10, 3), nullable=True))
    op.add_column(_TABLE, sa.Column('uom_id', sa.Uuid(), nullable=True))
    op.add_column(
        _TABLE, sa.Column('eaten_at', sa.DateTime(timezone=True), nullable=True)
    )
    op.create_foreign_key(
        'fk_meal_plan_entries_template_id',
        _TABLE,
        'product_templates',
        ['template_id'],
        ['id'],
        ondelete='CASCADE',
    )
    op.create_foreign_key(
        'fk_meal_plan_entries_uom_id',
        _TABLE,
        'uoms',
        ['uom_id'],
        ['id'],
        ondelete='SET NULL',
    )
    for name, condition in _CHECKS.items():
        op.create_check_constraint(name, _TABLE, condition)


def downgrade() -> None:
    op.execute('DELETE FROM meal_plan_entries WHERE recipe_id IS NULL')
    for name in _CHECKS:
        op.drop_constraint(name, _TABLE, type_='check')
    op.drop_constraint('fk_meal_plan_entries_uom_id', _TABLE, type_='foreignkey')
    op.drop_constraint('fk_meal_plan_entries_template_id', _TABLE, type_='foreignkey')
    op.drop_column(_TABLE, 'eaten_at')
    op.drop_column(_TABLE, 'uom_id')
    op.drop_column(_TABLE, 'quantity')
    op.drop_column(_TABLE, 'template_id')
    op.alter_column(_TABLE, 'recipe_id', existing_type=sa.Uuid(), nullable=False)
