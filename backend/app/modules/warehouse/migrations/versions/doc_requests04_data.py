"""write down what the requests still open asked for

A request made before ``asked_lines`` existed keeps no record of what was asked
for. Its lines still say it until the warehouse changes or issues them, so each
open request gets the record a new one is written with: its products, each in
the product's own unit.

A completed or cancelled request is left without: its lines are all that is
known. So is one with a line in a unit that does not convert into its product's,
which cannot be issued as it stands either.

* Upgrade — fills ``asked_lines`` on open requests that have none.
* Downgrade — nothing to take back: the column goes with the revision before.

Revision ID: doc_requests04
Revises: doc_requests03
Create Date: 2027-01-02
"""

import json
from collections.abc import Iterable, Sequence
from decimal import Decimal
from itertools import groupby
from typing import Any

from alembic import op

revision: str = 'doc_requests04'
down_revision: str | None = 'doc_requests03'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 1000
_FIRST_ID = '00000000-0000-0000-0000-000000000000'

#: ``factor`` and ``stock_factor`` are empty where no conversion is called for.
_LINES = """
WITH batch AS (
    SELECT id FROM documents
    WHERE id > %s AND requested_by IS NOT NULL AND asked_lines IS NULL
      AND status NOT IN ('COMPLETED', 'CANCELLED')
    ORDER BY id LIMIT %s
)
SELECT batch.id AS document_id, p.id AS product_id, p.name, stock.symbol,
       l.expected_quantity,
       CASE WHEN l.uom_id <> p.uom_id THEN unit.factor END AS factor,
       CASE WHEN l.uom_id <> p.uom_id THEN stock.factor END AS stock_factor,
       l.uom_id IS NULL OR p.uom_id IS NULL OR l.uom_id = p.uom_id
           OR (unit.category_id = stock.category_id AND stock.factor <> 0)
           AS converts
FROM batch
LEFT JOIN document_lines l ON l.document_id = batch.id
LEFT JOIN items i ON i.id = l.item_id
LEFT JOIN product_templates p
  ON p.id = COALESCE(l.product_template_id, i.template_id)
LEFT JOIN uoms unit ON unit.id = l.uom_id
LEFT JOIN uoms stock ON stock.id = p.uom_id
ORDER BY batch.id, l.line_number
"""

_WRITE = 'UPDATE documents SET asked_lines = CAST(%s AS jsonb) WHERE id = %s'


def _asked(lines: Iterable[Any]) -> list[dict[str, str | None]]:
    """The products of *lines*, one split over shelves as one; none when a
    quantity does not convert."""
    named: dict[str, tuple[str, str | None]] = {}
    asked: dict[str, Decimal] = {}
    for line in lines:
        if line.product_id is None:
            continue
        if not line.converts:
            return []
        quantity = line.expected_quantity
        if line.factor is not None:
            quantity = quantity * line.factor / line.stock_factor
        product = str(line.product_id)
        named[product] = (line.name, line.symbol)
        asked[product] = asked.get(product, Decimal(0)) + quantity
    return [
        {
            'product_template_id': product,
            'name': named[product][0],
            'quantity': str(quantity),
            'uom_symbol': named[product][1],
        }
        for product, quantity in asked.items()
    ]


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        last = _FIRST_ID
        while True:
            rows = conn.exec_driver_sql(_LINES, (last, _BATCH)).fetchall()
            if not rows:
                break
            for document_id, lines in groupby(rows, key=lambda row: row.document_id):
                asked = _asked(lines)
                if asked:
                    conn.exec_driver_sql(_WRITE, (json.dumps(asked), document_id))
            last = rows[-1].document_id


def downgrade() -> None:
    """Nothing to take back: the column goes with the revision before."""
