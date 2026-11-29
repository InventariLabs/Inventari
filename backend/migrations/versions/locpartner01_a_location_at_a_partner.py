"""a location can name the partner it is at

``storage_locations.partner_id`` names the partner a place stands at — a
café, a gallery or a client's site holding the organization's goods. The
column is new and empty, so adding it rewrites nothing. The index serves the
reads that ask which places are at a partner, and the table already holds
rows, so it is built concurrently.

Revision ID: locpartner01
Revises: itemexportjob01
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'locpartner01'
down_revision: str | None = 'itemexportjob01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = 'ix_storage_locations_partner_id'


def _drop_if_invalid(conn: sa.Connection) -> None:
    invalid = conn.exec_driver_sql(
        'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
        'WHERE c.relname = %s AND i.indisvalid = false',
        (_INDEX,),
    ).fetchone()
    if invalid:
        conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')


def upgrade() -> None:
    op.add_column(
        'storage_locations',
        sa.Column(
            'partner_id',
            sa.Uuid(),
            sa.ForeignKey(
                'partners.id',
                name='fk_storage_locations_partner_id',
                ondelete='SET NULL',
            ),
            nullable=True,
        ),
    )
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        _drop_if_invalid(conn)
        conn.exec_driver_sql(
            f'CREATE INDEX CONCURRENTLY IF NOT EXISTS {_INDEX} '
            'ON storage_locations (partner_id) WHERE partner_id IS NOT NULL'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
    op.drop_column('storage_locations', 'partner_id')
