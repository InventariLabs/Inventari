"""Promises: goods an order line waits for from a planned run or an open purchase.

A promise holds no stock. It gets its WZ when the source's goods arrive, the urgent
orders first, then by promised date and order date, and only from stock no other WZ
holds. Production and purchase orders are optional neighbours, asked only while they
are installed and enabled for the organization.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import ROUND_UP, Decimal
from importlib.util import find_spec
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    BatchInputDTO,
    IncomingSupplyDTO,
    PurchaseOrderCreateInput,
    PurchaseOrderLineInput,
    UserContextDTO,
)
from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    get_logger,
)
from app.core.public_api import core_api

from ._journal import journal_order
from ._orders import MODULE, load_order, touch
from ._reserve import (
    available_for,
    dispatch_location,
    dispatch_place,
    dispatch_shelves,
    line_document_quantities,
    read_documents,
    reserve,
)
from ._shelf_life import expires_from
from .models import SalesOrder, SalesOrderLine, SalesPromise
from .schemas import PromiseInput, SupplyOut, SupplySourceOut

# The neighbours are optional: a tree without one still loads this module, and
# every call into one is behind ``is_on``.
if find_spec('app.modules.maker') is not None:
    from app.modules.maker.maker_api import maker_api
if find_spec('app.modules.purchase_orders') is not None:
    from app.modules.purchase_orders.purchase_orders_api import (
        best_offer,
        purchase_orders_api,
    )

logger = get_logger(__name__)

ZERO = Decimal('0')
#: Which neighbour each kind of source belongs to.
SOURCE_MODULES = {'run': 'maker', 'purchase': 'purchase_orders'}


@dataclass(frozen=True)
class FillOutcome:
    """What putting a promise's goods on a WZ did.

    ``waiting_for_draft`` is the order's own WZ back in draft: it keeps the
    promise untouched so the draft's decision can try it again.
    """

    held: Decimal = ZERO
    refused: bool = False
    waiting_for_draft: bool = False


async def is_on(db: AsyncSession, org_id: UUID, module: str) -> bool:
    if find_spec(f'app.modules.{module}') is None:
        return False
    return await core_api.organizations.is_module_enabled_async(db, org_id, module)


async def _open_supply(
    db: AsyncSession, org_id: UUID, template_ids: list[UUID]
) -> list[tuple[str, IncomingSupplyDTO]]:
    found: list[tuple[str, IncomingSupplyDTO]] = []
    if await is_on(db, org_id, 'maker'):
        runs = await maker_api.planned_output_by_day_async(db, org_id, template_ids)
        found += [('run', run) for run in runs]
    if await is_on(db, org_id, 'purchase_orders'):
        lines = await purchase_orders_api.open_supply_async(db, org_id, template_ids)
        found += [('purchase', line) for line in lines]
    return found


async def _read_sources(
    db: AsyncSession, org_id: UUID, source_type: str, source_ids: list[UUID]
) -> dict[UUID, IncomingSupplyDTO]:
    """The named runs or purchase lines as they stand now, in any state."""

    if source_type == 'run':
        found = await maker_api.batch_outputs_async(db, org_id, source_ids)
    else:
        found = await purchase_orders_api.line_supply_async(
            db, org_id, line_ids=source_ids
        )
    return {source.source_id: source for source in found}


async def _promised(
    db: AsyncSession, org_id: UUID, source_ids: list[UUID]
) -> dict[UUID, Decimal]:
    """How much of each source open promises already take."""

    rows = await db.execute(
        select(SalesPromise.source_id, func.sum(SalesPromise.quantity))
        .where(
            SalesPromise.organization_id == org_id,
            SalesPromise.source_id.in_(source_ids),
            SalesPromise.status == 'open',
        )
        .group_by(SalesPromise.source_id)
    )
    return dict(rows.tuples().all())


async def _dated_supply(
    db: AsyncSession, org_id: UUID, template_ids: list[UUID]
) -> list[tuple[date, str, IncomingSupplyDTO, Decimal]]:
    """By day, the open sources a promise can be made from, with what each has free."""

    found = [
        (source.day, kind, source)
        for kind, source in await _open_supply(db, org_id, template_ids)
        if source.day is not None and source.expected > ZERO
    ]
    taken = await _promised(db, org_id, [source.source_id for _, _, source in found])
    dated = [
        (day, kind, source, source.expected - taken.get(source.source_id, ZERO))
        for day, kind, source in found
    ]
    return sorted(
        (row for row in dated if row[3] > ZERO),
        key=lambda row: (row[0], row[2].number or ''),
    )


async def first_days(
    db: AsyncSession, org_id: UUID, least: dict[UUID, Decimal]
) -> dict[UUID, date]:
    """From which day each product can be promised in at least the quantity given.

    A product nothing dated covers is left out, and so is a day already past.
    """

    if not least:
        return {}
    today = await core_api.organizations.today_async(db, org_id)
    coming = dict.fromkeys(least, ZERO)
    days: dict[UUID, date] = {}
    for day, _, source, free in await _dated_supply(db, org_id, list(least)):
        product_id = source.product_template_id
        if day < today or product_id in days:
            continue
        coming[product_id] += free
        if coming[product_id] >= least[product_id]:
            days[product_id] = day
    return days


async def supply_for(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
    chosen_place: UUID | None,
    *,
    may_plan_runs: bool,
    partner_id: UUID | None = None,
    wanted_on: date | None = None,
) -> SupplyOut:
    """The shelf and the dated sources a short line of this product can draw on.

    With a customer, the shelf counts only what has the shelf life that customer asks for.
    """

    place = await dispatch_place(db, org_id, chosen_place)
    plan = await core_api.stock.plan_draw_async(
        db,
        org_id,
        template_id,
        None,
        None,
        by_record=True,
        any_owner=False,
        expires_from=await expires_from(db, org_id, partner_id, template_id, wanted_on),
        among_shelves=await dispatch_shelves(db, org_id, place, partner_id),
    )
    sources = [
        SupplySourceOut(
            source_type=kind,
            source_id=source.source_id,
            group_id=source.group_id,
            number=source.number,
            day=day,
            free=free,
        )
        for day, kind, source, free in await _dated_supply(db, org_id, [template_id])
    ]
    can_plan = False
    if may_plan_runs and await is_on(db, org_id, 'maker'):
        can_plan = template_id in await maker_api.list_template_ids_with_bom_async(
            db, org_id
        )
    names = await core_api.product_templates.names_and_units_async(
        db, org_id, [template_id]
    )
    return SupplyOut(
        dispatch_location_id=place,
        unit=names.get(template_id, ('', None))[1],
        available=sum((part.consumed for part in plan), ZERO),
        sources=sources,
        can_plan_run=can_plan,
    )


def unreserved(line: SalesOrderLine) -> Decimal:
    return max(line.quantity - line.quantity_delivered - line.quantity_reserved, ZERO)


async def unpromised(
    db: AsyncSession, org_id: UUID, order: SalesOrder, line: SalesOrderLine
) -> Decimal:
    """What the line waits for that no source or sent-back draft answers."""

    awaited = sum(
        (
            promise.quantity
            for promise in order.promises
            if promise.line_id == line.id and promise.status == 'open'
        ),
        ZERO,
    )
    reserved, sent_back = await line_document_quantities(db, org_id, order)
    unreserved_now = max(
        line.quantity
        - line.quantity_delivered
        - reserved.get(line.id, ZERO)
        - sent_back.get(line.id, ZERO),
        ZERO,
    )
    return max(unreserved_now - awaited, ZERO)


async def _short_of_shelf(
    db: AsyncSession, org_id: UUID, order: SalesOrder, line: SalesOrderLine
) -> Decimal:
    """What the line waits for that the shelf cannot give it now either.

    While a sent-back draft blocks reserving, the shelf gives nothing.
    """

    wanted = await unpromised(db, org_id, order, line)
    documents = await read_documents(db, org_id, order)
    if any(doc.blocks_reserving for doc in documents):
        return wanted
    reserved, _ = await line_document_quantities(db, org_id, order)
    on_shelf = await available_for(
        db,
        org_id,
        order,
        line,
        await dispatch_location(db, org_id, order),
        reserved=reserved.get(line.id, ZERO),
    )
    return max(wanted - on_shelf, ZERO)


async def add_promise(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    data: PromiseInput,
    user: UserContextDTO,
    *,
    clamp: bool = False,
) -> None:
    """Promise a confirmed order's line from one source; the order is locked.

    ``clamp`` is for a new order, whose choice was made against a shelf read a
    moment earlier: what the line turned out to hold at once is not promised.
    """

    if order.status != 'CONFIRMED':
        raise ServiceRejectionError('sales_promise_needs_confirmed')
    wanted = await unpromised(db, org_id, order, line)
    quantity = min(data.quantity, wanted) if clamp else data.quantity
    if clamp and quantity <= ZERO:
        return
    if (
        not line.is_stock
        or line.product_template_id is None
        or quantity > wanted
        or quantity <= ZERO
    ):
        raise ServiceRejectionError(
            'sales_promise_over_line', line=line.name, quantity=f'{wanted:f}'
        )
    source_type, source_id = data.source_type, data.source_id
    if source_type == 'new_run':
        source_type = 'run'
        source_id = await _plan_run(db, org_id, order, line, quantity, data.day, user)
    if source_id is None or not await is_on(db, org_id, SOURCE_MODULES[source_type]):
        raise ServiceRejectionError('sales_promise_source_gone')
    # Two orders promising from one source are taken one after the other.
    await acquire_advisory_lock(db, f'sales-source:{source_id}')
    source = (await _read_sources(db, org_id, source_type, [source_id])).get(source_id)
    if (
        source is None
        or source.state != 'open'
        or source.day is None
        or source.product_template_id != line.product_template_id
    ):
        raise ServiceRejectionError('sales_promise_source_gone')
    taken = await _promised(db, org_id, [source_id])
    free = max(source.expected - taken.get(source_id, ZERO), ZERO)
    if quantity > free:
        raise ServiceRejectionError(
            'sales_promise_over_source',
            number=source.number or '',
            quantity=f'{free:f}',
        )
    # A new source answers for what an earlier one did not bring.
    for promise in [p for p in order.promises if p.line_id == line.id]:
        if promise.status == 'lost':
            order.promises.remove(promise)
    order.promises.append(
        SalesPromise(
            organization_id=org_id,
            line_id=line.id,
            source_type=source_type,
            source_id=source_id,
            source_group_id=source.group_id,
            source_number=source.number,
            quantity=quantity,
            expected_date=source.day,
            arrived_seen=source.arrived,
            created_by=user.id,
        )
    )
    touch(order)
    await db.flush()


async def _plan_run(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    quantity: Decimal,
    day: date | None,
    user: UserContextDTO,
) -> UUID:
    """A draft run of the line's product for the day, linked to the line."""

    if day is None:
        raise ServiceRejectionError('sales_run_needs_day')
    if line.product_template_id is None or not await is_on(db, org_id, 'maker'):
        raise ServiceRejectionError('sales_promise_source_gone')
    place = await dispatch_location(db, org_id, order)
    if place is None:
        raise ServiceRejectionError('sales_no_dispatch_location')
    return await maker_api.create_batch_async(
        db,
        org_id,
        user,
        BatchInputDTO(
            output_template_id=line.product_template_id,
            planned_qty=quantity,
            production_date=day,
            output_location_id=place,
            notes=order.number,
            # Ingredients bought before the day are still missing today; the
            # production plan is where that is seen.
            confirm_shortage=True,
            meta_data={
                MODULE: {
                    'order_id': str(order.id),
                    'order_line_id': str(line.id),
                    'number': order.number,
                }
            },
        ),
    )


async def order_from_supplier(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    user: UserContextDTO,
) -> None:
    """A draft purchase order for what a confirmed line lacks, and the promise from it.

    The supplier whose price is lowest for the quantity, in that supplier's unit; with
    no price on record the draft names no supplier and the buyer picks one. The order
    is locked by the caller.
    """

    if order.status != 'CONFIRMED':
        raise ServiceRejectionError('sales_promise_needs_confirmed')
    quantity = await _short_of_shelf(db, org_id, order, line)
    template_id = line.product_template_id
    if not line.is_stock or template_id is None or quantity <= ZERO:
        raise ServiceRejectionError('sales_nothing_short', line=line.name)
    if not await is_on(db, org_id, 'purchase_orders'):
        raise ServiceRejectionError('sales_purchasing_off')
    product = await core_api.product_templates.get_async(db, org_id, template_id)
    if product is None:
        raise EntityNotFoundError('product_template')
    needed = await core_api.uoms.to_stock_uom_async(
        db, org_id, template_id, quantity, line.uom_id
    )
    uoms = {u.id: u for u in await core_api.uoms.list_for_org_async(db, org_id)}
    today = await core_api.organizations.today_async(db, org_id)
    org = await core_api.organizations.get_async(db, org_id)
    offer = best_offer(
        needed,
        product,
        await purchase_orders_api.list_supplier_prices_for_template_async(
            db, org_id, template_id, active_on=today
        ),
        uoms,
        (org.currency if org else None) or 'USD',
    )
    uom_id = offer.uom_id if offer else product.uom_id
    ordered = offer.quantity if offer else needed
    created = await purchase_orders_api.create_purchase_order_async(
        db,
        org_id,
        PurchaseOrderCreateInput(
            partner_id=offer.partner_id if offer else None,
            currency=offer.currency if offer else None,
            scheduled_date=max(
                line.promised_date or order.promised_date or today, today
            ),
            notes=order.number,
            lines=[
                PurchaseOrderLineInput(
                    product_template_id=template_id,
                    name=product.name,
                    quantity_ordered=ordered.quantize(
                        Decimal('0.001'), rounding=ROUND_UP
                    ),
                    uom_id=uom_id,
                    unit_price=offer.unit_price if offer else None,
                )
            ],
        ),
        user.id,
    )
    [source] = await purchase_orders_api.line_supply_async(
        db, org_id, order_ids=[created.id]
    )
    await add_promise(
        db,
        org_id,
        order,
        line,
        PromiseInput(
            source_type='purchase', source_id=source.source_id, quantity=quantity
        ),
        user,
    )


def release_promises(order: SalesOrder, line_id: UUID | None = None) -> None:
    """Forget the promises of an ended order, or of a removed line."""

    for promise in list(order.promises):
        if line_id is None or promise.line_id == line_id:
            order.promises.remove(promise)


def trim_promises(order: SalesOrder) -> None:
    """No line waits for more than it lacks; the latest promise gives way first."""

    for line in order.lines:
        promises = [
            p for p in order.promises if p.line_id == line.id and p.status == 'open'
        ]
        excess = sum((p.quantity for p in promises), ZERO) - unreserved(line)
        for promise in reversed(promises):
            if excess <= ZERO:
                break
            cut = min(excess, promise.quantity)
            excess -= cut
            promise.quantity -= cut
            if promise.quantity <= ZERO:
                order.promises.remove(promise)


Claim = tuple[SalesOrder, SalesOrderLine, SalesPromise]


def _priority(claim: Claim) -> tuple[bool, date, str]:
    """Urgent first, then the promised date, then the order date."""

    order, line, _ = claim
    return (
        not order.urgent,
        line.promised_date or order.promised_date or date.max,
        order.created_at.isoformat(),
    )


async def _claims(
    db: AsyncSession, org_id: UUID, source_type: str, group_id: UUID
) -> list[Claim]:
    """The open promises on a source, their orders locked, the first served first."""

    conditions = (
        SalesPromise.organization_id == org_id,
        SalesPromise.source_type == source_type,
        SalesPromise.source_group_id == group_id,
        SalesPromise.status == 'open',
    )
    order_ids = await db.scalars(
        select(SalesPromise.order_id).where(*conditions).distinct()
    )
    claims: list[Claim] = []
    for order_id in sorted(order_ids):
        order = await load_order(db, org_id, order_id, for_update=True)
        if order.status != 'CONFIRMED':
            continue
        lines = {line.id: line for line in order.lines}
        claims += [
            (order, lines[p.line_id], p)
            for p in order.promises
            if p.source_group_id == group_id and p.status == 'open'
        ]
    return sorted(claims, key=_priority)


async def _fill(
    db: AsyncSession,
    org_id: UUID,
    claim: Claim,
    source: IncomingSupplyDTO,
) -> FillOutcome:
    """Put the promised quantity on a WZ.

    The goods are taken from the dispatch place, then from where the source put
    them. Only stock no WZ holds is taken. An order whose own WZ is back in
    draft waits: the promise stays as it is for the draft's decision to retry.
    """

    order, line, promise = claim
    user_id = promise.created_by or order.created_by
    if user_id is None:
        return FillOutcome(refused=True)
    held = ZERO
    places = [await dispatch_location(db, org_id, order), source.location_id]
    for place in dict.fromkeys(places):
        rest = promise.quantity - held
        if place is None or rest <= ZERO:
            continue
        try:
            outcome = await reserve(
                db,
                org_id,
                order,
                user_id,
                only={line.id},
                cap={line.id: rest},
                place=place,
            )
        except ServiceRejectionError:
            # The order keeps the promise; Start shows that the goods are there.
            logger.warning(
                '[sales] no WZ for the goods promised to %s',
                order.number,
                exc_info=True,
            )
            return FillOutcome(refused=True)
        if outcome.waiting_for_draft:
            return FillOutcome(waiting_for_draft=True)
        held += outcome.held.get(line.id, ZERO)
    return FillOutcome(held=held)


def _lose(promise: SalesPromise, change: str) -> None:
    promise.status = 'lost'
    promise.change = change
    promise.missing = promise.quantity


async def _follow_rewritten_lines(
    db: AsyncSession, org_id: UUID, group_id: UUID, claims: list[Claim]
) -> None:
    """Keep a promise on its purchase order through an edit of the draft.

    Editing a draft gives its lines new ids, and moving its date may renumber it; the
    promise stays with the order's line of the same product, under the number it has now.
    """

    lines = await purchase_orders_api.line_supply_async(
        db, org_id, order_ids=[group_id]
    )
    by_id = {source.source_id: source for source in lines}
    by_product = {source.product_template_id: source for source in reversed(lines)}
    for _, line, promise in claims:
        source = by_id.get(promise.source_id)
        if source is None and line.product_template_id is not None:
            source = by_product.get(line.product_template_id)
        if source is None:
            continue
        if (promise.source_id, promise.source_number) != (
            source.source_id,
            source.number,
        ):
            promise.source_id = source.source_id
            promise.source_number = source.number


async def reread_source(
    db: AsyncSession, org_id: UUID, source_type: str, group_id: UUID
) -> None:
    """Bring the promises on a run or a purchase order up to what it is now.

    A cancelled source loses its promises and a moved one gives them its new day.
    Goods that arrived go to the promises by priority. What a finished source did
    not bring is lost to it; a smaller run keeps the first promises whole.
    """

    await acquire_advisory_lock(db, f'sales-group:{group_id}')
    claims = await _claims(db, org_id, source_type, group_id)
    if not claims:
        return
    if source_type == 'purchase':
        await _follow_rewritten_lines(db, org_id, group_id, claims)
    sources = await _read_sources(
        db, org_id, source_type, [p.source_id for _, _, p in claims]
    )
    changed: dict[UUID, SalesOrder] = {}
    due: list[tuple[Claim, IncomingSupplyDTO]] = []
    for claim in claims:
        order, _, promise = claim
        source = sources.get(promise.source_id)
        if source is None or source.state == 'cancelled':
            _lose(promise, 'cancelled')
            changed[order.id] = order
            continue
        if source.state == 'open' and source.day != promise.expected_date:
            promise.previous_date = promise.expected_date
            promise.expected_date = source.day
            promise.change = 'moved'
            changed[order.id] = order
        # A run's goods are promised ones once it is finished, portions or not.
        if source.state == 'done' or (
            source_type == 'purchase' and source.arrived > promise.arrived_seen
        ):
            due.append((claim, source))
    if due:
        await core_api.stock.lock_async(
            db,
            org_id,
            keys=sorted(
                {(source.product_template_id, None) for _, source in due},
                key=lambda key: key[0],
            ),
        )
    waiting: set[UUID] = set()
    credited: dict[UUID, Decimal] = {}
    for claim, source in due:
        order, line, promise = claim
        outcome = await _fill(db, org_id, claim, source)
        if outcome.waiting_for_draft:
            # The order's own WZ is back in draft; read the source again when
            # the draft is confirmed or cancelled, keeping what has arrived.
            waiting.add(promise.id)
            continue
        promise.arrived_seen = source.arrived
        if outcome.refused:
            continue
        if outcome.held > ZERO:
            credited[source.source_id] = (
                credited.get(source.source_id, ZERO) + outcome.held
            )
        changed[order.id] = order
        rest = min(promise.quantity - outcome.held, unreserved(line))
        if rest <= ZERO:
            promise.status, promise.change, promise.missing = 'filled', None, None
            continue
        promise.quantity = rest
        # An open source still owes the rest; only a finished one has lost it.
        if source.state == 'done':
            _lose(promise, 'short')
    _cut_to_size(claims, sources, changed, waiting, credited)
    for order in changed.values():
        touch(order)
        await db.flush()
        await journal_order(db, org_id, None, 'promise', order)


async def reread_order_promises(db: AsyncSession, org_id: UUID, order_id: UUID) -> None:
    """Read again the sources of the promises an order still waits on.

    Called once a goods issue that held them back is confirmed, completed or
    cancelled, so goods that arrived meanwhile get their WZ now.
    """

    order = await load_order(db, org_id, order_id)
    groups: list[tuple[str, UUID]] = []
    for promise in order.promises:
        if promise.status != 'open':
            continue
        key = (promise.source_type, promise.source_group_id)
        if key not in groups:
            groups.append(key)
    for source_type, group_id in groups:
        await reread_source(db, org_id, source_type, group_id)


def _cut_to_size(
    claims: list[Claim],
    sources: dict[UUID, IncomingSupplyDTO],
    changed: dict[UUID, SalesOrder],
    waiting: set[UUID],
    credited: dict[UUID, Decimal],
) -> None:
    """A source that now brings less than was promised keeps the first promises whole.

    A promise waiting for the order's own goods issue back in draft keeps the goods
    that arrived for it while the issue is sent back: those are still its to hold
    once the draft is confirmed or cancelled, so only the rest is cut to what the
    source still brings.
    """

    left: dict[UUID, Decimal] = {}
    arrived_free: dict[UUID, Decimal] = {}
    for order, _, promise in claims:
        source = sources.get(promise.source_id)
        if promise.status != 'open' or source is None or source.state != 'open':
            continue
        # A run's promises are met from all it makes, portions included.
        size = source.planned if promise.source_type == 'run' else source.expected
        room = left.setdefault(source.source_id, size)
        arrived = ZERO
        if promise.id in waiting:
            free = arrived_free.setdefault(
                source.source_id,
                max(source.arrived - credited.get(source.source_id, ZERO), ZERO),
            )
            unseen = max(source.arrived - promise.arrived_seen, ZERO)
            arrived = min(promise.quantity, free, unseen)
            arrived_free[source.source_id] = free - arrived
        need = max(promise.quantity - arrived, ZERO)
        cut = max(need - room, ZERO)
        left[source.source_id] = room - (need - cut)
        if cut <= ZERO:
            continue
        changed[order.id] = order
        if cut >= promise.quantity:
            _lose(promise, 'short')
        else:
            promise.quantity -= cut
            promise.change, promise.missing = 'short', cut
