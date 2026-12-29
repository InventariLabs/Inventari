"""index the documents somebody asked for

A member reads their own requests, newest first, and the warehouse reads the
ones still waiting. Only a few documents have somebody who asked, so the index
covers those alone. It is built ``CONCURRENTLY``, since ``documents`` already
holds rows.

* Upgrade — builds ``ix_document_org_requester``.
* Downgrade — drops it.

Revision ID: doc_requests02
Revises: doc_requests01
Create Date: 2026-12-28
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy.engine import Connection

revision: str = 'doc_requests02'
down_revision: str | None = 'doc_requests01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = 'ix_document_org_requester'


def _drop_if_invalid(conn: Connection) -> None:
    invalid = conn.exec_driver_sql(
        'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
        'WHERE c.relname = %s AND i.indisvalid = false',
        (_INDEX,),
    ).fetchone()
    if invalid:
        conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        _drop_if_invalid(conn)
        conn.exec_driver_sql(
            # Spelled out: the schema tools read a migration's names from literals.
            'CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_document_org_requester '
            'ON documents (organization_id, requested_by, created_at) '
            'WHERE requested_by IS NOT NULL'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
