"""Lists of orders, the Start screen's counts and to-do list, and a customer's sales."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ColumnElement, SQLColumnExpression, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DrawQuestionDTO
from app.core.cursor import KeysetCursor
from app.core.db_utils import escape_ilike
from app.core.keyset import read_page_after
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from ._customer import asked_of
from ._invoice import failed_records
from ._reserve import (
    available_for,
    dispatch_location,
    dispatch_shelves_many,
    document_reads,
    line_quantities,
)
from ._shelf_life import expires_from_many
from ._state import (
    OrderMoney,
    in_organization_currency,
    is_late,
    order_money,
    stock_lines,
)
from ._view import line_promises, order_row, partner_names
from .models import SalesOrder, SalesOrderLine, SalesPayment
from .schemas import (
    OrderRow,
    PromiseOut,
    StartCounts,
    StartOut,
    StartOwed,
    StartTodo,
)

ZERO = Decimal('0')
#: How many open orders Start reads; nobody works a longer backlog from one screen.
OPEN_ORDERS_READ = 500


def _unshipped_stock_line() -> ColumnElement[bool]:
    return exists().where(
        SalesOrderLine.order_id == SalesOrder.id,
        SalesOrderLine.is_stock.is_(True),
        SalesOrderLine.quantity_shipped + SalesOrderLine.quantity_returned
        < SalesOrderLine.quantity,
    )


async def order_filters(
    db: AsyncSession,
    org_id: UUID,
    today: date,
    *,
    status: str | None,
    partner_id: UUID | None,
    late: bool,
    q: str | None,
) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = [SalesOrder.organization_id == org_id]
    if status:
        conditions.append(SalesOrder.status == status)
    if partner_id is not None:
        conditions.append(SalesOrder.partner_id == partner_id)
    if late:
        conditions += [
            SalesOrder.status == 'CONFIRMED',
            SalesOrder.promised_date < today,
            _unshipped_stock_line(),
        ]
    if q and q.strip():
        term = q.strip()
        like = f'%{escape_ilike(term)}%'
        partner_ids = await core_api.partners.ids_named_like_async(db, org_id, term)
        conditions.append(
            or_(
                SalesOrder.number.ilike(like),
                SalesOrder.customer_reference.ilike(like),
                SalesOrder.partner_id.in_(partner_ids),
            )
        )
    return conditions


async def list_orders(
    db: AsyncSession,
    *,
    conditions: list[ColumnElement[bool]],
    limit: int,
    after: KeysetCursor | None,
    known_total: int | None,
) -> tuple[list[SalesOrder], int]:
    """A page of orders, newest first."""

    total = (
        known_total
        if known_total is not None
        else await db.scalar(
            select(func.count()).select_from(SalesOrder).where(*conditions)
        )
    )

    async def read(
        extra: Sequence[ColumnElement[bool]],
        order: Sequence[SQLColumnExpression[datetime] | SQLColumnExpression[UUID]],
        size: int,
    ) -> list[SalesOrder]:
        rows = await db.scalars(
            select(SalesOrder).where(*conditions, *extra).order_by(*order).limit(size)
        )
        return list(rows.all())

    if after is None:
        page = await read([], [SalesOrder.created_at.desc(), SalesOrder.id], limit)
    else:
        page = await read_page_after(
            read,
            moment=SalesOrder.created_at,
            row_id=SalesOrder.id,
            after=(after.sort_value, after.row_id),
            limit=limit,
        )
    return page, int(total or 0)


async def rows_for(
    db: AsyncSession, org_id: UUID, orders: list[SalesOrder]
) -> list[OrderRow]:
    today = await core_api.organizations.today_async(db, org_id)
    names = await partner_names(db, org_id, {o.partner_id for o in orders})
    units = {
        uom.id: uom.symbol for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    return [
        order_row(
            o,
            today,
            names.get(o.partner_id) if o.partner_id else None,
            units,
        )
        for o in orders
    ]


@dataclass
class Work:
    order: SalesOrder
    #: ``late``, ``arrived``, ``waiting``, ``ready``, ``sent_back``, ``changed``,
    #: ``invoice_failed``, ``confirm`` (a customer's order that waits).
    kind: str
    document_id: UUID | None = None
    document_number: str | None = None
    #: The failed invoice record, for ``invoice_failed``.
    record_id: UUID | None = None
    #: Whether a stock line still lacks goods, read from the documents now.
    waits: bool | None = None


def _waits(order: SalesOrder) -> bool:
    return any(
        line.quantity - line.quantity_delivered - line.quantity_reserved > ZERO
        for line in stock_lines(order)
    )


def _awaited(order: SalesOrder) -> list[PromiseOut]:
    """The promises of the lines that still wait."""

    return [p for line in order.lines for p in line_promises(order, line)]


async def _held_by_line(
    db: AsyncSession,
    org_id: UUID,
    orders: Sequence[SalesOrder],
    document_ids: list[UUID],
) -> dict[UUID, Decimal]:
    """What each order line holds: on its documents, or as last recorded for an order
    that has none.
    """

    rows = await warehouse_api.list_document_lines_async(db, org_id, document_ids)
    held: dict[UUID, Decimal] = {}
    for order in orders:
        if order.documents:
            linked = {link.document_id for link in order.documents}
            reserved, _ = line_quantities(r for r in rows if r.document_id in linked)
            held.update(reserved)
        else:
            held.update({line.id: line.quantity_reserved for line in order.lines})
    return held


def _lacks(order: SalesOrder, held_by_line: dict[UUID, Decimal]) -> bool:
    return any(
        line.quantity - line.quantity_delivered - held_by_line.get(line.id, ZERO) > ZERO
        for line in stock_lines(order)
    )


async def _orders_with_goods(
    db: AsyncSession,
    org_id: UUID,
    orders: Sequence[SalesOrder],
    held_by_line: dict[UUID, Decimal],
) -> set[UUID]:
    """The waiting orders with free goods in their place for some line now:
    ``available_for`` above zero, for all of them at once.
    """

    places: dict[UUID | None, UUID | None] = {}
    lines: list[tuple[SalesOrder, SalesOrderLine, UUID, UUID | None]] = []
    for order in orders:
        chosen = order.dispatch_location_id
        if chosen not in places:
            places[chosen] = await dispatch_location(db, org_id, order)
        for line in stock_lines(order):
            held = held_by_line.get(line.id, ZERO)
            if (
                line.product_template_id is not None
                and line.quantity - line.quantity_delivered - held > ZERO
            ):
                lines.append((order, line, line.product_template_id, places[chosen]))
    floors = await expires_from_many(
        db,
        org_id,
        [
            (order.partner_id, product, line.promised_date or order.promised_date)
            for order, line, product, _ in lines
        ],
    )
    shelves = await dispatch_shelves_many(
        db,
        org_id,
        {(place, order.partner_id) for order, _, _, place in lines if place},
    )
    free = await core_api.stock.free_for_draws_async(
        db,
        org_id,
        [
            DrawQuestionDTO(
                product_template_id=product,
                among_shelves=tuple(shelves[place, order.partner_id])
                if place
                else None,
                expires_from=floor,
            )
            for (order, _, product, place), floor in zip(lines, floors, strict=True)
        ],
    )
    return {
        order.id
        for (order, *_), quantity in zip(lines, free, strict=True)
        if quantity > ZERO
    }


async def open_work(db: AsyncSession, org_id: UUID, today: date) -> list[Work]:
    """What the open orders ask of a person, read from the orders and their WZs now.

    An order with goods reserved is "ready" (its WZ is in the warehouse's work); one
    with nothing reserved waits, has its goods arrived, was sent back from approval, or
    is late.
    """

    orders = list(
        (
            await db.scalars(
                select(SalesOrder)
                .where(
                    SalesOrder.organization_id == org_id,
                    SalesOrder.status == 'CONFIRMED',
                    # In the query: a shipped order stays confirmed until somebody
                    # closes it, and must not take one of the places read.
                    _unshipped_stock_line(),
                )
                .order_by(
                    SalesOrder.urgent.desc(),
                    SalesOrder.promised_date.asc().nulls_last(),
                    SalesOrder.created_at,
                )
                .limit(OPEN_ORDERS_READ)
            )
        ).all()
    )
    # Every order's documents are read at once.
    document_ids = [link.document_id for o in orders for link in o.documents]
    states = await warehouse_api.get_document_states_async(db, org_id, document_ids)
    held_by_line = await _held_by_line(db, org_id, orders, document_ids)
    waiting = [o for o in orders if _lacks(o, held_by_line)]
    arrived = await _orders_with_goods(db, org_id, waiting, held_by_line)
    work: list[Work] = []
    for order in orders:
        late = is_late(order, today)
        held = any(
            held_by_line.get(line.id, ZERO) > ZERO for line in stock_lines(order)
        )
        waits = _lacks(order, held_by_line)
        documents = document_reads(order, states)
        item = None
        if waits:
            sent_back = next((d for d in documents if d.blocks_reserving), None)
            if sent_back is not None:
                item = Work(order, 'sent_back', sent_back.document_id, sent_back.number)
            elif order.id in arrived:
                item = Work(order, 'arrived')
            elif any(p.change for p in _awaited(order)):
                item = Work(order, 'changed')
            elif not held:
                item = Work(order, 'late' if late else 'waiting')
        if item is None and held:
            open_doc = next(
                (
                    d
                    for d in documents
                    if d.status in {'CONFIRMED', 'PENDING_APPROVAL'}
                    and not d.brings_back
                ),
                None,
            )
            item = Work(
                order,
                'late' if late else 'ready',
                open_doc.document_id if open_doc else None,
                open_doc.number if open_doc else None,
            )
        if item is not None:
            item.waits = waits
            work.append(item)
    return work


async def owed_orders(
    db: AsyncSession, org_id: UUID
) -> list[tuple[SalesOrder, OrderMoney]]:
    """Orders with something still owed now, whatever their status."""

    orders = await db.scalars(
        select(SalesOrder).where(
            SalesOrder.organization_id == org_id,
            SalesOrder.status.in_(['CONFIRMED', 'CLOSED', 'CANCELLED']),
        )
    )
    money = [(order, order_money(order)) for order in orders.all()]
    return [(order, of) for order, of in money if of.owed_now > ZERO]


async def invoice_failures(db: AsyncSession, org_id: UUID) -> list[Work]:
    """The shipments whose invoice failed for good and need a person.

    Kept apart from ``open_work``: the order may be shipped or closed by now, and its
    failure counts in none of the order counters.
    """

    records = await failed_records(db, org_id, OPEN_ORDERS_READ)
    if not records:
        return []
    orders = {
        order.id: order
        for order in await db.scalars(
            select(SalesOrder).where(
                SalesOrder.organization_id == org_id,
                SalesOrder.id.in_({record.order_id for record in records}),
            )
        )
    }
    return [
        Work(
            orders[record.order_id],
            'invoice_failed',
            record.document_id,
            record.data['shipment'],
            record_id=record.id,
        )
        for record in records
    ]


async def customer_orders_to_confirm(
    db: AsyncSession, org_id: UUID
) -> list[SalesOrder]:
    """The waiting customer orders, urgent ones and then the longest first."""

    orders = await db.scalars(
        select(SalesOrder)
        .where(
            SalesOrder.organization_id == org_id,
            SalesOrder.status == 'AWAITING',
        )
        .order_by(SalesOrder.urgent.desc(), SalesOrder.created_at)
        .limit(OPEN_ORDERS_READ)
    )
    return list(orders.all())


async def _to_confirm(
    db: AsyncSession, org_id: UUID, order: SalesOrder, partner_name: str | None
) -> StartTodo:
    place = await dispatch_location(db, org_id, order)
    short = [
        line.name
        for line in stock_lines(order)
        if await available_for(db, org_id, order, line, place) < line.quantity
    ]
    asked = asked_of(order)
    return StartTodo(
        order_id=order.id,
        number=order.number,
        partner_name=partner_name,
        fulfillment=order.fulfillment,
        kind='confirm',
        promised_date=order.promised_date,
        urgent=order.urgent,
        line_count=len(order.lines),
        received_at=order.created_at,
        wanted_date=asked.wanted_date if asked else order.promised_date,
        short_lines=short,
    )


async def start(db: AsyncSession, org_id: UUID) -> StartOut:
    today = await core_api.organizations.today_async(db, org_id)
    work = await open_work(db, org_id, today)
    failures = await invoice_failures(db, org_id)
    incoming = await customer_orders_to_confirm(db, org_id)
    names = await partner_names(
        db,
        org_id,
        {o.partner_id for o in [*incoming, *(w.order for w in [*failures, *work])]},
    )
    org = await core_api.organizations.get_async(db, org_id)
    own_currency = org.currency if org else None

    waiting = {
        id(w)
        for w in work
        if w.kind in {'waiting', 'arrived', 'sent_back', 'changed'}
        or (w.waits if w.waits is not None else _waits(w.order))
    }
    late = {id(w) for w in work if is_late(w.order, today)}

    todo = [
        await _to_confirm(
            db, org_id, o, names.get(o.partner_id) if o.partner_id else None
        )
        for o in incoming
    ]
    todo += [
        StartTodo(
            order_id=w.order.id,
            number=w.order.number,
            partner_name=names.get(w.order.partner_id) if w.order.partner_id else None,
            fulfillment=w.order.fulfillment,
            kind=w.kind,
            promised_date=w.order.promised_date,
            late=id(w) in late,
            urgent=w.order.urgent,
            document_id=w.document_id,
            document_number=w.document_number,
            promises=_awaited(w.order),
            waiting=id(w) in waiting,
        )
        for w in [*failures, *work]
    ]
    # A broken promise date comes first; the sort keeps the order within each half.
    todo.sort(key=lambda row: not row.late)
    owed_rows: list[StartOwed] = []
    owed_total = ZERO
    owed = await owed_orders(db, org_id)
    owed_names = await partner_names(db, org_id, {o.partner_id for o, _ in owed})
    for order, money in owed:
        owed_rows.append(
            StartOwed(
                order_id=order.id,
                number=order.number,
                partner_name=owed_names.get(order.partner_id)
                if order.partner_id
                else None,
                owed_now=money.owed_now,
                due_on=money.due_on,
                currency=order.currency,
            )
        )
        owed_total += (
            in_organization_currency(money.owed_now, order, own_currency) or ZERO
        )
    owed_rows.sort(key=lambda row: (row.due_on or date.max, row.number))
    return StartOut(
        counts=StartCounts(
            late=len(late),
            ready_to_ship=sum(
                1
                for w in work
                if w.kind in {'ready', 'late', 'changed'}
                and any(line.quantity_reserved > ZERO for line in stock_lines(w.order))
            ),
            waiting_for_goods=len(waiting),
            goods_arrived=sum(1 for w in work if w.kind == 'arrived'),
            owed_now=owed_total,
            owed_orders=len(owed_rows),
            to_confirm=len(incoming),
        ),
        has_orders=bool(
            await db.scalar(
                select(exists().where(SalesOrder.organization_id == org_id))
            )
        ),
        todo=todo,
        owed=owed_rows,
    )


async def partner_sales(
    db: AsyncSession, org_id: UUID, partner_id: UUID, *, limit: int = 10
) -> tuple[list[OrderRow], Decimal, Decimal, UUID | None]:
    """A customer's latest orders, the month's sales (gross) and what is owed now.

    The sums are in the organization's currency, through each order's rate, and cover
    every order of the customer, not only the ones listed.
    """

    today = await core_api.organizations.today_async(db, org_id)
    org = await core_api.organizations.get_async(db, org_id)
    currency = org.currency if org else None
    orders = list(
        (
            await db.scalars(
                select(SalesOrder)
                .where(
                    SalesOrder.organization_id == org_id,
                    SalesOrder.partner_id == partner_id,
                    SalesOrder.status != 'OFFER',
                )
                .order_by(SalesOrder.created_at.desc())
            )
        ).all()
    )
    month = today.replace(day=1)
    sales = ZERO
    owed = ZERO
    for o in orders:
        money = order_money(o)
        if o.status in {'CONFIRMED', 'CLOSED'} and o.created_at.date() >= month:
            gross = in_organization_currency(money.total_gross, o, currency)
            if gross is not None:
                sales += gross
        converted = in_organization_currency(money.owed_now, o, currency)
        if converted is not None:
            owed += converted
    last = next((o.id for o in orders if o.status in {'CONFIRMED', 'CLOSED'}), None)
    return await rows_for(db, org_id, orders[:limit]), sales, owed, last


async def list_payments(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    *,
    limit: int,
    after: KeysetCursor | None,
    known_total: int | None,
) -> tuple[list[SalesPayment], int]:
    """An order's payments, newest first."""

    conditions = [
        SalesPayment.organization_id == org_id,
        SalesPayment.order_id == order_id,
    ]
    total = (
        known_total
        if known_total is not None
        else await db.scalar(
            select(func.count()).select_from(SalesPayment).where(*conditions)
        )
    )

    async def read(
        extra: Sequence[ColumnElement[bool]],
        order: Sequence[SQLColumnExpression[datetime] | SQLColumnExpression[UUID]],
        size: int,
    ) -> list[SalesPayment]:
        rows = await db.scalars(
            select(SalesPayment).where(*conditions, *extra).order_by(*order).limit(size)
        )
        return list(rows.all())

    if after is None:
        page = await read([], [SalesPayment.created_at.desc(), SalesPayment.id], limit)
    else:
        page = await read_page_after(
            read,
            moment=SalesPayment.created_at,
            row_id=SalesPayment.id,
            after=(after.sort_value, after.row_id),
            limit=limit,
        )
    return page, int(total or 0)
