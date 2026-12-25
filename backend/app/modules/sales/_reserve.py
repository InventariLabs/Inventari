"""Reserving through the warehouse: the WZ an order holds its goods in, and reading it back.

One mechanism holds stock, the warehouse's. The module asks the core draw planner which stock
records a line's goods come from in the dispatch place, writes those records on a WZ's lines
and confirms the WZ, which holds them. A plan is a forecast, not a hold: a record taken in
between makes the confirmation refuse, and the order names the line.

The dispatch place means what it means on a warehouse delivery: it and every place under it.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentStateDTO
from app.core.module_sdk import ServiceRejectionError
from app.core.public_api import core_api
from app.modules.warehouse.schemas import (
    DocumentCreate,
    DocumentLineCreate,
    DocumentLineStateDTO,
)
from app.modules.warehouse.warehouse_api import (
    DocumentChangeRefusedError,
    warehouse_api,
)

from ._invoice import write_shipment_records
from ._orders import MODULE, touch
from ._shelf_life import expires_from, min_days_left
from .models import SalesOrder, SalesOrderDocument, SalesOrderLine, SalesSettings

ZERO = Decimal('0')
#: A WZ in these statuses holds its goods; a completed one has shipped them.
HOLDING = {'CONFIRMED', 'PENDING_APPROVAL'}


@dataclass
class DocumentRead:
    document_id: UUID
    number: str | None
    status: str | None
    held_by: str | None
    #: A return of the order's goods, not a WZ that takes them.
    brings_back: bool = False
    #: The receipt of goods made for the order; it ships nothing.
    made: bool = False

    @property
    def blocks_reserving(self) -> bool:
        """A WZ back in draft can still hold or ship the goods it names."""

        return self.status == 'DRAFT' and not self.brings_back

    @property
    def undecided(self) -> bool:
        """A WZ back in draft or waiting for approval: its decision comes first."""

        return self.status in {'DRAFT', 'PENDING_APPROVAL'} and not self.brings_back

    @property
    def state(self) -> str:
        if self.brings_back and self.status != 'CANCELLED':
            return 'returned' if self.status == 'COMPLETED' else 'return_expected'
        if self.made and self.status == 'COMPLETED':
            return 'made'
        if self.status == 'COMPLETED':
            return 'shipped'
        if self.status == 'PENDING_APPROVAL':
            return 'waiting_approval'
        if self.status == 'CANCELLED':
            return 'cancelled'
        if self.status == 'DRAFT':
            return 'sent_back'
        return 'reserved'


@dataclass(frozen=True)
class ReserveOutcome:
    """What reserving did: how many lines got goods, or why it made no WZ.

    ``waiting_for_draft`` is the order's own WZ back in draft: it can still
    hold or ship the goods, so no second issue is made for them.
    ``waiting_for_approval`` is its WZ waiting for approval and already
    holding what the lines need.
    """

    lines: int = 0
    waiting_for_draft: bool = False
    waiting_for_approval: bool = False
    #: How much of each line the new WZ holds; empty when no WZ was made.
    held: dict[UUID, Decimal] = field(default_factory=dict)


def line_meta(line: SalesOrderLine) -> dict[str, dict[str, object]]:
    """What a WZ line carries so the order line it ships can be read back."""

    return {MODULE: {'order_line_id': str(line.id), 'line_number': line.line_number}}


async def dispatch_location(
    db: AsyncSession, org_id: UUID, order: SalesOrder
) -> UUID | None:
    return await dispatch_place(db, org_id, order.dispatch_location_id)


async def dispatch_place(
    db: AsyncSession, org_id: UUID, chosen: UUID | None
) -> UUID | None:
    """The order's own place, else the module's setting, else the warehouse's default."""

    if chosen is not None:
        return chosen
    configured = await db.scalar(
        select(SalesSettings.dispatch_location_id).where(
            SalesSettings.organization_id == org_id
        )
    )
    return configured or await warehouse_api.default_dispatch_location_async(db, org_id)


async def dispatch_shelves_many(
    db: AsyncSession, org_id: UUID, draws: set[tuple[UUID, UUID | None]]
) -> dict[tuple[UUID, UUID | None], list[UUID]]:
    """The shelves each (dispatch place, customer) takes from: the place and all under it.

    Receiving and quarantine areas under the place are left out; one that is the place
    itself, or holds it, was chosen and counts.
    """

    if not draws:
        return {}
    zones = await core_api.locations.shelves_of_zones_async(db, org_id, draws)
    held_back = await core_api.locations.held_back_async(db, org_id)
    return {
        (place, partner): [
            shelf for shelf in shelves if place in held_back or shelf not in held_back
        ]
        for (place, partner), shelves in zones.items()
    }


async def dispatch_shelves(
    db: AsyncSession, org_id: UUID, place: UUID | None, partner_id: UUID | None
) -> list[UUID] | None:
    """``dispatch_shelves_many`` for one place; None for no place, read as every shelf."""

    if place is None:
        return None
    draw = (place, partner_id)
    return (await dispatch_shelves_many(db, org_id, {draw}))[draw]


async def read_documents(
    db: AsyncSession, org_id: UUID, order: SalesOrder
) -> list[DocumentRead]:
    """The order's WZs and returns as the warehouse has them now, read when shown.

    A document deleted since, a return nobody carried out, is left out.
    """

    states = await warehouse_api.get_document_states_async(
        db, org_id, [link.document_id for link in order.documents]
    )
    return document_reads(order, states)


def document_reads(
    order: SalesOrder, states: Mapping[UUID, DocumentStateDTO]
) -> list[DocumentRead]:
    """``read_documents`` from states already read, for many orders at once."""

    return [
        DocumentRead(
            document_id=link.document_id,
            number=state.number,
            status=state.status,
            held_by=state.held_by,
            brings_back=state.type == 'IN',
            made=state.type == 'INTERNAL_IN',
        )
        for link in order.documents
        if (state := states.get(link.document_id)) is not None
    ]


async def line_document_quantities(
    db: AsyncSession, org_id: UUID, order: SalesOrder
) -> tuple[dict[UUID, Decimal], dict[UUID, Decimal]]:
    """What each line holds on the order's documents, and what a sent-back draft names."""

    document_ids = [link.document_id for link in order.documents]
    if not document_ids:
        return {}, {}
    rows = await warehouse_api.list_document_lines_async(db, org_id, document_ids)
    return line_quantities(rows)


def line_quantities(
    rows: Iterable[DocumentLineStateDTO],
) -> tuple[dict[UUID, Decimal], dict[UUID, Decimal]]:
    """``line_document_quantities`` from document lines already read."""

    reserved: dict[UUID, Decimal] = {}
    sent_back: dict[UUID, Decimal] = {}
    for row in rows:
        if row.returns_line_id is not None:
            continue
        mine = row.meta_data.get(MODULE) or {}
        key = mine.get('order_line_id')
        if not key:
            continue
        line_id = UUID(str(key))
        if row.document_status in HOLDING:
            reserved[line_id] = reserved.get(line_id, ZERO) + row.expected_quantity
        elif row.document_status == 'DRAFT':
            sent_back[line_id] = sent_back.get(line_id, ZERO) + row.expected_quantity
    return reserved, sent_back


async def recompute(db: AsyncSession, org_id: UUID, order: SalesOrder) -> None:
    """Shipped, returned and reserved quantities from the order's documents, from scratch.

    Each completed WZ that has no invoice record yet gets one.

    Called under the order's lock. A completed WZ ships what its lines did; one that
    still holds reserves what its lines plan; a cancelled or returned-to-draft WZ
    counts for nothing. A completed return takes what it brought back off what was
    shipped; one still on its way changes nothing.
    """

    document_ids = [link.document_id for link in order.documents]
    rows = await warehouse_api.list_document_lines_async(db, org_id, document_ids)
    shipped: dict[UUID, Decimal] = {}
    reserved: dict[UUID, Decimal] = {}
    returned: dict[UUID, Decimal] = {}
    for row in rows:
        mine = row.meta_data.get(MODULE) or {}
        key = mine.get('order_line_id')
        if not key:
            continue
        line_id = UUID(str(key))
        if row.returns_line_id is not None:
            if row.document_status == 'COMPLETED':
                returned[line_id] = returned.get(line_id, ZERO) + row.done_quantity
        elif row.document_status == 'COMPLETED':
            shipped[line_id] = shipped.get(line_id, ZERO) + row.done_quantity
        elif row.document_status in HOLDING:
            reserved[line_id] = reserved.get(line_id, ZERO) + row.expected_quantity
    for line in order.lines:
        line.quantity_returned = returned.get(line.id, ZERO)
        line.quantity_shipped = shipped.get(line.id, ZERO) - line.quantity_returned
        line.quantity_reserved = reserved.get(line.id, ZERO)
    zone = await core_api.organizations.timezone_async(db, org_id)
    for back, column in ((False, 'last_shipped_on'), (True, 'last_returned_on')):
        completed = [
            row.document_completed_at
            for row in rows
            if row.document_completed_at is not None
            and (row.meta_data.get(MODULE) or {}).get('order_line_id')
            and (row.returns_line_id is not None) == back
        ]
        if completed:
            setattr(order, column, max(completed).astimezone(zone).date())
    await db.flush()
    await write_shipment_records(db, order, rows)


async def available_for(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    place: UUID | None,
    *,
    reserved: Decimal | None = None,
) -> Decimal:
    """What the planner finds on the shelf for the line's unreserved rest, now."""

    held = line.quantity_reserved if reserved is None else reserved
    wanted = line.quantity - line.quantity_delivered - held
    if not line.is_stock or line.product_template_id is None or wanted <= ZERO:
        return ZERO
    plan = await core_api.stock.plan_draw_async(
        db,
        org_id,
        line.product_template_id,
        None,
        wanted,
        by_record=True,
        any_owner=False,
        expires_from=await line_expires_from(db, org_id, order, line),
        among_shelves=await dispatch_shelves(db, org_id, place, order.partner_id),
    )
    return sum((part.consumed for part in plan), ZERO)


async def line_expires_from(
    db: AsyncSession, org_id: UUID, order: SalesOrder, line: SalesOrderLine
) -> date | None:
    """The earliest expiry a record may have to ship on this line."""

    assert line.product_template_id is not None
    return await expires_from(
        db,
        org_id,
        order.partner_id,
        line.product_template_id,
        line.promised_date or order.promised_date,
    )


async def short_dated(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    line: SalesOrderLine,
    place: UUID | None,
    *,
    reserved: Decimal | None = None,
) -> Decimal:
    """Of what the line still waits for, how much is on the shelf but too short-dated."""

    held = line.quantity_reserved if reserved is None else reserved
    wanted = line.quantity - line.quantity_delivered - held
    if not line.is_stock or line.product_template_id is None or wanted <= ZERO:
        return ZERO
    floor = await line_expires_from(db, org_id, order, line)
    if floor is None:
        return ZERO
    shelves = await dispatch_shelves(db, org_id, place, order.partner_id)
    drawn: list[Decimal] = []
    for least in (None, floor):
        plan = await core_api.stock.plan_draw_async(
            db,
            org_id,
            line.product_template_id,
            None,
            wanted,
            by_record=True,
            expires_from=least,
            among_shelves=shelves,
        )
        drawn.append(sum((part.consumed for part in plan), ZERO))
    return drawn[0] - drawn[1]


#: One stock group: whose product, on which shelf, in which batch, of which owner.
Grain = tuple[UUID, UUID | None, UUID | None, UUID | None]


async def allocate_lines(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    place: UUID | None,
    wanted: Mapping[UUID, Decimal],
) -> dict[UUID, list[tuple[UUID, Decimal]]]:
    """Plan every line's draw against what the earlier lines in this call already take.

    The warehouse reserves one line after another when it confirms the WZ, so a plan
    that looked at each line alone promises the same free stock twice. Each record and
    each grain keeps a running budget; the lines take in order, up to what they wanted.
    """

    shelves = await dispatch_shelves(db, org_id, place, order.partner_id)
    grain_free: dict[Grain, Decimal] = {}
    loaded: set[UUID] = set()
    allocated_record: dict[UUID, Decimal] = {}
    allocated_grain: dict[Grain, Decimal] = {}
    planned: dict[UUID, list[tuple[UUID, Decimal]]] = {}
    for line in order.lines:
        need = wanted.get(line.id, ZERO)
        if not line.is_stock or line.product_template_id is None or need <= ZERO:
            continue
        product = line.product_template_id
        if product not in loaded:
            loaded.add(product)
            whole = await core_api.stock.plan_draw_async(
                db,
                org_id,
                product,
                None,
                None,
                by_record=True,
                any_owner=False,
                expires_from=None,
                among_shelves=shelves,
            )
            for part in whole:
                if part.record_id is None or part.consumed <= ZERO:
                    continue
                grain = (product, part.location_id, part.lot_id, part.owner_id)
                grain_free[grain] = grain_free.get(grain, ZERO) + part.consumed
        plan = await core_api.stock.plan_draw_async(
            db,
            org_id,
            product,
            None,
            None,
            by_record=True,
            any_owner=False,
            expires_from=await line_expires_from(db, org_id, order, line),
            among_shelves=shelves,
        )
        remaining = need
        draws: list[tuple[UUID, Decimal]] = []
        for part in plan:
            if remaining <= ZERO:
                break
            if part.record_id is None or part.consumed <= ZERO:
                continue
            grain = (product, part.location_id, part.lot_id, part.owner_id)
            record_room = part.consumed - allocated_record.get(part.record_id, ZERO)
            grain_room = grain_free.get(grain, ZERO) - allocated_grain.get(grain, ZERO)
            take = min(record_room, grain_room, remaining)
            if take <= ZERO:
                continue
            draws.append((part.record_id, take))
            allocated_record[part.record_id] = (
                allocated_record.get(part.record_id, ZERO) + take
            )
            allocated_grain[grain] = allocated_grain.get(grain, ZERO) + take
            remaining -= take
        if draws:
            planned[line.id] = draws
    return planned


async def reserve(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    user_id: UUID,
    *,
    only: set[UUID] | None = None,
    cap: Mapping[UUID, Decimal] | None = None,
    place: UUID | None = None,
) -> ReserveOutcome:
    """Hold what is on the shelf for the order's unreserved lines, in one new WZ.

    Returns how many lines got goods, or that reserving waits: the order's own WZ
    back in draft can still hold or ship the goods, and one waiting for approval
    already holds what the lines need. Lines with nothing on the shelf wait.
    ``cap`` holds no more than it names for a line; ``place`` takes the goods from
    another place than the dispatch one. The order's documents are read back first, so
    a hold whose event has not arrived yet still counts and the stored quantities stay
    current. Raises ``sales_reservation_refused`` naming the line when a record the
    plan named is taken before the WZ confirms.
    """

    documents = await read_documents(db, org_id, order)
    await recompute(db, org_id, order)
    if any(doc.blocks_reserving for doc in documents):
        return ReserveOutcome(waiting_for_draft=True)
    place = place or await dispatch_location(db, org_id, order)
    if place is None:
        raise ServiceRejectionError('sales_no_dispatch_location')
    wanted: dict[UUID, Decimal] = {}
    any_wanted = False
    for line in order.lines:
        if only is not None and line.id not in only:
            continue
        need = line.quantity - line.quantity_delivered - line.quantity_reserved
        if cap is not None and line.id in cap:
            need = min(need, cap[line.id])
        if not line.is_stock or line.product_template_id is None or need <= ZERO:
            continue
        wanted[line.id] = need
        any_wanted = True
    planned = await allocate_lines(db, org_id, order, place, wanted)
    document_lines: list[DocumentLineCreate] = []
    for line in order.lines:
        draws = planned.get(line.id)
        if not draws or line.product_template_id is None:
            continue
        meta = line_meta(line)
        days = await min_days_left(
            db, org_id, order.partner_id, line.product_template_id
        )
        if days is not None:
            meta |= warehouse_api.shelf_life_meta(days)
        for record_id, quantity in draws:
            document_lines.append(
                DocumentLineCreate(
                    item_id=record_id,
                    product_template_id=line.product_template_id,
                    name=line.name,
                    expected_quantity=quantity,
                    uom_id=line.uom_id,
                    unit_price=line.unit_price,
                    tax_rate=line.tax_rate,
                    meta_data=meta,
                )
            )
    if not document_lines:
        waiting_approval = any(
            doc.status == 'PENDING_APPROVAL' and not doc.brings_back
            for doc in documents
        )
        if waiting_approval and not any_wanted:
            return ReserveOutcome(waiting_for_approval=True)
        return ReserveOutcome()
    data = DocumentCreate(
        type='OUT',
        partner_id=order.partner_id,
        source_location_id=place,
        scheduled_date=order.promised_date,
        external_reference=order.number[:100],
        notes=order.note,
        lines=document_lines,
        meta_data={MODULE: {'order_id': str(order.id), 'number': order.number}},
    )
    try:
        async with db.begin_nested():
            document = await warehouse_api.create_and_confirm_document_async(
                db,
                org_id,
                data,
                user_id,
                currency=order.currency,
                module=MODULE,
                hold_on_records_shelf=True,
            )
    except ServiceRejectionError as exc:
        if exc.key == 'document_partner_tax_id_required':
            raise
        taken = await _lines_taken_since(db, org_id, order, place, planned, wanted)
        raise ServiceRejectionError(
            'sales_reservation_refused', line=', '.join(taken) or order.number
        ) from exc
    order.documents.append(SalesOrderDocument(document_id=document.id))
    touch(order)
    await db.flush()
    await recompute(db, org_id, order)
    return ReserveOutcome(
        lines=len(planned),
        held={
            line_id: sum((quantity for _, quantity in parts), ZERO)
            for line_id, parts in planned.items()
        },
    )


async def _lines_taken_since(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    place: UUID | None,
    planned: dict[UUID, list[tuple[UUID, Decimal]]],
    wanted: Mapping[UUID, Decimal],
) -> list[str]:
    """The names of the lines whose plan has changed since it was drawn."""

    now = await allocate_lines(db, org_id, order, place, wanted)
    names = [
        line.name
        for line in order.lines
        if planned.get(line.id) and now.get(line.id, []) != planned.get(line.id)
    ]
    return names or [line.name for line in order.lines if line.id in planned]


async def release_all(
    db: AsyncSession, org_id: UUID, order: SalesOrder, user_id: UUID
) -> None:
    """Cancel every WZ of the order that has not shipped; what shipped stays shipped.

    A WZ being picked or packed is not changed under the warehouse: the refusal names the
    reason and the order stays as it was.
    """

    for link in order.documents:
        state = await warehouse_api.get_document_state_async(
            db, org_id, link.document_id
        )
        # A return on its way is the customer's goods coming back, not a hold.
        if (
            state is None
            or state.type == 'IN'
            or state.status in {'COMPLETED', 'CANCELLED'}
        ):
            continue
        try:
            await warehouse_api.cancel_document_async(
                db, org_id, link.document_id, MODULE, user_id
            )
        except DocumentChangeRefusedError as exc:
            raise ServiceRejectionError(
                'sales_line_in_warehouse', why=exc.reason
            ) from exc
    await recompute(db, org_id, order)


def locked_reason(
    line: SalesOrderLine,
    documents: list[DocumentRead],
    reserved: Decimal | None = None,
) -> str | None:
    """Why a confirmed order's line cannot change now, when it cannot."""

    if line.quantity_delivered > ZERO:
        return 'shipped'
    held = line.quantity_reserved if reserved is None else reserved
    if (
        any(
            doc.status == 'PENDING_APPROVAL' and not doc.brings_back
            for doc in documents
        )
        and held > ZERO
    ):
        return 'approval'
    return None
