"""received goods are recounted in each order line's own unit

``purchase_order_lines.quantity_received`` is a number in the unit the line
names, but it was filled by adding up each completed receipt line as written,
so a receipt in kilograms counted ten against an order in grams and a receipt
in grams counted five thousand against an order in kilograms. The running
code now converts every receipt line into the order line's unit; the figures
already stored were computed the old way and have to be counted again.

A receipt line that names no unit, or whose order line names none, keeps the
number as written: the running readers pass it through too, because there is
nothing to convert from or into. An order line with a receipt line whose unit
does not convert is left as it was: guessing a number for it would be worse
than the figure the old count wrote, and the receipt itself was refused or is
waiting for its unit to be corrected. Orders whose lines now all read received
move to COMPLETED, and a completed order that still expects goods moves back
to CONFIRMED, the same two transitions the running recount makes.

* Upgrade — recounts ``quantity_received`` for every order line from its
  completed receipts and repairs the status of open and completed orders.
* Downgrade — nothing to restore: the old figures were the mistake, and the
  receipts they came from are still in the documents.

Revision ID: po_received_unit01
Revises: po_unit_price6dp01
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.engine import Connection

revision: str = 'po_received_unit01'
down_revision: str | None = 'po_unit_price6dp01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RECOUNT = sa.text(
    """
    WITH receipt_lines AS (
        SELECT
            dl.source_po_line_id AS po_line_id,
            -- A receipt line whose unit, or whose order line's unit, is
            -- unstated keeps the number as written: the running readers pass
            -- it through too, since there is nothing to convert from or into.
            CASE
                WHEN su.id IS NULL OR tu.id IS NULL THEN dl.done_quantity
                WHEN su.category_id = tu.category_id AND tu.factor <> 0
                    THEN ROUND(dl.done_quantity * su.factor / tu.factor, 3)
            END AS converted
        FROM document_lines dl
        JOIN documents d ON d.id = dl.document_id
        JOIN purchase_order_lines pol ON pol.id = dl.source_po_line_id
        JOIN purchase_orders po ON po.id = pol.purchase_order_id
        LEFT JOIN product_templates doc_template
            ON doc_template.id = dl.product_template_id
        LEFT JOIN product_templates order_template
            ON order_template.id = pol.product_template_id
        LEFT JOIN uoms su ON su.id = COALESCE(dl.uom_id, doc_template.uom_id)
        LEFT JOIN uoms tu ON tu.id = COALESCE(pol.uom_id, order_template.uom_id)
        WHERE dl.source_po_line_id IS NOT NULL
          AND d.status = 'COMPLETED'
          AND d.organization_id = po.organization_id
    ),
    by_line AS (
        SELECT
            pol.id AS line_id,
            CASE
                WHEN COUNT(rl.po_line_id) FILTER (WHERE rl.converted IS NULL) = 0
                THEN COALESCE(SUM(rl.converted), 0)
            END AS received
        FROM purchase_order_lines pol
        LEFT JOIN receipt_lines rl ON rl.po_line_id = pol.id
        GROUP BY pol.id
    )
    UPDATE purchase_order_lines pol
    SET quantity_received = by_line.received
    FROM by_line
    WHERE pol.id = by_line.line_id
      AND by_line.received IS NOT NULL
    """
)

_REPAIR_STATUSES = sa.text(
    """
    UPDATE purchase_orders po
    SET status = CASE
        WHEN NOT EXISTS (
            SELECT 1
            FROM purchase_order_lines l
            WHERE l.purchase_order_id = po.id
              AND l.quantity_received < l.quantity_ordered
        ) THEN 'COMPLETED'
        ELSE 'CONFIRMED'
    END
    WHERE po.status IN ('CONFIRMED', 'COMPLETED')
      AND EXISTS (
          SELECT 1
          FROM purchase_order_lines l
          WHERE l.purchase_order_id = po.id
      )
    """
)


def _recount(bind: Connection) -> None:
    """Run the data statements on *bind*; the test calls this directly."""
    bind.execute(_RECOUNT)
    bind.execute(_REPAIR_STATUSES)


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    needed = {
        'documents',
        'document_lines',
        'uoms',
        'product_templates',
        'purchase_order_lines',
    }
    # A fresh database has no orders to recount, and this module's chain can
    # run before the warehouse's creates its tables.
    if not needed <= tables:
        return
    _recount(bind)


def downgrade() -> None:
    # The former figures cannot be recovered: they were a sum of numbers in
    # whatever unit each receipt line happened to name.
    pass
