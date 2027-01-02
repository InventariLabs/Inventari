"""What warehouse documents have already spoken for on an order line.

The over-receipt rule (``_over_receipt``) names the documents that hold the rest
of a line, and the guard (``_po_receipt_guard``) weighs a receipt against them.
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
