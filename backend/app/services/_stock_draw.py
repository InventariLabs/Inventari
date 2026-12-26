"""A draw planned from the records: which record gives how much, in what order.

The records are the stock (ADR-022): what a draw takes is chosen from them and
the reservation rows of each (shelf, batch, owner). Every writer of a group
locks its anchor first (``lock_stock_async``), so while the caller holds it the
records and holds read here need no row lock of their own.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Numeric,
    Row,
    Select,
    and_,
    column,
    exists,
    func,
    literal,
    select,
    table,
    true,
    tuple_,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DrawQuestionDTO
from app.core.db_utils import in_ids
from app.core.open_package import OPENED_KEY
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.stock_anchor import StockAnchor
from app.models.stock_lot import StockLot
from app.models.stock_reservation import StockReservation
from app.services._stock_quant_query import (
    active_lot_predicate,
    earliest_lot_date,
    owner_predicate,
)
from app.services.analytics._common import org_today_async
from app.services.stock_strategy import resolve_removal_strategy

#: Places (a product on a shelf) one statement asks about; the bind parameters
#: of a statement are 32 767, and a place takes two.
_PLACES_PER_STATEMENT = 5000

#: ``(shelf, batch, owner)`` — what a reservation row holds stock of.
Grain = tuple[UUID, UUID | None, UUID | None]

#: A record a draw may choose from, read by column name: ``id``,
#: ``storage_location_id``, ``lot_id``, ``owner_id``, ``quantity``, ``expiry_date``.
_Candidate = Row[tuple[object, ...]]


@dataclass(frozen=True)
class RecordDraw:
    """How much one record gives to a draw, and what it has left afterwards.

    ``quantity`` is the take: the least of what the record holds, what its grain
    has free and what is still wanted. The caller writes the record down to
    ``remaining`` (an absolute write).
    """

    record_id: UUID
    storage_location_id: UUID
    lot_id: UUID | None
    owner_id: UUID | None
    quantity: Decimal
    remaining: Decimal
    #: The date FEFO ranked the record by: its batch's, else its own.
    expiry_date: date | None = None


@dataclass(frozen=True)
class DrawPlan:
    """What a draw takes, record by record, and what there was to take.

    ``free`` is all the candidates could give, not only what was asked for.
    ``on_shelf`` tells nothing there from nothing free: some record of the
    product holds stock at the place, whatever its batch, owner or holds.
    """

    draws: list[RecordDraw]
    free: Decimal
    on_shelf: bool


def records_in_removal_order(stmt: Any, strategy: str) -> Any:
    """Order a record query the way *strategy* hands stock out.

    An opened package goes first under either strategy, as it keeps worse than
    a sealed one. Then:

    FEFO: by ``earliest_lot_date`` of the record's batch, else by the record's
    own expiry date, undated stock last. FIFO: the oldest record first. The
    batch is joined either way, so a query can select that date.

    Both end on the record's id, so records written in one instant are taken in
    the same order by every plan.
    """
    stmt = stmt.outerjoin(StockLot, Item.lot_id == StockLot.id)
    opened_first = Item.meta_data.has_key(OPENED_KEY).is_(true()).desc()
    if strategy == 'FEFO':
        return stmt.order_by(
            opened_first,
            earliest_lot_date(Item.effective_expiry_date).asc().nulls_last(),
            Item.created_at.asc(),
            Item.id.asc(),
        )
    return stmt.order_by(opened_first, Item.created_at.asc(), Item.id.asc())


def _counted(quantity: Any) -> Any:
    """A record's quantity as the records' view counts it: NaN is not a number."""
    return func.nullif(quantity, literal(Decimal('NaN'), Numeric))


async def _held_by_grain_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None,
    except_document_id: UUID | None = None,
) -> dict[Grain, Decimal]:
    """What the reservation rows hold of the product, per (shelf, batch, owner).

    *except_document_id*'s own rows are left out: its hold is not held against
    it.
    """
    held = await _held_by_product_and_grain_async(
        db,
        organization_id,
        [product_template_id],
        storage_location_id,
        except_document_id,
    )
    return held.get(product_template_id, {})


async def _held_by_product_and_grain_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_ids: Sequence[UUID],
    storage_location_id: UUID | None,
    except_document_id: UUID | None = None,
) -> dict[UUID, dict[Grain, Decimal]]:
    """:func:`_held_by_grain_async` for many products in one read."""

    stmt = (
        select(
            StockAnchor.product_template_id,
            StockAnchor.storage_location_id,
            StockReservation.lot_id,
            StockReservation.owner_id,
            func.sum(StockReservation.quantity),
        )
        .join(StockAnchor, StockAnchor.id == StockReservation.anchor_id)
        .where(
            StockReservation.organization_id == organization_id,
            StockAnchor.product_template_id.in_(product_template_ids),
        )
        .group_by(
            StockAnchor.product_template_id,
            StockAnchor.storage_location_id,
            StockReservation.lot_id,
            StockReservation.owner_id,
        )
    )
    if storage_location_id is not None:
        stmt = stmt.where(StockAnchor.storage_location_id == storage_location_id)
    if except_document_id is not None:
        stmt = stmt.where(StockReservation.document_id != except_document_id)
    held: dict[UUID, dict[Grain, Decimal]] = {}
    for product, shelf, lot, owner, quantity in (await db.execute(stmt)).all():
        held.setdefault(product, {})[(shelf, lot, owner)] = quantity
    return held


async def records_by_grain_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None,
) -> dict[Grain, Decimal]:
    """What the product's records hold at the place, per (shelf, batch, owner).

    Every record counts whatever its batch's state: this backs holds, not draws.
    """
    stmt = (
        select(
            Item.storage_location_id,
            Item.lot_id,
            Item.owner_id,
            func.coalesce(func.sum(_counted(Item.quantity)), 0),
        )
        .where(
            Item.organization_id == organization_id,
            Item.template_id == product_template_id,
            Item.is_deleted.is_(False),
        )
        .group_by(Item.storage_location_id, Item.lot_id, Item.owner_id)
    )
    if storage_location_id is not None:
        stmt = stmt.where(Item.storage_location_id == storage_location_id)
    return {
        (shelf, lot, owner): quantity
        for shelf, lot, owner, quantity in (await db.execute(stmt)).all()
    }


#: The warehouse's document lines, declared by hand as Core cannot import the
#: module's model.
_LINES = table('document_lines', column('id'), column('item_id'))


async def _held_by_record_async(
    db: AsyncSession,
    organization_id: UUID,
    record_ids: Sequence[UUID],
    except_document_id: UUID | None,
) -> dict[UUID, Decimal]:
    """What reservation lines hold of each of these records by name."""

    stmt = (
        select(_LINES.c.item_id, func.sum(StockReservation.quantity))
        .join(_LINES, _LINES.c.id == StockReservation.document_line_id)
        .where(
            StockReservation.organization_id == organization_id,
            _LINES.c.item_id.in_(record_ids),
        )
        .group_by(_LINES.c.item_id)
    )
    if except_document_id is not None:
        stmt = stmt.where(StockReservation.document_id != except_document_id)
    return dict((await db.execute(stmt)).tuples().all())


def _unheld(
    records: Iterable[tuple[UUID, Grain, Decimal]], spoken_for: dict[UUID, Decimal]
) -> tuple[dict[UUID, Decimal], dict[Grain, Decimal]]:
    """What each record may still give by name, and their sum per grain."""

    unheld: dict[UUID, Decimal] = {}
    giving: dict[Grain, Decimal] = {}
    for record_id, grain, quantity in records:
        held = spoken_for.get(record_id, Decimal('0'))
        unheld[record_id] = max(quantity - held, Decimal('0'))
        giving[grain] = giving.get(grain, Decimal('0')) + unheld[record_id]
    return unheld, giving


def _free_to_draw(
    records: Sequence[_Candidate], held: dict[Grain, Decimal]
) -> dict[Grain, Decimal]:
    """What each grain of *records* has on hand less what is held of it."""

    left: dict[Grain, Decimal] = {}
    for record in records:
        grain = (record.storage_location_id, record.lot_id, record.owner_id)
        left[grain] = left.get(grain, Decimal('0')) + record.quantity
    for grain, on_hand in left.items():
        left[grain] = max(on_hand - held.get(grain, Decimal('0')), Decimal('0'))
    return left


def _standing_at(
    organization_id: UUID,
    storage_location_id: UUID | None,
    among_shelves: Sequence[UUID] | None,
) -> list[ColumnElement[bool]]:
    """The records with stock where a draw looks, whatever their product.

    A draw that names no place passes over the places at a partner.
    """
    from app.services.storage._partners import not_at_a_partner

    conditions = [
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
        _counted(Item.quantity) > 0,
    ]
    if storage_location_id is not None:
        conditions.append(Item.storage_location_id == storage_location_id)
    if among_shelves is not None:
        conditions.append(in_ids(Item.storage_location_id, among_shelves))
    if storage_location_id is None and among_shelves is None:
        conditions.append(not_at_a_partner(organization_id, Item.storage_location_id))
    return conditions


def _lasting(records: Sequence[_Candidate], expires_from: date) -> list[_Candidate]:
    """The records that expire no earlier; an undated one cannot be shown to."""

    return [
        record
        for record in records
        if record.expiry_date is not None and record.expiry_date >= expires_from
    ]


def _is_undated() -> ColumnElement[bool]:
    """No expiry date and no serial: nothing tells such a record apart."""
    return and_(Item.expiry_date.is_(None), Item.serial_number.is_(None))


def _narrow_to_kind[QueryT: Select[Any]](
    candidates: QueryT,
    *,
    lot_id: UUID | None,
    batchless: bool,
    undated: bool,
) -> QueryT:
    """Narrow a draw to its named batch, batchless stock or undated stock."""
    if undated:
        candidates = candidates.where(_is_undated())
    if lot_id is not None or batchless:
        candidates = candidates.where(
            Item.lot_id.is_(None)
            if batchless
            else Item.lot_id.is_not_distinct_from(lot_id)
        )
    return candidates


async def plan_draw_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None,
    quantity: Decimal | None,
    *,
    strategy: str | None = None,
    owner_id: UUID | None = None,
    any_owner: bool = False,
    lot_id: UUID | None = None,
    batchless: bool = False,
    undated: bool = False,
    require_active_lot: bool = True,
    except_document_id: UUID | None = None,
    among_shelves: Sequence[UUID] | None = None,
    expires_from: date | None = None,
) -> DrawPlan:
    """Plan a draw of *quantity* of a product from its records, in removal order.

    Without *strategy* the template's own applies, as in the taking call, so a
    plan cannot promise what the take would refuse.

    Candidates are the product's records at *storage_location_id* (every shelf
    when None) that hold stock in no batch or one whose effective status is
    ACTIVE. They are the organization's own goods by default, *owner_id*'s when
    named, anyone's with *any_owner*.

    *lot_id* narrows them to that batch, *batchless* to records in no batch,
    *undated* to records with no expiry date and no serial (what a summed search
    row stands for). *require_active_lot* False lifts the ACTIVE demand for a
    named batch (it requires *lot_id*): scrapping is what a recalled batch is
    for.

    A grain's free part is its records less its reservation rows
    (*except_document_id*'s own not counted). Its records give it in order, each
    the least of what it holds, what the grain has free and what is wanted.

    *among_shelves* restricts candidates to those shelves (a zone passes the
    shelves below it), in one FEFO or FIFO order across all of them.

    A draw naming neither *storage_location_id* nor *among_shelves* passes over
    the places at a partner (``services/storage/_partners.py``): their goods are
    the organization's stock but are offered to nobody else.

    *expires_from* leaves out records expiring earlier and undated ones, and
    ``free`` counts only what the rest can give.

    *quantity* None plans everything free. A short plan is not refused here;
    the caller decides.
    """
    if strategy is None:
        template = await db.scalar(
            select(ProductTemplate).where(ProductTemplate.id == product_template_id)
        )
        strategy = resolve_removal_strategy(template)
    place = [
        Item.template_id == product_template_id,
        *_standing_at(organization_id, storage_location_id, among_shelves),
    ]

    candidates = select(
        Item.id,
        Item.storage_location_id,
        Item.lot_id,
        Item.owner_id,
        Item.quantity,
        earliest_lot_date(Item.effective_expiry_date).label('expiry_date'),
    ).where(*place)
    if require_active_lot:
        candidates = candidates.where(
            active_lot_predicate(
                Item.lot_id, await org_today_async(db, organization_id)
            )
        )
    else:
        # Only a draw that names its batch may lift the demand.
        assert lot_id is not None, (
            'require_active_lot=False is for a draw that names its batch'
        )
    candidates = _narrow_to_kind(
        candidates, lot_id=lot_id, batchless=batchless, undated=undated
    )
    if not any_owner:
        candidates = candidates.where(owner_predicate(owner_id, Item.owner_id))
    records = (await db.execute(records_in_removal_order(candidates, strategy))).all()
    if not records:
        on_shelf = await db.scalar(select(exists().where(*place)))
        return DrawPlan(draws=[], free=Decimal('0'), on_shelf=bool(on_shelf))

    held = await _held_by_grain_async(
        db,
        organization_id,
        product_template_id,
        storage_location_id,
        except_document_id,
    )
    left = _free_to_draw(records, held)
    # A hold names its grain, not a record. Where only some records of a grain
    # will do, what a line holds of one by name is not free a second time.
    spoken_for: dict[UUID, Decimal] = {}
    if expires_from is not None:
        records = _lasting(records, expires_from)
        spoken_for = await _held_by_record_async(
            db, organization_id, [record.id for record in records], except_document_id
        )
    unheld, giving = _unheld(
        (
            (r.id, (r.storage_location_id, r.lot_id, r.owner_id), r.quantity)
            for r in records
        ),
        spoken_for,
    )
    free = sum(
        (min(left[grain], lasting) for grain, lasting in giving.items()), Decimal('0')
    )

    wanted = free if quantity is None else quantity
    draws: list[RecordDraw] = []
    for record in records:
        if wanted <= 0:
            break
        grain = (record.storage_location_id, record.lot_id, record.owner_id)
        take = min(unheld[record.id], left[grain], wanted)
        if take <= 0:
            continue
        left[grain] -= take
        wanted -= take
        draws.append(
            RecordDraw(
                record_id=record.id,
                storage_location_id=record.storage_location_id,
                lot_id=record.lot_id,
                owner_id=record.owner_id,
                quantity=take,
                remaining=record.quantity - take,
                expiry_date=record.expiry_date,
            )
        )
    return DrawPlan(draws=draws, free=free, on_shelf=True)


async def free_for_draws_async(
    db: AsyncSession,
    organization_id: UUID,
    questions: Sequence[DrawQuestionDTO],
) -> list[Decimal]:
    """``plan_draw_async(...).free`` for many questions at once, in their order.

    A fixed number of queries: questions that name a place are read together
    over all their shelves, and so are those that name none (which pass over the
    places at a partner).
    """
    answers = [Decimal('0')] * len(questions)
    if not questions:
        return answers
    today = await org_today_async(db, organization_id)
    shelves = [_shelves_asked(asked) for asked in questions]
    groups: dict[tuple[bool, bool], list[int]] = {}
    for index, asked in enumerate(questions):
        key = (shelves[index] is not None, asked.any_owner)
        groups.setdefault(key, []).append(index)
    for (names_a_place, any_owner), indices in groups.items():
        among = (
            list(set().union(*(shelves[i] or () for i in indices)))
            if names_a_place
            else None
        )
        records = await _records_of_products_async(
            db,
            organization_id,
            list({questions[i].product_template_id for i in indices}),
            among,
            any_owner=any_owner,
            today=today,
        )
        if not records:
            continue
        held = await _held_by_product_and_grain_async(
            db, organization_id, list(records), None
        )
        named = [
            record.id
            for i in indices
            if questions[i].expires_from is not None
            for record in records.get(questions[i].product_template_id, [])
        ]
        spoken_for = (
            await _held_by_record_async(db, organization_id, named, None)
            if named
            else {}
        )
        for i in indices:
            product = questions[i].product_template_id
            answers[i] = _free_for(
                questions[i],
                shelves[i],
                records.get(product, []),
                held.get(product, {}),
                spoken_for,
            )
    return answers


def _shelves_asked(asked: DrawQuestionDTO) -> frozenset[UUID] | None:
    """The shelves a question names, or None for a draw that names no place."""
    if asked.storage_location_id is None:
        return None if asked.among_shelves is None else frozenset(asked.among_shelves)
    named = frozenset({asked.storage_location_id})
    return named if asked.among_shelves is None else named & set(asked.among_shelves)


async def _records_of_products_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_ids: list[UUID],
    among_shelves: Sequence[UUID] | None,
    *,
    any_owner: bool,
    today: date,
) -> dict[UUID, list[_Candidate]]:
    """The records a draw may choose from, per product: ``plan_draw_async``'s."""
    stmt = (
        select(
            Item.template_id,
            Item.id,
            Item.storage_location_id,
            Item.lot_id,
            Item.owner_id,
            Item.quantity,
            earliest_lot_date(Item.effective_expiry_date).label('expiry_date'),
            _is_undated().label('undated'),
        )
        .outerjoin(StockLot, Item.lot_id == StockLot.id)
        .where(
            Item.template_id.in_(product_template_ids),
            *_standing_at(organization_id, None, among_shelves),
            active_lot_predicate(Item.lot_id, today),
        )
    )
    if not any_owner:
        stmt = stmt.where(owner_predicate(None, Item.owner_id))
    records: dict[UUID, list[_Candidate]] = {}
    for record in (await db.execute(stmt)).all():
        records.setdefault(record.template_id, []).append(record)
    return records


def _free_for(
    asked: DrawQuestionDTO,
    shelves: frozenset[UUID] | None,
    records: list[_Candidate],
    held: dict[Grain, Decimal],
    spoken_for: dict[UUID, Decimal],
) -> Decimal:
    records = [
        record
        for record in records
        if (shelves is None or record.storage_location_id in shelves)
        and record.storage_location_id not in asked.excluding_shelves
        and (asked.lot_id is None or record.lot_id == asked.lot_id)
        and (not asked.undated or record.undated)
    ]
    left = _free_to_draw(records, held)
    if asked.expires_from is not None:
        records = _lasting(records, asked.expires_from)
    _, giving = _unheld(
        (
            (r.id, (r.storage_location_id, r.lot_id, r.owner_id), r.quantity)
            for r in records
        ),
        spoken_for if asked.expires_from is not None else {},
    )
    return sum(
        (min(left[grain], lasting) for grain, lasting in giving.items()), Decimal('0')
    )


async def free_in_grains_async(
    db: AsyncSession,
    organization_id: UUID,
    grains: Iterable[tuple[UUID, Grain]],
) -> dict[tuple[UUID, Grain], Decimal]:
    """What each (product, grain) has free, for many at once: records less rows.

    As :func:`free_in_grain_async`, in one statement per chunk of places.
    """
    free = {key: Decimal('0') for key in grains}
    places = list({(template, grain[0]) for template, grain in free})
    for start in range(0, len(places), _PLACES_PER_STATEMENT):
        chunk = places[start : start + _PLACES_PER_STATEMENT]
        on_hand = (
            select(
                Item.template_id,
                Item.storage_location_id,
                Item.lot_id,
                Item.owner_id,
                func.coalesce(func.sum(_counted(Item.quantity)), 0),
                literal('on_hand').label('kind'),
            )
            .where(
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
                tuple_(Item.template_id, Item.storage_location_id).in_(chunk),
            )
            .group_by(
                Item.template_id,
                Item.storage_location_id,
                Item.lot_id,
                Item.owner_id,
            )
        )
        held = (
            select(
                StockAnchor.product_template_id,
                StockAnchor.storage_location_id,
                StockReservation.lot_id,
                StockReservation.owner_id,
                func.sum(StockReservation.quantity),
                literal('held').label('kind'),
            )
            .join(StockAnchor, StockAnchor.id == StockReservation.anchor_id)
            .where(
                StockReservation.organization_id == organization_id,
                tuple_(
                    StockAnchor.product_template_id, StockAnchor.storage_location_id
                ).in_(chunk),
            )
            .group_by(
                StockAnchor.product_template_id,
                StockAnchor.storage_location_id,
                StockReservation.lot_id,
                StockReservation.owner_id,
            )
        )
        for template, shelf, lot, owner, quantity, kind in (
            await db.execute(union_all(on_hand, held))
        ).all():
            key = (template, (shelf, lot, owner))
            if key in free:
                free[key] += quantity if kind == 'on_hand' else -quantity
    return free


async def free_in_grain_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    grain: Grain,
) -> Decimal:
    """What one grain has free: what its records hold less what its rows hold.

    Every record of the grain counts, whatever its batch's state: a change to a
    record takes off its own grain. Read under the group's anchor.
    """
    free = await free_in_grains_async(
        db, organization_id, [(product_template_id, grain)]
    )
    return free[(product_template_id, grain)]
