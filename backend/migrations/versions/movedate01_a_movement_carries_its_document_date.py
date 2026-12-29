"""a movement carries its document's date, a draw the receipt it was taken off

``stock_moves.document_date`` is the day of the document a movement was posted
from, and NULL on a movement no document stands behind.
``stock_valuation_layers.drawn_from_line_id`` and ``drawn_from_layer_id`` name,
on an outgoing layer, the receipt whose goods it took back.

All three are nullable and take no default, so adding them rewrites nothing.

Revision ID: movedate01
Revises: userfocus01
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'movedate01'
down_revision: str | None = 'userfocus01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('stock_moves', sa.Column('document_date', sa.Date(), nullable=True))
    op.add_column(
        'stock_valuation_layers',
        sa.Column('drawn_from_line_id', sa.Uuid(), nullable=True),
    )
    op.add_column(
        'stock_valuation_layers',
        sa.Column('drawn_from_layer_id', sa.Uuid(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('stock_valuation_layers', 'drawn_from_layer_id')
    op.drop_column('stock_valuation_layers', 'drawn_from_line_id')
    op.drop_column('stock_moves', 'document_date')
