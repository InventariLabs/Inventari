"""What happens to an order after it is saved: confirming, ending, editing, paying.

Each change takes the order's row lock first, so two confirmations at once leave one WZ and
one event, and a change made while a WZ is being picked or packed is refused with the reason.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.events import (
    SalesOrderCancelledPayload,
    SalesOrderConfirmedPayload,
)
from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    acting_for,
)
from app.core.public_api import core_api
from app.modules.warehouse.schemas import DocumentLineCreate, DocumentLineStateDTO
from app.modules.warehouse.warehouse_api import (
    DocumentChangeRefusedError,
    warehouse_api,
)

from ._documents import mail_confirmation, mail_refusal
from ._invoice import write_services_record
from ._orders import (
    MODULE,
    PLAN_STATUSES,
    build_line,
    check_version,
    load_order,
    next_line_number,
    refuse_unless,
    touch,
)
from ._pricing import apply_money, discounted_unit_price
from ._promises import release_promises, trim_promises
from ._reserve import line_meta, read_documents, recompute, release_all, reserve
from ._state import order_money, shipping_state
from ._status_labels import order_status_label
from .events import SalesEvent
from .models import SalesOrder, SalesOrderDocument, SalesOrderLine, SalesPayment
from .schemas import PAYMENT_METHODS, LineUpdate, OrderLineInput, PaymentCreate

ZERO = Decimal('0')


async def _emit(
    db: AsyncSession, event: SalesEvent, order: SalesOrder, **extra: str
) -> None:
    payload = (
        SalesOrderConfirmedPayload(
            organization_id=str(order.organization_id),
            order_id=str(order.id),
            order_number=order.number,
        )
        if event == SalesEvent.ORDER_CONFIRMED
        else SalesOrderCancelledPayload(
            organization_id=str(order.organization_id),
            order_id=str(order.id),
            order_number=order.number,
            ended_by=extra.get('ended_by', 'seller'),
        )
    )
    # As Sales, whoever called: another module's request may withdraw an order.
    with acting_for('sales'):
        await core_api.events.emit_transactional_async(db, event, payload)


async def emit_confirmed(db: AsyncSession, order: SalesOrder) -> None:
    """Announce an order that became confirmed, in the transaction that confirmed it."""

    await _emit(db, SalesEvent.ORDER_CONFIRMED, order)


async def confirm_order(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    user_id: UUID,
    *,
    version: int | None = None,
    valid_until: date | None = None,
) -> SalesOrder:
    """Check what the WZ would refuse, hold the goods through a WZ, then confirm.

    Idempotent under the lock: a second confirmation waits, finds the order confirmed
    and changes nothing, so one WZ and one event result.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    if order.status == 'CONFIRMED':
        return order
    refuse_unless(order, 'OFFER', 'AWAITING')
    check_version(order, version)
    was_waiting = order.status == 'AWAITING'
    today = await core_api.organizations.today_async(db, org_id)

    if (
        order.status == 'OFFER'
        and order.valid_until is not None
        and order.valid_until < today
    ):
        if valid_until is None or valid_until < today:
            raise ServiceRejectionError(
                'sales_offer_expired', date=order.valid_until.isoformat()
            )
        order.valid_until = valid_until
    if order.partner_id is None:
        raise ServiceRejectionError('sales_customer_required')
    if order.currency and order.exchange_rate is None:
        org = await core_api.organizations.get_async(db, org_id)
        if org is None or order.currency != org.currency:
            raise ServiceRejectionError(
                'sales_currency_rate_required', currency=order.currency
            )
    if not order.lines:
        raise ServiceRejectionError('sales_lines_required')
    for line in order.lines:
        if line.list_price is None:
            raise ServiceRejectionError('sales_price_missing', line=line.name)
    missing = await warehouse_api.partner_lacks_required_tax_id_async(
        db, org_id, order.partner_id
    )
    if missing is not None and any(line.is_stock for line in order.lines):
        raise ServiceRejectionError('sales_tax_id_required', name=missing)

    await reserve(db, org_id, order, user_id)
    order.status = 'CONFIRMED'
    order.confirmed_at = datetime.now(UTC)
    touch(order)
    await db.flush()
    await emit_confirmed(db, order)
    if was_waiting and order.asked:
        await mail_confirmation(db, org_id, order)
    return order


async def reserve_now(
    db: AsyncSession, org_id: UUID, order_id: UUID, user_id: UUID, version: int | None
) -> SalesOrder:
    """Hold what has arrived for the lines that waited; refused on an order not open."""

    order = await load_order(db, org_id, order_id, for_update=True)
    refuse_unless(order, 'CONFIRMED')
    check_version(order, version)
    today = await core_api.organizations.today_async(db, org_id)
    if shipping_state(order, today) == 'shipped':
        raise ServiceRejectionError('sales_state_forbids', status='shipped')
    outcome = await reserve(db, org_id, order, user_id)
    if outcome.waiting_for_draft:
        raise ServiceRejectionError('sales_issue_sent_back')
    if outcome.waiting_for_approval:
        raise ServiceRejectionError('sales_issue_waiting_approval')
    if outcome.lines == 0:
        raise ServiceRejectionError('sales_nothing_to_reserve')
    trim_promises(order)
    await db.flush()
    return order


async def handover_order(
    db: AsyncSession, org_id: UUID, order_id: UUID, user_id: UUID, version: int | None
) -> SalesOrder:
    """Hand over what is on the shelf for the order, completing its WZs as held.

    Goods not yet held are reserved first, so an order whose cakes arrived on
    the shelf is handed over in one press; whatever is still missing stays
    owed. A WZ back in draft or waiting for approval refuses first, the way
    reserving does. Returns the order read back with what shipped.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    refuse_unless(order, 'CONFIRMED')
    check_version(order, version)
    today = await core_api.organizations.today_async(db, org_id)
    if shipping_state(order, today) == 'shipped':
        raise ServiceRejectionError('sales_state_forbids', status='shipped')
    outcome = await reserve(db, org_id, order, user_id)
    if outcome.waiting_for_draft:
        raise ServiceRejectionError('sales_issue_sent_back')
    if outcome.waiting_for_approval:
        raise ServiceRejectionError('sales_issue_waiting_approval')
    open_docs = [
        doc
        for doc in await read_documents(db, org_id, order)
        if doc.status == 'CONFIRMED' and not doc.brings_back
    ]
    if not open_docs:
        raise ServiceRejectionError('sales_nothing_to_hand_over')
    for doc in open_docs:
        try:
            await warehouse_api.complete_document_async(
                db, org_id, doc.document_id, MODULE, user_id
            )
        except DocumentChangeRefusedError as exc:
            raise ServiceRejectionError(
                'sales_line_in_warehouse', why=exc.reason
            ) from exc
    await recompute(db, org_id, order)
    trim_promises(order)
    touch(order)
    await db.flush()
    return order


async def end_order(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    user_id: UUID,
    *,
    close: bool = False,
    ended_by: str = 'seller',
    reason: str | None = None,
    version: int | None = None,
    refusal: bool = False,
) -> SalesOrder:
    """Cancel the order's unshipped rest, or close it with what is left unshipped.

    Closing is an explicit act (a partial shipment never closes an order); cancelling
    ends everything not yet shipped. A refusal of an order waiting for confirmation
    keeps its reason, and the order keeps who ended it. Ending a waiting order the
    customer sent is a refusal whichever way it is asked, and the customer is told.
    The state is checked before the version, so a person who lost to the customer's
    withdrawal reads what happened.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    if order.status == 'AWAITING' and order.asked and not close:
        refusal = True
    if refusal:
        refuse_unless(order, 'AWAITING')
        if not reason:
            raise ServiceRejectionError('sales_refusal_needs_reason')
    elif close:
        refuse_unless(order, 'CONFIRMED')
    else:
        refuse_unless(order, 'OFFER', 'AWAITING', 'CONFIRMED')
    check_version(order, version)
    await release_all(db, org_id, order, user_id)
    release_promises(order)
    order.status = 'CLOSED' if close else 'CANCELLED'
    order.ended_by = ended_by
    order.ended_reason = reason
    order.ended_at = datetime.now(UTC)
    order.ended_by_user = user_id
    touch(order)
    await db.flush()
    await write_services_record(db, order)
    await _emit(db, SalesEvent.ORDER_CANCELLED, order, ended_by=ended_by)
    if refusal and order.asked:
        await mail_refusal(db, org_id, order)
    return order


async def withdraw_order(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    reason: str | None = None,
    *,
    partner_id: UUID | None = None,
) -> SalesOrder:
    """The customer takes back an order the seller has not confirmed yet.

    Nothing is held for such an order, so there is nothing to release; the order
    keeps that it was the customer who ended it.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    if partner_id is not None and order.partner_id != partner_id:
        raise EntityNotFoundError('sales_order')
    refuse_unless(order, 'AWAITING')
    order.status = 'CANCELLED'
    order.ended_by = 'customer'
    order.ended_reason = reason
    order.ended_at = datetime.now(UTC)
    touch(order)
    await db.flush()
    await _emit(db, SalesEvent.ORDER_CANCELLED, order, ended_by='customer')
    return order


async def add_line(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    data: OrderLineInput,
    version: int | None,
    user_id: UUID,
) -> SalesOrder:
    order = await load_order(db, org_id, order_id, for_update=True)
    refuse_unless(order, 'OFFER', 'AWAITING', 'CONFIRMED')
    check_version(order, version)
    today = await core_api.organizations.today_async(db, org_id)
    if shipping_state(order, today) == 'shipped':
        raise ServiceRejectionError('sales_state_forbids', status='shipped')
    line = await build_line(db, org_id, order, data, next_line_number(order))
    order.lines.append(line)
    touch(order)
    await db.flush()
    if order.status == 'CONFIRMED' and line.is_stock:
        await reserve(db, org_id, order, user_id, only={line.id})
    return order


async def _hold_rows(
    db: AsyncSession, org_id: UUID, order: SalesOrder, line_id: UUID
) -> list[DocumentLineStateDTO]:
    document_ids = [link.document_id for link in order.documents]
    rows = await warehouse_api.list_document_lines_async(db, org_id, document_ids)
    return [
        row
        for row in rows
        if row.document_status in {'DRAFT', 'CONFIRMED', 'PENDING_APPROVAL'}
        and row.returns_line_id is None
        and str((row.meta_data.get(MODULE) or {}).get('order_line_id')) == str(line_id)
    ]


async def _change_warehouse(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line_name: str,
    user_id: UUID,
    document_id: UUID,
    *,
    quantities: Mapping[UUID, Decimal] | None = None,
    remove: Iterable[UUID] = (),
    add: Sequence[DocumentLineCreate] = (),
) -> None:
    """Change the lines of one of the order's WZs; a refusal names the line and why."""

    try:
        await warehouse_api.change_document_lines_async(
            db,
            org_id,
            document_id,
            MODULE,
            user_id,
            quantities=quantities,
            remove=remove,
            add=add,
        )
    except DocumentChangeRefusedError as exc:
        raise ServiceRejectionError('sales_line_in_warehouse', why=exc.reason) from exc


def _refuse_sent_back(
    rows: list[DocumentLineStateDTO], *, lowering: bool = False, repricing: bool = False
) -> None:
    """Refuse a change to goods held by the order's own WZ back in draft."""

    if not (lowering or repricing):
        return
    if any(row.document_status == 'DRAFT' for row in rows):
        raise ServiceRejectionError('sales_issue_sent_back')


async def update_line(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    line_id: UUID,
    data: LineUpdate,
    sent: set[str],
    user_id: UUID,
) -> SalesOrder:
    """Change only what is sent. Once any of a line has shipped, its price, discount and
    tax rate are fixed and its quantity never goes below what shipped."""

    order = await load_order(db, org_id, order_id, for_update=True)
    refuse_unless(order, 'OFFER', 'AWAITING', 'CONFIRMED')
    check_version(order, data.version)
    line = next((ln for ln in order.lines if ln.id == line_id), None)
    if line is None:
        raise EntityNotFoundError('sales_order_line')
    priced = bool(sent & {'unit_price', 'discount_percent', 'tax_rate'})
    if line.quantity_delivered > ZERO and (
        priced
        or (data.quantity is not None and data.quantity < line.quantity_delivered)
    ):
        raise ServiceRejectionError('sales_line_shipped', line=line.name)

    confirmed = order.status == 'CONFIRMED'
    rows: list[DocumentLineStateDTO] = []
    before_hold = line.quantity_reserved
    if confirmed and line.is_stock:
        rows = await _hold_rows(db, org_id, order, line.id)
        # The stored quantity is not current while the WZ is a draft or has
        # just been resubmitted; the documents are what can still ship.
        before_hold = sum((row.expected_quantity for row in rows), ZERO)
    new_quantity = (
        data.quantity if 'quantity' in sent and data.quantity else line.quantity
    )
    if confirmed and line.is_stock and before_hold > ZERO:
        desired = new_quantity - line.quantity_delivered
        _refuse_sent_back(rows, lowering=desired < before_hold, repricing=priced)
        if desired < before_hold:
            await _lower_hold(
                db, org_id, order, line.name, user_id, rows, before_hold - desired
            )
            # The hold took rows off the WZ; the ones that stayed need the new price.
            rows = await _hold_rows(db, org_id, order, line.id) if priced else []
        if priced and rows:
            await _rewrite_price(db, org_id, order, line, data, sent, user_id, rows)

    if 'quantity' in sent and data.quantity is not None:
        line.quantity = data.quantity
    for field in ('promised_date', 'note', 'name'):
        if field in sent:
            setattr(line, field, getattr(data, field))
    if 'discount_percent' in sent and data.discount_percent is not None:
        line.discount_percent = data.discount_percent
    if 'tax_rate' in sent:
        line.tax_rate = data.tax_rate
    if 'unit_price' in sent and data.unit_price is not None:
        line.list_price, line.price_source, line.price_source_name = (
            data.unit_price,
            'typed',
            None,
        )
    apply_money(line)
    touch(order)
    await db.flush()
    if confirmed:
        await recompute(db, org_id, order)
        wanted = line.quantity - line.quantity_delivered
        if (
            line.is_stock
            and before_hold > ZERO
            and wanted > max(before_hold, line.quantity_reserved)
        ):
            await reserve(db, org_id, order, user_id, only={line.id})
        trim_promises(order)
        await db.flush()
    return order


async def _lower_hold(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    name: str,
    user_id: UUID,
    rows: list[DocumentLineStateDTO],
    excess: Decimal,
) -> None:
    """Release `excess` from the line's WZ lines, newest first."""

    quantities: dict[UUID, dict[UUID, Decimal]] = {}
    removals: dict[UUID, list[UUID]] = {}
    for row in reversed(rows):
        if excess <= ZERO:
            break
        take = min(row.expected_quantity, excess)
        if take >= row.expected_quantity:
            removals.setdefault(row.document_id, []).append(row.id)
        else:
            quantities.setdefault(row.document_id, {})[row.id] = (
                row.expected_quantity - take
            )
        excess -= take
    for document_id in {*quantities, *removals}:
        await _change_warehouse(
            db,
            org_id,
            order,
            name,
            user_id,
            document_id,
            quantities=quantities.get(document_id),
            remove=removals.get(document_id, ()),
        )


async def _rewrite_price(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    data: LineUpdate,
    sent: set[str],
    user_id: UUID,
    rows: list[DocumentLineStateDTO],
) -> None:
    """A changed price reaches the WZ by taking the line off and putting it back, in one change."""

    list_price = (
        data.unit_price
        if 'unit_price' in sent and data.unit_price is not None
        else line.list_price
    )
    discount = (
        data.discount_percent
        if 'discount_percent' in sent and data.discount_percent is not None
        else line.discount_percent
    )
    rate = data.tax_rate if 'tax_rate' in sent else line.tax_rate
    if list_price is None:
        raise ServiceRejectionError('sales_price_missing', line=line.name)
    unit_price = discounted_unit_price(list_price, discount)
    by_document: dict[UUID, list[DocumentLineStateDTO]] = {}
    for row in rows:
        by_document.setdefault(row.document_id, []).append(row)
    for document_id, doc_rows in by_document.items():
        await _change_warehouse(
            db,
            org_id,
            order,
            line.name,
            user_id,
            document_id,
            remove=[row.id for row in doc_rows],
            add=[
                DocumentLineCreate(
                    item_id=row.item_id,
                    product_template_id=row.product_template_id,
                    name=line.name,
                    expected_quantity=row.expected_quantity,
                    uom_id=line.uom_id,
                    unit_price=unit_price,
                    tax_rate=rate,
                    meta_data={**row.meta_data, **line_meta(line)},
                )
                for row in doc_rows
            ],
        )


async def remove_line(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    line_id: UUID,
    version: int | None,
    user_id: UUID,
) -> SalesOrder:
    order = await load_order(db, org_id, order_id, for_update=True)
    refuse_unless(order, 'OFFER', 'AWAITING', 'CONFIRMED')
    check_version(order, version)
    line = next((ln for ln in order.lines if ln.id == line_id), None)
    if line is None:
        raise EntityNotFoundError('sales_order_line')
    if line.quantity_delivered > ZERO:
        raise ServiceRejectionError('sales_line_shipped', line=line.name)
    if len(order.lines) == 1:
        raise ServiceRejectionError('sales_lines_required')
    if order.status == 'CONFIRMED':
        rows = await _hold_rows(db, org_id, order, line.id)
        held = sum((row.expected_quantity for row in rows), ZERO)
        if held > ZERO:
            _refuse_sent_back(rows, lowering=True)
            await _lower_hold(db, org_id, order, line.name, user_id, rows, held)
    release_promises(order, line.id)
    order.lines.remove(line)
    touch(order)
    await db.flush()
    return order


async def add_payment(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    data: PaymentCreate,
    user_id: UUID,
) -> SalesPayment:
    """A payment is a record (day, amount, method, note); a refund is a negative one."""

    order = await load_order(db, org_id, order_id, for_update=True)
    if order.status in PLAN_STATUSES:
        raise ServiceRejectionError(
            'sales_state_forbids', status=order_status_label(order.status)
        )
    check_version(order, data.version)
    if data.amount == ZERO:
        raise ServiceRejectionError('sales_payment_amount_zero')
    if data.method is not None and data.method not in PAYMENT_METHODS:
        raise ServiceRejectionError('sales_payment_method_unknown')
    paid_on = data.paid_on or await core_api.organizations.today_async(db, org_id)
    payment = SalesPayment(
        organization_id=org_id,
        order_id=order.id,
        paid_on=paid_on,
        amount=data.amount,
        method=data.method,
        note=data.note,
        created_by=user_id,
    )
    order.payments.append(payment)
    touch(order)
    await db.flush()
    return payment


async def mark_paid(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    version: int | None,
    user_id: UUID,
) -> SalesPayment:
    """Record what is still missing as today's payment."""

    # Worked out under the order's lock, so a second press finds nothing missing.
    order = await load_order(db, org_id, order_id, for_update=True)
    check_version(order, version)
    rest = order_money(order).rest_to_pay
    if rest <= ZERO:
        raise ServiceRejectionError('sales_nothing_to_pay')
    return await add_payment(db, org_id, order_id, PaymentCreate(amount=rest), user_id)


async def _order_of_document(
    db: AsyncSession, org_id: UUID, document_id: UUID
) -> UUID | None:
    return await db.scalar(
        select(SalesOrderDocument.order_id)
        .join(SalesOrder, SalesOrder.id == SalesOrderDocument.order_id)
        .where(
            SalesOrderDocument.document_id == document_id,
            SalesOrder.organization_id == org_id,
        )
    )


async def on_document_returned(
    db: AsyncSession, org_id: UUID, document_id: UUID, original_id: UUID
) -> bool:
    """Put a return of one of an order's documents on that order, and read it back.

    A return made in the warehouse is found the same way as one made from the order.
    """

    order_id = await _order_of_document(db, org_id, original_id)
    if order_id is None:
        return False
    order = await load_order(db, org_id, order_id, for_update=True)
    if all(link.document_id != document_id for link in order.documents):
        order.documents.append(SalesOrderDocument(document_id=document_id))
        touch(order)
        await db.flush()
    await recompute(db, org_id, order)
    return True


async def on_document_change(
    db: AsyncSession, org_id: UUID, document_id: UUID
) -> UUID | None:
    """Read the order back after one of its documents was confirmed, completed
    or cancelled; its id when it is one of ours."""

    order_id = await _order_of_document(db, org_id, document_id)
    if order_id is None:
        return None
    order = await load_order(db, org_id, order_id, for_update=True)
    await recompute(db, org_id, order)
    return order_id
