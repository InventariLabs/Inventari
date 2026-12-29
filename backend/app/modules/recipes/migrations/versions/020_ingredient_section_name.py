"""add the group heading of a recipe ingredient

Upgrade — adds the nullable ``recipe_ingredients.section_name``; existing lines
stay ungrouped. Downgrade — drops the column and the headings with it.

Revision ID: 020_ingredient_section_name
Revises: 019_ingredient_price_currency
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '020_ingredient_section_name'
down_revision: str | None = '019_ingredient_price_currency'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'recipe_ingredients',
        sa.Column('section_name', sa.String(100), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('recipe_ingredients', 'section_name')
