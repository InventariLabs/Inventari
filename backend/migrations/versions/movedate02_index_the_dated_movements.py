"""index the dated movements

The stock-on-a-date report asks for the movements dated after a day. The ledger
grows with every posting, so the index leaves the undated ones out and is built
without blocking writes.

Revision ID: movedate02
Revises: movedate01
Create Date: 2026-12-29
"""

from collections.abc import Sequence

from alembic import op

revision: str = 'movedate02'
down_revision: str | None = 'movedate01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = 'ix_stock_moves_org_document_date'


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        # An interrupted concurrent build leaves an invalid index of the name.
        invalid = conn.exec_driver_sql(
            'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
            'WHERE c.relname = %s AND i.indisvalid = false',
            (_INDEX,),
        ).fetchone()
        if invalid:
            conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
        conn.exec_driver_sql(
            f'CREATE INDEX CONCURRENTLY IF NOT EXISTS {_INDEX} '
            'ON stock_moves (organization_id, document_date) '
            'WHERE document_date IS NOT NULL'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
