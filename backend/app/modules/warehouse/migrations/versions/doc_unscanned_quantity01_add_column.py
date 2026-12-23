"""keep how many pieces of a picked line nobody scanned

A picker may confirm a line by hand instead of scanning each piece. Without a
record of it the line reads as if every piece had been scanned.

* Upgrade — adds ``unscanned_quantity`` to ``wms_pick_lines`` and
  ``document_lines``; existing rows say zero, since nothing is known about them.
* Downgrade — drops both columns.

Revision ID: doc_unscanned_quantity01
Revises: doc_status_changes01
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_unscanned_quantity01'
down_revision: str | None = 'doc_status_changes01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'wms_pick_lines',
        sa.Column(
            'unscanned_quantity',
            sa.Numeric(12, 3),
            nullable=False,
            server_default=sa.text('0'),
        ),
    )
    op.add_column(
        'document_lines',
        sa.Column(
            'unscanned_quantity',
            sa.Numeric(12, 3),
            nullable=False,
            server_default=sa.text('0'),
        ),
    )


def downgrade() -> None:
    op.drop_column('document_lines', 'unscanned_quantity')
    op.drop_column('wms_pick_lines', 'unscanned_quantity')
