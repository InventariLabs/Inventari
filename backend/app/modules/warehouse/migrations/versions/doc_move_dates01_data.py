"""date what documents already posted by the document's day

Movements and cost layers posted from a document count from the document's day
in the reports about a date. This gives the ones already in the ledger the same
day new postings get: the document's own date, else the day it was written, on
the organization's calendar, and never later than the day the row was recorded.
An outgoing layer of a line that corrects or returns another one also gets the
line its goods came back off.

A document that only records stock another module had already moved
(``stock_already_applied``) is left out: its movements are that module's.

Revision ID: doc_move_dates01
Revises: doc_unscanned_quantity01
Create Date: 2026-12-29
"""

from collections.abc import Sequence

from alembic import op

revision: str = 'doc_move_dates01'
down_revision: str | None = 'doc_unscanned_quantity01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 5000
_FIRST_ID = '00000000-0000-0000-0000-000000000000'

#: Each organization's zone, UTC where the stored one is not one the database knows.
_ZONES = """
CREATE TEMPORARY TABLE IF NOT EXISTS move_date_zones AS
SELECT o.id AS organization_id, COALESCE(z.name, 'UTC') AS zone
FROM organizations o
LEFT JOIN pg_timezone_names z ON z.name = o.timezone
"""


#: The day is the document's own, else the one it was written on, and never later
#: than the one the row was recorded on.
_MOVES = """
WITH batch AS (
    SELECT m.id,
           LEAST(
               COALESCE(d.scheduled_date, (d.created_at AT TIME ZONE z.zone)::date),
               (COALESCE(m.completed_at, m.created_at) AT TIME ZONE z.zone)::date
           ) AS day
    FROM stock_moves m
    JOIN documents d
      ON d.id = m.reference_id AND d.organization_id = m.organization_id
    JOIN move_date_zones z ON z.organization_id = m.organization_id
    WHERE m.id > %s AND m.reference_type = 'document'
      AND m.document_date IS NULL AND NOT d.stock_already_applied
    ORDER BY m.id LIMIT %s
)
UPDATE stock_moves SET document_date = batch.day FROM batch
WHERE stock_moves.id = batch.id RETURNING stock_moves.id
"""

_LAYERS = """
WITH candidates AS (
    SELECT l.id, l.document_date, l.drawn_from_line_id,
           LEAST(
               COALESCE(d.scheduled_date, (d.created_at AT TIME ZONE z.zone)::date),
               (l.created_at AT TIME ZONE z.zone)::date
           ) AS day,
           CASE WHEN l.direction = 'OUT' THEN ln.corrects_line_id END AS drawn_from
    FROM stock_valuation_layers l
    JOIN document_lines ln ON ln.id = l.document_line_id
    JOIN documents d
      ON d.id = ln.document_id AND d.organization_id = l.organization_id
    JOIN move_date_zones z ON z.organization_id = l.organization_id
    WHERE l.id > %s AND NOT d.stock_already_applied
), batch AS (
    SELECT id, day, drawn_from FROM candidates
    WHERE document_date IS DISTINCT FROM day
       OR (drawn_from IS NOT NULL AND drawn_from_line_id IS NULL)
    ORDER BY id LIMIT %s
)
UPDATE stock_valuation_layers
SET document_date = batch.day, drawn_from_line_id = batch.drawn_from FROM batch
WHERE stock_valuation_layers.id = batch.id RETURNING stock_valuation_layers.id
"""

#: A surplus an inventory adjustment booked without a price names no line. It is
#: known by its movement: the same product and quantity, written in the same
#: posting.
_UNLINKED = """
WITH batch AS (
    SELECT m.id, m.organization_id, m.product_template_id, m.quantity,
           m.document_date, COALESCE(m.completed_at, m.created_at) AS recorded
    FROM stock_moves m
    JOIN documents d
      ON d.id = m.reference_id AND d.organization_id = m.organization_id
    WHERE m.id > %s AND m.reference_type = 'document' AND d.type = 'ADJUSTMENT'
      AND m.to_location_id IS NOT NULL AND m.document_date IS NOT NULL
    ORDER BY m.id LIMIT %s
), dated AS (
    UPDATE stock_valuation_layers l SET document_date = batch.document_date
    FROM batch
    WHERE l.organization_id = batch.organization_id
      AND l.product_template_id = batch.product_template_id
      AND l.direction = 'IN' AND l.document_line_id IS NULL
      AND l.document_date IS NULL AND l.quantity = batch.quantity
      AND l.created_at BETWEEN batch.recorded - interval '1 minute'
                           AND batch.recorded + interval '1 minute'
)
SELECT id FROM batch
"""


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        conn.exec_driver_sql(_ZONES)
        # Movements first: the last statement reads the day they were given.
        for statement in (_MOVES, _LAYERS, _UNLINKED):
            last = _FIRST_ID
            while True:
                done = conn.exec_driver_sql(statement, (last, _BATCH)).fetchall()
                if not done:
                    break
                last = max(row[0] for row in done)
        conn.exec_driver_sql('DROP TABLE move_date_zones')


def downgrade() -> None:
    """Nothing to take back: the columns go with the core revision that added them."""
