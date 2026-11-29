"""a product card keeps how long its goods last, sealed, opened and frozen

Three optional numbers of days on ``product_templates``: how long the goods
keep sealed, once opened, and frozen. A record of the product added, opened
or frozen takes its proposed date from them. The columns are new and empty,
so adding them rewrites nothing; each is bounded the way the forms bound it,
from one day to a hundred years.

Revision ID: shelflife01
Revises: locpartner01
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'shelflife01'
down_revision: str | None = 'locpartner01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ('shelf_life_days', 'opened_shelf_life_days', 'frozen_shelf_life_days')


def upgrade() -> None:
    for column in _COLUMNS:
        op.add_column(
            'product_templates', sa.Column(column, sa.Integer(), nullable=True)
        )
        op.create_check_constraint(
            f'ck_product_templates_{column}',
            'product_templates',
            f'{column} IS NULL OR {column} BETWEEN 1 AND 36500',
        )


def downgrade() -> None:
    for column in reversed(_COLUMNS):
        op.drop_constraint(
            f'ck_product_templates_{column}', 'product_templates', type_='check'
        )
        op.drop_column('product_templates', column)
