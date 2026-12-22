"""mark the cost layers of damaged write-offs and discards as damage.

Revision ID: doc_damaged_layers01
Revises: doc_unit_price6dp01
Create Date: 2026-12-22

The savings advice leaves out accidental damage: a jar broken on unloading is
a loss, not something smaller packs would have prevented. It tells damage from
the rest by the reason on the outgoing cost layer, which a write-off whose
document names ``DAMAGED`` and a discard made with that reason now write. The
layers written before that carry the generic ``DISPOSED``, so the advice
would still blame planning for them. This gives them the reason they should
have had, from the two places that remember it:

* a write-off layer: the reason code of the document its line belongs to;
* a discard layer (one no document line posted): the ``DAMAGED`` reason on the
  history row written in the same transaction, found as the deletions' layers
  are, by the record and the minute before the row.

Deleted records need nothing: their layers carry no reason and the reports
read the deletion's own.

Each statement walks the layers by key, a batch at a time, and a finished
layer stops matching, so an interrupted run resumes where it stopped. The
tables belong to the core, so each phase is guarded.

Downgrade gives every damaged layer the generic reason again, the only one a
reader of the layers without this distinction knows.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'doc_damaged_layers01'
down_revision: str | None = 'doc_unit_price6dp01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 5000
_FIRST_ID = '00000000-0000-0000-0000-000000000000'

# One batch of layers still to relabel: the ones past the key walked so far
# (``%s``), at most ``_BATCH`` of them (``%s``).
_WRITE_OFF_LAYERS = """
WITH batch AS (
    SELECT l.id FROM stock_valuation_layers l
    WHERE l.id > %s::uuid
      AND l.direction = 'OUT' AND l.reason = 'DISPOSED'
      AND EXISTS (
          SELECT 1 FROM document_lines dl
          JOIN documents d ON d.id = dl.document_id
          WHERE dl.id = l.document_line_id
            AND d.type = 'SCRAP' AND d.reason_code = 'DAMAGED'
      )
    ORDER BY l.id LIMIT %s
)
UPDATE stock_valuation_layers SET reason = 'DAMAGED' FROM batch
WHERE stock_valuation_layers.id = batch.id
RETURNING stock_valuation_layers.id
"""

_DISCARD_LAYERS = """
WITH batch AS (
    SELECT l.id FROM stock_valuation_layers l
    WHERE l.id > %s::uuid
      AND l.direction = 'OUT' AND l.reason = 'DISPOSED'
      AND l.document_line_id IS NULL
      AND EXISTS (
          SELECT 1 FROM item_history h
          WHERE h.item_id = l.item_id
            AND h.action = 'DISPOSED'
            AND h.changes ->> 'reason' = 'DAMAGED'
            AND l.created_at <= h.created_at
            AND l.created_at >= h.created_at - interval '1 minute'
      )
    ORDER BY l.id LIMIT %s
)
UPDATE stock_valuation_layers SET reason = 'DAMAGED' FROM batch
WHERE stock_valuation_layers.id = batch.id
RETURNING stock_valuation_layers.id
"""


def _table_exists(name: str) -> bool:
    bind = op.get_bind()
    return bool(
        bind.execute(
            sa.text('SELECT to_regclass(:name)'), {'name': f'public.{name}'}
        ).scalar()
    )


def _walk(conn: sa.Connection, statement: str) -> None:
    last = _FIRST_ID
    while True:
        moved = conn.exec_driver_sql(statement, (last, _BATCH)).fetchall()
        if not moved:
            break
        last = str(max(row[0] for row in moved))


def relabel(conn: sa.Connection) -> None:
    """Give the damaged layers their reason, a batch at a time."""
    _walk(conn, _WRITE_OFF_LAYERS)
    _walk(conn, _DISCARD_LAYERS)


def upgrade() -> None:
    if not (
        _table_exists('stock_valuation_layers')
        and _table_exists('documents')
        and _table_exists('document_lines')
        and _table_exists('item_history')
    ):
        return
    with op.get_context().autocommit_block():
        relabel(op.get_bind())


def downgrade() -> None:
    if _table_exists('stock_valuation_layers'):
        op.execute(
            sa.text(
                "UPDATE stock_valuation_layers SET reason = 'DISPOSED' "
                "WHERE reason = 'DAMAGED'"
            )
        )
