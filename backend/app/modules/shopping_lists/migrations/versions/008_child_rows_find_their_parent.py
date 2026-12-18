"""A shopping list's rows and its organization find their parent by an index.

``shopping_list_items.shopping_list_id`` and ``shopping_lists.organization_id``
are foreign keys without one: opening a list reads its rows by the list, and a
page reads the organization's lists, so both walked the whole table once it had
grown. The items cascade from their list, which makes the list's deletion scan
the item table for each deleted row.

Both tables hold rows on a live installation, so each index is built
``CONCURRENTLY``: a plain ``CREATE INDEX`` would hold writes off the tables for
the length of the build. The concurrent form is not transactional, so an
interrupted build can leave an ``INVALID`` index behind, which ``IF NOT EXISTS``
would keep forever; the leftover is dropped first.

``downgrade`` drops both the same way.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy.engine import Connection

revision: str = '008_child_rows_find_their_parent'
down_revision: str | None = '007_history_quantity_default'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: (index, table, columns): the child row by its parent, and the parent's
#: organization.
_INDEXES: tuple[tuple[str, str, str], ...] = (
    (
        'ix_shopping_list_items_shopping_list_id',
        'shopping_list_items',
        'shopping_list_id',
    ),
    ('ix_shopping_lists_organization_id', 'shopping_lists', 'organization_id'),
)


def _drop_if_invalid(conn: Connection, index: str) -> None:
    invalid = conn.exec_driver_sql(
        'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
        'WHERE c.relname = %s AND i.indisvalid = false',
        (index,),
    ).fetchone()
    if invalid:
        conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {index}')


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        _drop_if_invalid(conn, 'ix_shopping_list_items_shopping_list_id')
        conn.exec_driver_sql(
            'CREATE INDEX CONCURRENTLY IF NOT EXISTS '
            'ix_shopping_list_items_shopping_list_id '
            'ON shopping_list_items (shopping_list_id)'
        )
        _drop_if_invalid(conn, 'ix_shopping_lists_organization_id')
        conn.exec_driver_sql(
            'CREATE INDEX CONCURRENTLY IF NOT EXISTS '
            'ix_shopping_lists_organization_id ON shopping_lists (organization_id)'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        for index, _table, _column in _INDEXES:
            conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {index}')
