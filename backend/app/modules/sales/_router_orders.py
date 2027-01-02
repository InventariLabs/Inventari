"""Orders: list, read, create, edit, confirm, end, reserve, pay, documents."""

from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Form, Query, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.cursor import decode_keyset_cursor, encode_keyset_cursor
from app.core.db_utils import LIST_COUNT_CAP
from app.core.file_import import analyze_import_file
from app.core.module_sdk import (
    EntityNotFoundError,
    ForbiddenException,
    KeysetPaginatedResponse,
    get_async_db,
    get_current_lang,
    get_current_user_context,
    get_error_message,
    map_service_errors,
    require_org,
)
from app.core.public_api import core_api
from app.core.upload_validation import read_capped_upload, read_import_file

from . import _queries, _workflow
from ._documents import order_pdf, send_order_email
from ._draft import draft_from
from ._import import import_orders
from ._journal import journal_order
from ._orders import (
    check_version,
    create_order,
    load_order,
    preview_order,
    touch,
    update_header,
)
from ._orders import last_rate as last_used_rate
from ._promises import add_promise, order_from_supplier, supply_for
from ._reading import read_order, scale_photo
from ._returns import return_goods
from ._view import order_out
from .models import SalesPayment
from .schemas import (
    ConfirmRequest,
    EndRequest,
    HandoverRequest,
    LineUpdate,
    MarkPaidRequest,
    MessageIn,
    OrderCreate,
    OrderDraft,
    OrderImportResult,
    OrderLineInput,
    OrderOut,
    OrderPreviewIn,
    OrderPreviewOut,
    OrderRow,
    OrderUpdate,
    PaymentCreate,
    PaymentOut,
    PromiseInput,
    PromiseRequest,
    ReserveRequest,
    SalesReturnRequest,
    SupplierOrderRequest,
    SupplyOut,
)


def may_plan_runs(user: UserContextDTO, choices: list[PromiseInput | None]) -> None:
    """Planning a run is production's write, whoever takes the order."""

    if any(
        choice is not None and choice.source_type == 'new_run' for choice in choices
    ) and not user.has_permission('maker:write'):
        lang = get_current_lang()
        raise ForbiddenException(
            get_error_message('insufficient_permissions', lang), lang=lang
        )


def _promise_routes(router: APIRouter) -> None:
    @router.get('/supply', response_model=SupplyOut)
    async def supply(
        product_template_id: UUID,
        dispatch_location_id: UUID | None = None,
        partner_id: UUID | None = None,
        wanted_on: date | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SupplyOut:
        """The shelf now and the dated runs and deliveries with goods to promise."""

        return await supply_for(
            db,
            org_id,
            product_template_id,
            dispatch_location_id,
            may_plan_runs=current_user.has_permission('maker:write'),
            partner_id=partner_id,
            wanted_on=wanted_on,
        )

    @router.post(
        '/orders/{order_id}/lines/{line_id}/supplier-order',
        response_model=OrderOut,
        status_code=201,
    )
    async def order_from_a_supplier(
        order_id: UUID,
        line_id: UUID,
        data: SupplierOrderRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        """A draft purchase order for what the line lacks, and the promise from it."""

        # Raising a purchase order is purchasing's write, whoever takes the order.
        if not current_user.has_permission('purchase_orders:write'):
            lang = get_current_lang()
            raise ForbiddenException(
                get_error_message('insufficient_permissions', lang), lang=lang
            )
        order = await load_order(db, org_id, order_id, for_update=True)
        check_version(order, data.version)
        line = next((ln for ln in order.lines if ln.id == line_id), None)
        if line is None:
            raise EntityNotFoundError('sales_order_line')
        await order_from_supplier(db, org_id, order, line, current_user)
        await journal_order(db, org_id, current_user.id, 'promise', order)
        return await order_out(db, org_id, order)

    @router.post(
        '/orders/{order_id}/lines/{line_id}/promises',
        response_model=OrderOut,
        status_code=201,
    )
    async def promise(
        order_id: UUID,
        line_id: UUID,
        data: PromiseRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        may_plan_runs(current_user, [data])
        order = await load_order(db, org_id, order_id, for_update=True)
        check_version(order, data.version)
        line = next((ln for ln in order.lines if ln.id == line_id), None)
        if line is None:
            raise EntityNotFoundError('sales_order_line')
        await add_promise(db, org_id, order, line, data, current_user)
        await journal_order(db, org_id, current_user.id, 'promise', order)
        return await order_out(db, org_id, order)

    @router.delete('/orders/{order_id}/promises/{promise_id}', response_model=OrderOut)
    async def withdraw_promise(
        order_id: UUID,
        promise_id: UUID,
        version: int | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await load_order(db, org_id, order_id, for_update=True)
        check_version(order, version)
        found = next((p for p in order.promises if p.id == promise_id), None)
        if found is None:
            raise EntityNotFoundError('sales_promise')
        order.promises.remove(found)
        touch(order)
        await db.flush()
        await journal_order(db, org_id, current_user.id, 'promise', order)
        return await order_out(db, org_id, order)


def register_order_routes(router: APIRouter) -> None:
    @router.get('/orders', response_model=KeysetPaginatedResponse[OrderRow])
    async def list_orders(
        status: str | None = Query(
            None, pattern='^(OFFER|AWAITING|CONFIRMED|CLOSED|CANCELLED)$'
        ),
        partner_id: UUID | None = None,
        late: bool = False,
        search: str | None = Query(None, max_length=100),
        q: str | None = Query(None, max_length=100),
        limit: int = Query(50, ge=1, le=200),
        cursor: str | None = None,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> KeysetPaginatedResponse[OrderRow]:
        today = await core_api.organizations.today_async(db, org_id)
        position = decode_keyset_cursor(cursor) if cursor else None
        # The screens send `search`; `q` is the route's older name for it.
        conditions = await _queries.order_filters(
            db,
            org_id,
            today,
            status=status,
            partner_id=partner_id,
            late=late,
            q=search if search is not None else q,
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
        may_plan_runs(current_user, [line.promise for line in data.lines])
        order = await create_order(
            db,
            org_id,
            current_user.id,
            data,
            origin='message' if data.from_message else 'typed',
        )
        if not data.as_offer:
            order = await _workflow.confirm_order(db, org_id, order.id, current_user.id)
            # The order's lines are numbered in the order they were sent.
            for line, sent in zip(list(order.lines), data.lines, strict=True):
                if sent.promise is not None:
                    await add_promise(
                        db,
                        org_id,
                        order,
                        line,
                        sent.promise,
                        current_user,
                        clamp=True,
                    )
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
        """The sheet's headers and a few rows, to choose which column is which."""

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

    @router.post('/orders/{order_id}/returns', response_model=OrderOut, status_code=201)
    async def return_from_order(
        order_id: UUID,
        data: SalesReturnRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        """Record that the customer sends goods back; the warehouse receives them."""

        order = await return_goods(db, org_id, order_id, data, current_user.id)
        await journal_order(db, org_id, current_user.id, 'return', order)
        return await order_out(db, org_id, order)

    for action in ('cancel', 'close', 'refuse'):
        _end_route(router, action)

    _draft_routes(router)
    _handover_route(router)
    _line_and_payment_routes(router)
    _promise_routes(router)
    _document_routes(router)


def _handover_route(router: APIRouter) -> None:
    @router.post('/orders/{order_id}/handover', response_model=OrderOut)
    async def handover(
        order_id: UUID,
        data: HandoverRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderOut:
        order = await _workflow.handover_order(
            db, org_id, order_id, current_user.id, data.version
        )
        await journal_order(db, org_id, current_user.id, 'handover', order)
        return await order_out(db, org_id, order)


#: What a photograph may weigh; a browser sends it scaled well below this.
_MAX_PHOTO_BYTES = 10 * 1024 * 1024


def _draft_routes(router: APIRouter) -> None:
    """Read or price an order that is not saved yet; none of these stores one."""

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

    @router.post('/orders/preview', response_model=OrderPreviewOut)
    async def preview(
        data: OrderPreviewIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> OrderPreviewOut:
        """What the typed lines would be saved with; no order is stored."""

        return await preview_order(db, org_id, data)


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
        may_plan_runs(current_user, [data.promise])
        order = await _workflow.add_line(
            db, org_id, order_id, data, version, current_user.id
        )
        if data.promise is not None and order.status == 'CONFIRMED':
            line = order.lines[-1]
            await add_promise(
                db, org_id, order, line, data.promise, current_user, clamp=True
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

    @router.post(
        '/orders/{order_id}/mark-paid', response_model=PaymentOut, status_code=201
    )
    async def mark_paid(
        order_id: UUID,
        data: MarkPaidRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SalesPayment:
        payment = await _workflow.mark_paid(
            db, org_id, order_id, data.version, current_user.id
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
