"""Orders: list, read, create, edit, confirm, end, reserve, pay, invoice data, documents."""

from __future__ import annotations

import json
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Form, Query, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.cursor import decode_keyset_cursor, encode_keyset_cursor
from app.core.db_utils import LIST_COUNT_CAP
from app.core.file_import import analyze_import_file
from app.core.module_sdk import (
    KeysetPaginatedResponse,
    get_async_db,
    get_current_user_context,
    map_service_errors,
    require_org,
)
from app.core.public_api import core_api
from app.core.upload_validation import read_capped_upload, read_import_file

from . import _queries, _workflow
from ._documents import order_pdf, send_order_email
from ._draft import draft_from
from ._import import import_orders
from ._invoice import invoice_csv, invoice_data
from ._journal import journal_order
from ._orders import create_order, load_order, update_header
from ._orders import last_rate as last_used_rate
from ._reading import read_order, scale_photo
from ._view import order_out
from .models import SalesPayment
from .schemas import (
    ConfirmRequest,
    EndRequest,
    InvoiceDataOut,
    LineUpdate,
    MessageIn,
    OrderCreate,
    OrderDraft,
    OrderImportResult,
    OrderLineInput,
    OrderOut,
    OrderRow,
    OrderUpdate,
    PaymentCreate,
    PaymentOut,
    ReserveRequest,
)


def register_order_routes(router: APIRouter) -> None:
    @router.get('/orders', response_model=KeysetPaginatedResponse[OrderRow])
    async def list_orders(
        status: str | None = Query(
            None, pattern='^(OFFER|AWAITING|CONFIRMED|CLOSED|CANCELLED)$'
        ),
        partner_id: UUID | None = None,
        late: bool = False,
        q: str | None = Query(None, max_length=100),
        limit: int = Query(50, ge=1, le=200),
        cursor: str | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> KeysetPaginatedResponse[OrderRow]:
        today = await core_api.organizations.today_async(db, org_id)
        position = decode_keyset_cursor(cursor) if cursor else None
        conditions = _queries.order_filters(
            org_id, today, status=status, partner_id=partner_id, late=late, q=q
        )
        orders, total = await _queries.list_orders(
            db,
            conditions=conditions,
            limit=limit + 1,
            after=position,
            known_total=position.total if position else None,
        )
        served = position.offset if position else 0
        page = orders[:limit]
        next_cursor = None
        if len(orders) > limit:
            last = page[-1]
            next_cursor = encode_keyset_cursor(
                last.created_at, last.id, total=total, offset=served + len(page)
            )
        return KeysetPaginatedResponse.from_keyset(
            items=await _queries.rows_for(db, org_id, page),
            offset=served,
            limit=limit,
            total=min(total, LIST_COUNT_CAP) if total > LIST_COUNT_CAP else total,
            next_cursor=next_cursor,
        )

    @router.post('/orders', response_model=OrderOut, status_code=201)
    async def create(
        data: OrderCreate,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await create_order(
            db,
            org_id,
            current_user.id,
            data,
            origin='message' if data.from_message else 'typed',
        )
        if not data.as_offer:
            order = await _workflow.confirm_order(db, org_id, order.id, current_user.id)
        await journal_order(
            db,
            org_id,
            current_user.id,
            'create',
            order,
            origin=order.origin,
            confirmed=not data.as_offer,
        )
        return await order_out(db, org_id, order)

    @router.get('/orders/{order_id}', response_model=OrderOut)
    async def read(
        order_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        return await order_out(db, org_id, await load_order(db, org_id, order_id))

    @router.patch('/orders/{order_id}', response_model=OrderOut)
    async def update(
        order_id: UUID,
        data: OrderUpdate,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await update_header(
            db,
            org_id,
            order_id,
            data,
            set(data.model_fields_set) - {'version', 'keep_terms'},
        )
        await journal_order(
            db,
            org_id,
            current_user.id,
            'edit',
            order,
            fields=','.join(sorted(data.model_fields_set - {'version', 'keep_terms'})),
        )
        return await order_out(db, org_id, order)

    @router.post('/orders/import/analyze')
    async def analyze_import(
        file: UploadFile,
        current_user: UserContextDTO = Depends(get_current_user_context),
    ) -> dict[str, object]:
        """The sheet's headers and a few rows, for the person to say which column is which."""

        content = await read_import_file(file)
        return dict(await analyze_import_file(content, file.filename or ''))

    @router.post('/orders/import', response_model=OrderImportResult)
    async def import_sheet(
        file: UploadFile,
        mapping: str = Form(default='{}'),
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderImportResult:
        """Orders from a sheet: each waits for the seller, and the answer comes once."""

        content = await read_import_file(file)
        return await import_orders(
            db,
            org_id,
            current_user.id,
            content,
            file.filename or '',
            json.loads(mapping or '{}'),
        )

    @router.post('/orders/{order_id}/confirm', response_model=OrderOut)
    async def confirm(
        order_id: UUID,
        data: ConfirmRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.confirm_order(
            db,
            org_id,
            order_id,
            current_user.id,
            version=data.version,
            valid_until=data.valid_until,
        )
        await journal_order(db, org_id, current_user.id, 'confirm', order)
        return await order_out(db, org_id, order)

    @router.post('/orders/{order_id}/reserve', response_model=OrderOut)
    async def reserve(
        order_id: UUID,
        data: ReserveRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.reserve_now(
            db, org_id, order_id, current_user.id, data.version
        )
        await journal_order(db, org_id, current_user.id, 'reserve', order)
        return await order_out(db, org_id, order)

    for action in ('cancel', 'close', 'refuse'):
        _end_route(router, action)

    _draft_routes(router)
    _line_and_payment_routes(router)
    _document_routes(router)


#: What a photograph may weigh; a browser sends it scaled well below this.
_MAX_PHOTO_BYTES = 10 * 1024 * 1024


def _draft_routes(router: APIRouter) -> None:
    """Read an order for the person to check; neither route saves anything."""

    @router.post('/orders/draft/text', response_model=OrderDraft)
    @map_service_errors
    async def draft_from_text(
        data: MessageIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderDraft:
        reading = await read_order(db, org_id, current_user.id, message=data.text)
        return await draft_from(db, org_id, reading)

    @router.post('/orders/draft/photo', response_model=OrderDraft)
    @map_service_errors
    async def draft_from_photo(
        file: UploadFile,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderDraft:
        content = await read_capped_upload(file, limit=_MAX_PHOTO_BYTES)
        reading = await read_order(
            db, org_id, current_user.id, photo=scale_photo(content)
        )
        return await draft_from(db, org_id, reading)


def _line_and_payment_routes(router: APIRouter) -> None:
    @router.post('/orders/{order_id}/lines', response_model=OrderOut, status_code=201)
    async def add_line(
        order_id: UUID,
        data: OrderLineInput,
        version: int | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.add_line(
            db, org_id, order_id, data, version, current_user.id
        )
        await journal_order(db, org_id, current_user.id, 'add_line', order)
        return await order_out(db, org_id, order)

    @router.patch('/orders/{order_id}/lines/{line_id}', response_model=OrderOut)
    async def update_line(
        order_id: UUID,
        line_id: UUID,
        data: LineUpdate,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.update_line(
            db,
            org_id,
            order_id,
            line_id,
            data,
            set(data.model_fields_set) - {'version'},
            current_user.id,
        )
        await journal_order(
            db,
            org_id,
            current_user.id,
            'edit_line',
            order,
            fields=','.join(sorted(data.model_fields_set - {'version'})),
        )
        return await order_out(db, org_id, order)

    @router.delete('/orders/{order_id}/lines/{line_id}', response_model=OrderOut)
    async def remove_line(
        order_id: UUID,
        line_id: UUID,
        version: int | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.remove_line(
            db, org_id, order_id, line_id, version, current_user.id
        )
        await journal_order(db, org_id, current_user.id, 'remove_line', order)
        return await order_out(db, org_id, order)

    @router.post(
        '/orders/{order_id}/payments', response_model=PaymentOut, status_code=201
    )
    async def add_payment(
        order_id: UUID,
        data: PaymentCreate,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SalesPayment:
        payment = await _workflow.add_payment(
            db, org_id, order_id, data, current_user.id
        )
        order = await load_order(db, org_id, order_id)
        await journal_order(
            db, org_id, current_user.id, 'payment', order, amount=payment.amount
        )
        return payment

    @router.get(
        '/orders/{order_id}/payments',
        response_model=KeysetPaginatedResponse[PaymentOut],
    )
    async def list_payments(
        order_id: UUID,
        limit: int = Query(50, ge=1, le=200),
        cursor: str | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> KeysetPaginatedResponse[PaymentOut]:
        position = decode_keyset_cursor(cursor) if cursor else None
        rows, total = await _queries.list_payments(
            db,
            org_id,
            order_id,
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
            items=[PaymentOut.model_validate(p) for p in page],
            offset=served,
            limit=limit,
            total=total,
            next_cursor=next_cursor,
        )


def _document_routes(router: APIRouter) -> None:
    @router.get('/orders/{order_id}/invoice-data', response_model=InvoiceDataOut)
    async def get_invoice_data(
        order_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> InvoiceDataOut:
        return await invoice_data(db, org_id, await load_order(db, org_id, order_id))

    @router.get('/orders/{order_id}/invoice-data.csv', response_class=Response)
    async def get_invoice_csv(
        order_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> Response:
        order = await load_order(db, org_id, order_id)
        data = await invoice_data(db, org_id, order)
        return Response(
            invoice_csv(data),
            media_type='text/csv; charset=utf-8',
            headers={
                'Content-Disposition': f'attachment; filename="{order.number.replace("/", "-")}.csv"'
            },
        )

    @router.get('/orders/{order_id}/pdf', response_class=Response)
    async def get_pdf(
        order_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> Response:
        order = await load_order(db, org_id, order_id)
        pdf = await order_pdf(db, org_id, order)
        return Response(
            pdf,
            media_type='application/pdf',
            headers={
                'Content-Disposition': f'inline; filename="{order.number.replace("/", "-")}.pdf"'
            },
        )

    @router.post('/orders/{order_id}/send', status_code=204)
    async def send(
        order_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        order = await load_order(db, org_id, order_id)
        await send_order_email(db, org_id, order)
        await journal_order(db, org_id, current_user.id, 'send', order)

    @router.get('/rate')
    async def last_rate(
        currency: str = Query(min_length=3, max_length=3),
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> dict[str, Decimal | None]:
        return {'exchange_rate': await last_used_rate(db, org_id, currency)}


def _end_route(router: APIRouter, action: str) -> None:
    @router.post(
        f'/orders/{{order_id}}/{action}',
        response_model=OrderOut,
        name=f'{action}_order',
    )
    async def end(
        order_id: UUID,
        data: EndRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.end_order(
            db,
            org_id,
            order_id,
            current_user.id,
            reason=data.reason,
            version=data.version,
            close=action == 'close',
            refusal=action == 'refuse',
        )
        await journal_order(
            db, org_id, current_user.id, action, order, reason=data.reason
        )
        return await order_out(db, org_id, order)
