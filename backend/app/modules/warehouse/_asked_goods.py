"""A request's products: what was asked for beside what the warehouse issued.

The lines of the document are the warehouse's to rewrite or drop, so both are
kept on the document itself (``Document.asked_lines``), by product and in the
product's unit.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._types import AskedLine
from .models import Document

_ZERO = Decimal('0')


async def asked_lines_async(
    db: AsyncSession, org_id: UUID, asked: Mapping[UUID, Decimal]
) -> list[AskedLine]:
    """What ``Document.asked_lines`` keeps of a request for *asked*."""
    named = await core_api.product_templates.names_and_units_async(db, org_id, asked)
    lines: list[AskedLine] = []
    for product, quantity in asked.items():
        name, symbol = named.get(product, ('', None))
        lines.append(
            {
                'product_template_id': str(product),
                'name': name,
                'quantity': str(quantity),
                'uom_symbol': symbol,
            }
        )
    return lines


async def with_issued_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> list[AskedLine] | None:
    """``doc.asked_lines`` with what the executed lines hand over of each.

    A product nobody asked for is added as asked for zero times. None on a
    document that keeps no such record.
    """
    if doc.asked_lines is None:
        return None
    issued: dict[UUID, Decimal] = {}
    for line in doc.lines:
        product = line.product_template_id
        if product is None and line.item_id is not None:
            item = await core_api.items.get_async(db, org_id, line.item_id)
            product = item.template_id if item is not None else None
        if product is None or not line.done_quantity:
            continue
        issued[product] = issued.get(
            product, _ZERO
        ) + await core_api.uoms.to_stock_uom_async(
            db, org_id, product, line.done_quantity, line.uom_id
        )
    asked = {UUID(kept['product_template_id']) for kept in doc.asked_lines}
    added = {product: _ZERO for product in issued if product not in asked}
    return [
        {
            **kept,
            'issued_quantity': str(
                issued.get(UUID(kept['product_template_id']), _ZERO)
            ),
        }
        for kept in [*doc.asked_lines, *await asked_lines_async(db, org_id, added)]
    ]
