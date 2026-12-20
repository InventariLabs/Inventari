"""the movement says why the goods left: stock_moves.reason

Revision ID: movereason01
Revises: household01
Create Date: 2026-12-20

A quantity removed by hand is used up or thrown away, and the movement
register has to tell the two apart. The movement carries the reason the
valuation layer and the audit log hold: USED or DISPOSED, and NULL on every
row that is not a removal.

No backfill: rows already in the ledger keep NULL, and their valuation layers
and item history rows say why that stock left.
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
