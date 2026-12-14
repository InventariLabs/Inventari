"""Goods a customer sends back, recorded from the order they were shipped on.

The return is the warehouse's (``warehouse_api``): it waits there until the goods come in,
and the order reads it back then, as it reads its WZs.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import EntityNotFoundError, ServiceRejectionError
from app.modules.warehouse.schemas import DocumentLineStateDTO
from app.modules.warehouse.warehouse_api import warehouse_api

from ._orders import MODULE, check_version, load_order, touch
from .models import SalesOrder, SalesOrderDocument, SalesOrderLine
from .schemas import SalesReturnRequest

ZERO = Decimal('0')


def _on_their_way(rows: list[DocumentLineStateDTO]) -> dict[UUID, Decimal]:
    """Per dispatched line, what returns not cancelled already give back."""

    taken: dict[UUID, Decimal] = {}
    for row in rows:
        if row.returns_line_id is None or row.document_status == 'CANCELLED':
            continue
        quantity = (
            row.done_quantity
            if row.document_status == 'COMPLETED'
            else row.expected_quantity
        )
        taken[row.returns_line_id] = taken.get(row.returns_line_id, ZERO) + quantity
    return taken


def _from_the_dispatches(
    line: SalesOrderLine,
    quantity: Decimal,
    rows: list[DocumentLineStateDTO],
    taken: dict[UUID, Decimal],
) -> list[tuple[UUID, UUID, Decimal]]:
    """``(document, line, quantity)`` to give back, from the latest shipment first."""

    shipped = sorted(
        (
            row
            for row in rows
            if row.returns_line_id is None
            and row.document_status == 'COMPLETED'
            and row.document_completed_at is not None
            and str((row.meta_data.get(MODULE) or {}).get('order_line_id'))
            == str(line.id)
        ),
        key=lambda row: (row.document_completed_at, row.line_number),
        reverse=True,
    )
    parts: list[tuple[UUID, UUID, Decimal]] = []
    wanted = quantity
    for row in shipped:
        give = min(row.done_quantity - taken.get(row.id, ZERO), wanted)
        if give > ZERO:
            parts.append((row.document_id, row.id, give))
            wanted -= give
    if wanted > ZERO:
        raise ServiceRejectionError(
            'sales_return_over_shipped',
            line=line.name,
            quantity=f'{(quantity - wanted).normalize():f}',
        )
    return parts


async def return_goods(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    data: SalesReturnRequest,
    user_id: UUID,
) -> SalesOrder:
    """One return per WZ the goods left on; the order's figures move when it completes."""

    order = await load_order(db, org_id, order_id, for_update=True)
    check_version(order, data.version)
    rows = await warehouse_api.list_document_lines_async(
        db, org_id, [link.document_id for link in order.documents]
    )
    taken = _on_their_way(rows)
    lines = {line.id: line for line in order.lines}
    wanted: dict[UUID, Decimal] = {}
    for asked in data.lines:
        wanted[asked.line_id] = wanted.get(asked.line_id, ZERO) + asked.quantity
    by_document: dict[UUID, dict[UUID, Decimal]] = {}
    for line_id, quantity in wanted.items():
        line = lines.get(line_id)
        if line is None:
            raise EntityNotFoundError('sales_order_line')
        for document_id, row_id, give in _from_the_dispatches(
            line, quantity, rows, taken
        ):
            by_document.setdefault(document_id, {})[row_id] = give
    for document_id, quantities in by_document.items():
        returned = await warehouse_api.create_customer_return_async(
            db,
            org_id,
            document_id,
            quantities,
            user_id,
            reason_code=data.reason_code.value,
            notes=data.notes,
        )
        order.documents.append(SalesOrderDocument(document_id=returned.id))
    touch(order)
    await db.flush()
    return order
