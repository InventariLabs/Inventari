"""maker module — a recipe's rule for what a run really used.

Closing a run may state what each ingredient really used. The recipe decides
what a difference from its formula does: ``ALLOW`` takes it, ``WARN`` (the
default, every existing recipe included) takes it after the person confirmed
the differences named, ``BLOCK`` refuses it.

Revision ID: 025_consumption_rule
Revises: 024_runs_from_ingredients
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '025_consumption_rule'
down_revision: str | None = '024_runs_from_ingredients'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'maker_recipes',
        sa.Column(
            'consumption_rule',
            sa.String(8),
            nullable=False,
            server_default='WARN',
        ),
    )
    op.create_check_constraint(
        'ck_maker_recipe_consumption_rule',
        'maker_recipes',
        "consumption_rule IN ('ALLOW', 'WARN', 'BLOCK')",
    )


def downgrade() -> None:
    op.drop_constraint(
        'ck_maker_recipe_consumption_rule', 'maker_recipes', type_='check'
    )
    op.drop_column('maker_recipes', 'consumption_rule')
