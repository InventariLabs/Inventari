"""backfill the unit an ingredient's own price is quoted in

An ingredient's own price is quoted per ``price_uom_id`` and the cost
converts the line into that unit, so 4 a kilogram on a line of 220 g costs
0.88 whatever unit the line is written in. A stored price without that unit
is read per the line's own unit; this gives it exactly that unit, so the
same number keeps costing the same and stays put when the line changes its
unit.

* Upgrade — sets ``price_uom_id`` to ``uom_id`` ONLY where a price is stored,
  its unit is not, and the line has one. The rows are walked in ``id`` order,
  a bounded page at a time, each page committed on its own; a written row
  leaves the predicate, so a replay finds nothing more to write.
* Downgrade — no-op by design: a backfilled unit cannot be told apart from
  one the form sent, and leaving it reads the price the same way.

Revision ID: 016_backfill_price_unit
Revises: 015_price_below_a_grosz
Create Date: 2026-12-03
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '016_backfill_price_unit'
down_revision: str | None = '015_price_below_a_grosz'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 1000

_PAGE = sa.text(
    'SELECT id FROM recipe_ingredients '
    'WHERE price IS NOT NULL AND price_uom_id IS NULL AND uom_id IS NOT NULL '
    'AND id > :after ORDER BY id LIMIT :limit'
)
_FILL = sa.text(
    'UPDATE recipe_ingredients SET price_uom_id = uom_id '
    'WHERE id = ANY(:ids) AND price_uom_id IS NULL'
)


def upgrade() -> None:
    """Give every priced line without a price unit its own unit, page by page."""
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        after = uuid.UUID(int=0)
        while True:
            ids = [
                row.id for row in conn.execute(_PAGE, {'after': after, 'limit': _BATCH})
            ]
            if not ids:
                break
            conn.execute(_FILL, {'ids': ids})
            after = ids[-1]


def downgrade() -> None:
    """No-op: a backfilled unit cannot be told apart from one the form sent."""
