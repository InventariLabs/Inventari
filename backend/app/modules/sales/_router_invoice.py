"""Invoice records: read one, list those still to invoice, report what became of one.

An automation tool uses these routes with a key scoped to invoicing, so they stand
outside the router-wide order permissions. Reading takes ``sales:invoicing`` or
``sales:read``, reporting ``sales:invoicing`` or ``sales:write``; reopening, which lets
another number replace a recorded one, takes ``sales:write`` alone.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.cursor import decode_keyset_cursor, encode_keyset_cursor
from app.core.module_sdk import (
    KeysetPaginatedResponse,
    get_async_db,
    get_current_user_context,
    require_any_permission,
    require_org,
    require_permission,
)
from app.modules.warehouse.warehouse_api import warehouse_api

from . import _invoice
from ._journal import journal_order
from ._orders import load_order
from .models import SalesInvoiceRecord, SalesOrder
from .schemas import InvoiceOutcomeIn, InvoiceRecordOut

_READS = require_any_permission('sales:invoicing', 'sales:read')
_REPORTS = require_any_permission('sales:invoicing', 'sales:write')


async def _lock_order(db: AsyncSession, org_id: UUID, record_id: UUID) -> SalesOrder:
    """Lock the record's order, before the record: the order a completed WZ takes."""

    record = await _invoice.load_record(db, org_id, record_id)
    return await load_order(db, org_id, record.order_id, for_update=True)


async def _follow_returns(
    db: AsyncSession, order: SalesOrder, record: SalesInvoiceRecord
) -> None:
    """A record that came back from an invoicing program catches up with its returns."""

    if record.state not in _invoice.FOLLOWS_RETURNS:
        return
    rows = await warehouse_api.list_document_lines_async(
        db, order.organization_id, [link.document_id for link in order.documents]
    )
    await _invoice.follow_returns(db, order, rows)


async def _journal(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    act: str,
    record: SalesInvoiceRecord,
) -> None:
    order = await load_order(db, org_id, record.order_id)
    await journal_order(
        db,
        org_id,
        user_id,
        act,
        order,
        shipment=record.data['shipment'],
        invoice_state=record.state,
        invoice_number=record.invoice_number,
    )


def register_invoice_routes(router: APIRouter) -> None:
    @router.get(
        '/invoice-records',
        response_model=KeysetPaginatedResponse[InvoiceRecordOut],
        dependencies=[_READS],
    )
    async def list_records(
        limit: int = Query(50, ge=1, le=200),
        cursor: str | None = None,
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> KeysetPaginatedResponse[InvoiceRecordOut]:
        """The records still to invoice: ready, or failed with a retry that may help."""

        position = decode_keyset_cursor(cursor) if cursor else None
        rows, total = await _invoice.list_to_invoice(
            db,
            org_id,
            limit=limit + 1,
            after=position,
            known_total=position.total if position else None,
        )
        served = position.offset if position else 0
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            next_cursor = encode_keyset_cursor(
                page[-1].created_at, page[-1].id, total=total, offset=served + len(page)
            )
        return KeysetPaginatedResponse.from_keyset(
            items=[_invoice.record_out(row) for row in page],
            offset=served,
            limit=limit,
            total=total,
            next_cursor=next_cursor,
        )

    @router.get(
        '/invoice-records/{record_id}',
        response_model=InvoiceRecordOut,
        dependencies=[_READS],
    )
    async def read_record(
        record_id: UUID,
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> InvoiceRecordOut:
        return _invoice.record_out(await _invoice.load_record(db, org_id, record_id))

    @router.get(
        '/invoice-records/{record_id}/csv',
        response_class=Response,
        dependencies=[_READS],
    )
    async def record_csv(
        record_id: UUID,
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> Response:
        out = _invoice.record_out(await _invoice.load_record(db, org_id, record_id))
        name = out.record.shipment or out.record.order_number
        return Response(
            _invoice.record_csv(out.record),
            media_type='text/csv; charset=utf-8',
            headers={
                'Content-Disposition': f'attachment; filename="{name.replace("/", "-")}.csv"'
            },
        )

    @router.post(
        '/invoice-records/{record_id}/outcome',
        response_model=InvoiceRecordOut,
        dependencies=[_REPORTS],
    )
    async def report(
        record_id: UUID,
        data: InvoiceOutcomeIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> InvoiceRecordOut:
        order = await _lock_order(db, org_id, record_id)
        record, changed = await _invoice.report_outcome(db, org_id, record_id, data)
        if changed:
            await _follow_returns(db, order, record)
            await _journal(db, org_id, current_user.id, 'invoice_outcome', record)
        return _invoice.record_out(record)

    @router.post(
        '/invoice-records/{record_id}/reopen',
        response_model=InvoiceRecordOut,
        dependencies=[require_permission('sales:write')],
    )
    async def reopen(
        record_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> InvoiceRecordOut:
        order = await _lock_order(db, org_id, record_id)
        record, changed = await _invoice.reopen(db, org_id, record_id)
        if changed:
            await _follow_returns(db, order, record)
            await _journal(db, org_id, current_user.id, 'invoice_reopen', record)
        return _invoice.record_out(record)
