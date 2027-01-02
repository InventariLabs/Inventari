"""A document line naming an order line cannot take it past what was ordered.

``source_po_line_id`` is client-filled, so the rule is asked of the document,
whatever door it came through: at confirmation and completion by the orders
module's pre-post check (fed by ``committed_by_others_async``), and where one
line's quantity is raised (scan, receiving session, correction) by the guard
here, which asks ``order_side_async`` while the module is there.

Past what is left on the order line the over-receipt tolerance applies
(``_over_receipt``); past that, ``warehouse:receive_over_tolerance`` is needed.

Figures are compared after conversion (10000 g ordered, 20 kg received). The
guard weighs in the product's stock unit, the order's received figure is kept in
its line's unit, and both go through :func:`quantity_in_unit_async`.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import get_unit_label

from ._order_side import order_side_async
from .models import Document, DocumentLine, DocumentStatus


async def quantity_in_unit_async(
    db: AsyncSession,
    org_id: UUID,
    product_template_id: UUID | None,
    quantity: Decimal,
    uom_id: UUID | None,
    target_uom_id: UUID | None,
) -> Decimal:
    """*quantity*, stated in *uom_id*, expressed in *target_uom_id*.

    A ``None`` target is the product's stock unit; a line naming no unit is
    already stated in it.
    """
    if target_uom_id is None:
        return await core_api.uoms.to_stock_uom_async(
            db, org_id, product_template_id, quantity, uom_id
        )
    if uom_id == target_uom_id:
        return quantity
    source_uom_id = uom_id
    if source_uom_id is None and product_template_id is not None:
        template = await core_api.product_templates.get_async(
            db, org_id, product_template_id
        )
        source_uom_id = template.uom_id if template is not None else None
    if source_uom_id is None or source_uom_id == target_uom_id:
        return quantity
    source = await core_api.uoms.get_async(db, source_uom_id, org_id)
    target = await core_api.uoms.get_async(db, target_uom_id, org_id)
    converted, ok = core_api.uoms.convert_quantity(quantity, source, target)
    if not ok:
        raise ServiceRejectionError(
            'uom_conversion_unavailable',
            unit=get_unit_label(
                (source.symbol if source else None) or str(source_uom_id)
            ),
            stock_unit=get_unit_label(
                (target.symbol if target else None) or str(target_uom_id)
            ),
        )
    # The scale of the quantity columns, to match what the stock posting wrote.
    return quantise(converted, 3)


async def order_line_units_async(
    db: AsyncSession,
    org_id: UUID,
    po_line_ids: list[UUID],
) -> dict[UUID, UUID | None]:
    """``{po_line_id: uom_id}`` from the orders module, or nothing when it is off."""
    orders = await order_side_async(db, org_id)
    if orders is None:
        return {}
    return await orders.get_order_line_units_async(db, org_id, po_line_ids)


@dataclass(frozen=True)
class OrderLineClaim:
    """What one document line has already spoken for on an order line."""

    po_line_id: UUID
    document_id: UUID
    number: str
    type: str
    status: str
    #: In the product's stock unit.
    quantity: Decimal


async def order_line_claims_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID | None,
    po_line_ids: list[UUID],
) -> list[OrderLineClaim]:
    """The claims of documents other than *doc_id* on *po_line_ids*.

    A completed receipt counts what it brought, an open one what it expects.
    Cancelled documents are left out.
    """
    query = (
        select(
            DocumentLine.source_po_line_id,
            DocumentLine.done_quantity,
            DocumentLine.expected_quantity,
            DocumentLine.product_template_id,
            DocumentLine.uom_id,
            Document.id,
            Document.number,
            Document.type,
            Document.status,
        )
        .join(Document, Document.id == DocumentLine.document_id)
        .where(
            DocumentLine.source_po_line_id.in_(po_line_ids),
            Document.organization_id == org_id,
            Document.status != DocumentStatus.CANCELLED.value,
        )
        .order_by(Document.created_at)
    )
    if doc_id is not None:
        query = query.where(Document.id != doc_id)
    result = await db.execute(query)
    claims: list[OrderLineClaim] = []
    for (
        po_line_id,
        done,
        expected,
        template_id,
        uom_id,
        document_id,
        number,
        doc_type,
        doc_status,
    ) in result.all():
        if doc_status == DocumentStatus.COMPLETED.value:
            taken = done or Decimal('0')
        else:
            taken = max(expected or Decimal('0'), done or Decimal('0'))
        taken = await quantity_in_unit_async(
            db, org_id, template_id, taken or Decimal('0'), uom_id, None
        )
        claims.append(
            OrderLineClaim(po_line_id, document_id, number, doc_type, doc_status, taken)
        )
    return claims


async def committed_by_others_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID | None,
    po_line_ids: list[UUID],
) -> dict[UUID, Decimal]:
    """``{po_line_id: quantity other documents have already spoken for}``."""
    totals: dict[UUID, Decimal] = {}
    for claim in await order_line_claims_async(db, org_id, doc_id, po_line_ids):
        totals[claim.po_line_id] = (
            totals.get(claim.po_line_id, Decimal('0')) + claim.quantity
        )
    return totals


async def assert_line_over_receipt_allowed_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine | None,
    *,
    exclude_doc_id: UUID | None,
    quantity: Decimal,
    expected: Decimal,
    may_exceed: bool,
) -> None:
    """May this line stand at *quantity*?

    An order-linked line is measured against what is left on its order line, in
    the product's stock unit. One naming no order line, or one the orders module
    says nothing about, is measured against its own expected quantity in its own
    unit, unless that is only a typed count (``expected_is_count``).
    """
    from ._over_receipt import assert_over_receipt_allowed_async

    if doc_line is not None and doc_line.source_po_line_id is not None:
        remaining = await order_line_remaining_async(
            db, org_id, doc_line, exclude_doc_id=exclude_doc_id
        )
        if remaining is not None:
            quantity_stock = await core_api.uoms.to_stock_uom_async(
                db,
                org_id,
                doc_line.product_template_id,
                quantity,
                doc_line.uom_id,
            )
            await assert_order_surplus_allowed_async(
                db,
                org_id,
                doc_line,
                quantity=quantity_stock,
                remaining=remaining,
                may_exceed=may_exceed,
                exclude_doc_id=exclude_doc_id,
            )
            return
    if doc_line is not None and doc_line.expected_is_count:
        return
    await assert_over_receipt_allowed_async(
        db,
        org_id,
        quantity=quantity,
        basis=expected,
        may_exceed=may_exceed,
        product=doc_line.name if doc_line is not None else None,
        product_template_id=(
            doc_line.product_template_id if doc_line is not None else None
        ),
        uom_id=doc_line.uom_id if doc_line is not None else None,
    )


async def assert_order_surplus_allowed_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine,
    *,
    quantity: Decimal,
    remaining: Decimal,
    may_exceed: bool,
    exclude_doc_id: UUID | None,
) -> None:
    """Refuse *quantity* past what is *remaining* on the order line *doc_line* names.

    Both are in the product's stock unit; *exclude_doc_id* is what
    ``order_line_remaining_async`` left out to find *remaining*.
    """
    from ._over_receipt import order_label_async, order_surplus_async

    if quantity <= remaining or doc_line.source_po_line_id is None:
        return
    refused = await order_surplus_async(
        db,
        org_id,
        quantity=quantity,
        remaining=remaining,
        may_exceed=may_exceed,
        product=doc_line.name,
        order_label=await order_label_async(db, org_id, doc_line.source_po_line_id),
        order_line_id=doc_line.source_po_line_id,
        excluding_document_id=exclude_doc_id,
        product_template_id=doc_line.product_template_id,
    )
    if refused is not None:
        raise refused


async def order_line_remaining_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine,
    *,
    exclude_doc_id: UUID | None,
) -> Decimal | None:
    """What is left on the order line *doc_line* names, in the stock unit.

    ``None`` when it names none, or the orders module is off or does not know the
    line. *exclude_doc_id* is left out of what others took, so a session or a
    correction is not refused by its own expectation.
    """
    if doc_line.source_po_line_id is None:
        return None
    orders = await order_side_async(db, org_id)
    if orders is None:
        return None
    ordered = await orders.get_ordered_quantities_async(
        db, org_id, [doc_line.source_po_line_id]
    )
    limit = ordered.get(doc_line.source_po_line_id)
    if limit is None:
        return None
    others = await committed_by_others_async(
        db, org_id, exclude_doc_id, [doc_line.source_po_line_id]
    )
    return limit - others.get(doc_line.source_po_line_id, Decimal('0'))
