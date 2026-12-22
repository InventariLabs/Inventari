"""the movement names the API key and the note: stock_moves

Revision ID: movekey01
Revises: movereason01
Create Date: 2026-12-22

A change made with an API key is signed by the key's owner, so the movement
register also carries the key's name, and the words its caller gave for the
change.

No backfill: rows already in the ledger keep NULL, and the audit log holds the
key and the reason for them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'movekey01'
down_revision: str | None = 'movereason01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'stock_moves',
        sa.Column('api_key_name', sa.String(length=255), nullable=True),
    )
    op.add_column('stock_moves', sa.Column('note', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('stock_moves', 'note')
    op.drop_column('stock_moves', 'api_key_name')
