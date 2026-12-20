"""the movement says why the goods left: stock_moves.reason

Revision ID: movereason01
Revises: household01
Create Date: 2026-12-20

A quantity removed by hand — used up or thrown away — wrote a movement that
named the record it left and nothing else. The movement register could not
tell a use from a disposal, which the valuation layer already knows and the
audit log already records. The movement now carries the same reason: USED
or DISPOSED, and NULL on every row that is not a removal.

No backfill: the valuation layers and the item history rows of past removals
still say why they left, and a movement written before this column existed
carries no reason of its own.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'movereason01'
down_revision: str | None = 'household01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'stock_moves', sa.Column('reason', sa.String(length=30), nullable=True)
    )


def downgrade() -> None:
    op.drop_column('stock_moves', 'reason')
