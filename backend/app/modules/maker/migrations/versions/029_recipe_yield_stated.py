"""maker module — add whether a recipe's yield was given.

``maker_recipes.yield_stated`` tells a yield somebody gave from one counted
from what a batch weighs, which follows the ingredients as they change. The
recipes already saved had their yields typed, so they read as stated.

Revision ID: 029_recipe_yield_stated
Revises: 028_line_groups_loss_good_batch
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '029_recipe_yield_stated'
down_revision: str | None = '028_line_groups_loss_good_batch'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'maker_recipes',
        sa.Column(
            'yield_stated', sa.Boolean(), nullable=False, server_default='true'
        ),
    )


def downgrade() -> None:
    op.drop_column('maker_recipes', 'yield_stated')
