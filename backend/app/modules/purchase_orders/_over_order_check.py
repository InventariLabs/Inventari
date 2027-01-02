"""A receipt naming an order line cannot take it past what was ordered.

``source_po_line_id`` is client-supplied and any receipt endpoint can set it,
so the rule is a warehouse pre-post check, asked when a document is confirmed
and when it is completed, whichever endpoint posts it. Without it the order
would complete itself on ``quantity_received`` above ``quantity_ordered``.

The ordered figures are this module's; the other documents' figures, the
tolerance and the permission come from ``warehouse_api``. With this module
off, nobody asks and such a receipt is like any other.

Every figure is compared in the product's stock unit: as written, a 20 kg
receipt would look smaller than a 10000 g order.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentLineToPostDTO, DocumentToPostDTO
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import OverReceiptRefusedError, warehouse_api

from .purchase_orders_api import purchase_orders_api

#: The name this module's check answers to.
MODULE = 'purchase_orders'


async def refuse_receipt_past_order_async(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> None:
    """The pre-post check: refuse a document that overdraws an order line.

    ``document.stage`` picks the figure: expected quantity at confirmation,
    done quantity at completion. A surplus over what is left on the line needs,
    past the over-receipt tolerance, ``warehouse:receive_over_tolerance``.
    """
    executed = document.stage == 'post'
    mine: dict[UUID, Decimal] = {}
    first: dict[UUID, DocumentLineToPostDTO] = {}
    for line in document.lines:
        if line.source_po_line_id is None:
            continue
        first.setdefault(line.source_po_line_id, line)
        quantity = await core_api.uoms.to_stock_uom_async(
            db,
            org_id,
            line.product_template_id,
            (line.done_quantity if executed else line.expected_quantity)
            or Decimal('0'),
            line.uom_id,
        )
        mine[line.source_po_line_id] = (
            mine.get(line.source_po_line_id, Decimal('0')) + quantity
        )
    if not mine:
        return

    order_line_ids = list(mine)
    # An order line this organization does not have has nothing to check.
    ordered = await purchase_orders_api.get_ordered_quantities_async(
        db, org_id, order_line_ids
    )
    if not ordered:
        return
    others = await warehouse_api.committed_to_order_lines_async(
        db, org_id, order_line_ids, excluding_document_id=document.id
    )
    labels = await purchase_orders_api.get_line_labels_async(db, org_id, order_line_ids)

    # Gather every surplus before refusing: a holder's yes lifts the tolerance
    # for the whole receipt, so the question must name each one.
    refused: list[OverReceiptRefusedError] = []
    for order_line_id, quantity in mine.items():
        limit = ordered.get(order_line_id)
        if limit is None:
            continue
        remaining = limit - others.get(order_line_id, Decimal('0'))
        if quantity <= remaining:
            continue
        verdict = await warehouse_api.order_surplus_async(
            db,
            org_id,
            quantity=quantity,
            remaining=remaining,
            may_exceed=document.may_exceed_over_receipt,
            product=first[order_line_id].name,
            product_template_id=first[order_line_id].product_template_id,
            uom_id=first[order_line_id].uom_id,
            order_label=labels.get(order_line_id),
            order_line_id=order_line_id,
            excluding_document_id=document.id,
        )
        if verdict is not None:
            refused.append(verdict)
    if not refused:
        return
    questions = [refusal.question for refusal in refused if refusal.question]
    raise OverReceiptRefusedError(
        '\n'.join(str(refusal) for refusal in refused),
        # One line no yes can clear makes the whole receipt a refusal.
        question=' '.join(questions) if len(questions) == len(refused) else None,
        holders=[claim for refusal in refused for claim in refusal.holders],
    )
