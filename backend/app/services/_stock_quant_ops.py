"""The stock service's writes: the anchor lock, the draw off the records, the movement pass.

- ``lock_stock_async``: the one order every operation that writes more than
  one group of stock locks in, on each group's anchor (``stock_anchors``);
- ``take_from_the_records_async``: a draw planned from the records under the
  anchors, the records written down and one movement per shelf, batch and owner;
- ``post_movement_async``: goods arriving, leaving or changing shelves, the
  records handed over stated and the movement written in one pass.

The records are the stock (ADR-022); a group's reservation rows are what is
promised out of it. Reads are in ``_stock_quant_query``, reservations in
``_stock_reservation``.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Uuid,
    and_,
    any_,
    bindparam,
    column,
    func,
    or_,
    select,
    tuple_,
    union,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import RecordPostDTO
from app.core.exceptions import ServiceRejectionError, StockUnavailableError
from app.core.money import quantise
from app.core.txn_memo import transaction_memo
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_unit_label,
    stated_quantity,
)
from app.models.product_template import ProductTemplate
from app.models.stock_anchor import StockAnchor
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.services._stock_draw import (
    DrawPlan,
    Grain,
    RecordDraw,
    free_in_grains_async,
    plan_draw_async,
)
from app.services._stock_quant_query import assert_lot_consumable_async
from app.services.stock_strategy import resolve_removal_strategy
from app.services.uom_service import STOCK_PLACES


async def _as_read(
    db: AsyncSession, product_template_id: UUID, numbers: dict[str, Decimal]
) -> tuple[str, dict[str, str]]:
    """The product's name, and *numbers* of it as a refusal states them.

    In the product's stock unit, in the reader's language.
    """
    name, symbol = (
        await db.execute(
            select(ProductTemplate.name, Uom.symbol)
            .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
            .where(ProductTemplate.id == product_template_id)
        )
    ).one()
    unit = f' {get_unit_label(symbol)}' if symbol else ''
    return name, {
        key: f'{stated_quantity(value)}{unit}' for key, value in numbers.items()
    }


async def _refuse(
    db: AsyncSession,
    code: str,
    key: str,
    product_template_id: UUID,
    storage_location_id: UUID,
    **numbers: Decimal,
) -> StockUnavailableError:
    """A refusal naming the product and place, with amounts as screens write them.

    It reaches the screen unchanged (a toast on a move or bulk edit), where the
    product name says which row blocked the batch.
    """
    product, amounts = await _as_read(db, product_template_id, numbers)
    location = await db.scalar(
        select(StorageLocation.name).where(StorageLocation.id == storage_location_id)
    )
    return StockUnavailableError(
        code,
        get_error_message(
            key,
            get_current_lang(),
            product=product,
            location=location or storage_location_id,
            **amounts,
        ),
        product_template_id=product_template_id,
        storage_location_id=storage_location_id,
    )


async def _create_anchors_async(
    db: AsyncSession,
    organization_id: UUID,
    shelves: list[tuple[UUID, UUID]],
) -> None:
    """Give each ``(product, shelf)`` group an anchor, in one statement, in key order."""
    await db.execute(
        pg_insert(StockAnchor)
        .values(
            [
                {
                    'organization_id': organization_id,
                    'product_template_id': tpl,
                    'storage_location_id': loc,
                }
                for tpl, loc in shelves
            ]
        )
        .on_conflict_do_nothing(
            index_elements=[
                'organization_id',
                'product_template_id',
                'storage_location_id',
            ]
        )
    )


async def anchor_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    shelves: Iterable[tuple[UUID, UUID]],
) -> dict[tuple[UUID, UUID], UUID]:
    """The anchor of each ``(product, shelf)`` group, created where it is missing.

    For a reservation row, which names its group by anchor; it takes no lock,
    as the groups were locked before the reservation read them.
    """
    shelves = sorted(set(shelves))
    if not shelves:
        return {}
    await _create_anchors_async(db, organization_id, shelves)
    rows = await db.execute(
        select(
            StockAnchor.product_template_id,
            StockAnchor.storage_location_id,
            StockAnchor.id,
        ).where(
            StockAnchor.organization_id == organization_id,
            tuple_(
                StockAnchor.product_template_id, StockAnchor.storage_location_id
            ).in_(shelves),
        )
    )
    return {(tpl, loc): anchor_id for tpl, loc, anchor_id in rows.all()}


async def _lock_anchors_async(
    db: AsyncSession,
    organization_id: UUID,
    templates: list[UUID],
    shelves: list[tuple[UUID, UUID]],
    reserved_for_document_id: UUID | None,
) -> set[tuple[UUID, UUID]]:
    """Create the named shelves' missing anchors, then lock the anchors in ``id`` order.

    ``FOR NO KEY UPDATE``: nothing updates an anchor, and the weaker lock still
    separates two writers of a group while letting through the ``FOR KEY SHARE``
    of a foreign key check.

    Returns the groups locked, as ``(product_template_id, storage_location_id)``.
    """
    if shelves:
        await _create_anchors_async(db, organization_id, shelves)
    if len(templates) + len(shelves) >= _MANY_GROUPS:
        return await _lock_many_anchors_async(
            db, organization_id, templates, shelves, reserved_for_document_id
        )
    conditions: list[Any] = []
    if templates:
        conditions.append(StockAnchor.product_template_id.in_(templates))
    if shelves:
        conditions.append(
            tuple_(
                StockAnchor.product_template_id, StockAnchor.storage_location_id
            ).in_(shelves)
        )
    if reserved_for_document_id is not None:
        from app.models.stock_reservation import StockReservation

        conditions.append(
            StockAnchor.id.in_(
                select(StockReservation.anchor_id).where(
                    StockReservation.document_id == reserved_for_document_id
                )
            )
        )
    if not conditions:
        return set()
    locked = await db.execute(
        select(StockAnchor.product_template_id, StockAnchor.storage_location_id)
        .where(StockAnchor.organization_id == organization_id, or_(*conditions))
        .order_by(StockAnchor.id)
        .with_for_update(key_share=True)
    )
    return {(tpl, shelf) for tpl, shelf in locked.all()}


#: From this many groups the lock takes two steps: with a long list the single
#: statement is planned as a walk of the whole table in ``id`` order, up to a
#: second at a few hundred thousand anchors.
_MANY_GROUPS = 24


async def _lock_many_anchors_async(
    db: AsyncSession,
    organization_id: UUID,
    templates: list[UUID],
    shelves: list[tuple[UUID, UUID]],
    reserved_for_document_id: UUID | None,
) -> set[tuple[UUID, UUID]]:
    """Lock the anchors of a long list of groups: find their ids by index, then lock those.

    The same anchors in the same ``id`` order as the single statement. Finding
    them without the ordering lets the planner use the indexes.
    """
    found: list[Any] = []
    if templates:
        found.append(
            select(StockAnchor.id).where(
                StockAnchor.organization_id == organization_id,
                StockAnchor.product_template_id.in_(templates),
            )
        )
    if shelves:
        named = (
            func.unnest(
                bindparam('named_products', [t for t, _ in shelves], ARRAY(Uuid)),
                bindparam('named_shelves', [loc for _, loc in shelves], ARRAY(Uuid)),
            )
            .table_valued(column('product_id', Uuid), column('shelf_id', Uuid))
            .render_derived(name='named')
        )
        found.append(
            select(StockAnchor.id)
            .join(
                named,
                and_(
                    StockAnchor.product_template_id == named.c.product_id,
                    StockAnchor.storage_location_id == named.c.shelf_id,
                ),
            )
            .where(StockAnchor.organization_id == organization_id)
        )
    if reserved_for_document_id is not None:
        from app.models.stock_reservation import StockReservation

        found.append(
            select(StockAnchor.id).where(
                StockAnchor.organization_id == organization_id,
                StockAnchor.id.in_(
                    select(StockReservation.anchor_id).where(
                        StockReservation.document_id == reserved_for_document_id
                    )
                ),
            )
        )
    ids = sorted(set((await db.scalars(union(*found))).all()))
    if not ids:
        return set()
    locked = await db.execute(
        select(StockAnchor.product_template_id, StockAnchor.storage_location_id)
        .where(StockAnchor.id == any_(bindparam('locked_ids', ids, ARRAY(Uuid))))
        .order_by(StockAnchor.id)
        .with_for_update(key_share=True)
    )
    return {(tpl, shelf) for tpl, shelf in locked.all()}


async def _consumed_place_id_async(
    db: AsyncSession, organization_id: UUID
) -> UUID | None:
    """The place an emptied record is filed under, or None while there is none.

    Memoised per transaction once found, as every lock of a product asks.
    """
    from app.models.storage_location import LocationUsage
    from app.services.storage._defaults import get_virtual_location_async

    known = transaction_memo(db, 'consumed_place', dict[UUID, UUID])
    if organization_id not in known:
        place = await get_virtual_location_async(
            db, str(organization_id), LocationUsage.CUSTOMER
        )
        if place is None:
            return None
        known[organization_id] = place.id
    return known[organization_id]


async def lock_stock_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    keys: Iterable[tuple[UUID, UUID | None]] = (),
    reserved_for_document_id: UUID | None = None,
) -> set[tuple[UUID, UUID]]:
    """Lock every group of stock an operation is about to write, at once, in one order.

    All are locked before the first write and in ``id`` order, so two operations
    writing several groups (a document's lines, the two ends of a move, a
    reservation that may draw on any shelf) queue instead of deadlocking.

    *keys* are ``(product_template_id, storage_location_id)`` pairs; a location
    of ``None`` means every shelf of the product, the grain of the cost layers.
    *reserved_for_document_id* adds the groups that document's reservations
    hold, on whatever shelf.

    The lock is on the group's anchor (``stock_anchors``), a row with no
    quantity. Anchors of named shelves are created first, so two first receipts
    to one shelf queue rather than race to insert. Every shelf of a product
    locks only the anchors that exist: a shelf without one holds none of it.

    Locking again what the transaction holds costs nothing. A key first locked
    later is taken after the others and can close a deadlock circle: the
    database then aborts one of the two, and no stock is written wrong.

    Returns the groups whose anchors are now locked.
    """
    keys = list(keys)
    templates = sorted({tpl for tpl, loc in keys if loc is None})
    named = {(tpl, loc) for tpl, loc in keys if loc is not None}
    if templates and (place := await _consumed_place_id_async(db, organization_id)):
        named |= {(tpl, place) for tpl in templates}
    shelves = sorted(named)
    held_templates, held_pairs = _held_locks(db)
    # Not asked for again: a document posting line by line names the same groups
    # from every layer.
    wanted_templates = [
        t for t in templates if (organization_id, t) not in held_templates
    ]
    wanted_shelves = [
        (t, loc) for t, loc in shelves if (organization_id, t, loc) not in held_pairs
    ]
    if wanted_templates or wanted_shelves or reserved_for_document_id is not None:
        locked = await _lock_anchors_async(
            db,
            organization_id,
            wanted_templates,
            wanted_shelves,
            reserved_for_document_id,
        )
        held_templates.update((organization_id, t) for t in wanted_templates)
        held_pairs.update((organization_id, t, loc) for t, loc in locked)
    # Held among those asked about: named shelves, and every held shelf of a
    # product named as a whole.
    held_of_the_products = _held_by_product(held_pairs, organization_id, templates)
    return held_of_the_products | {
        (t, loc) for t, loc in shelves if (organization_id, t, loc) in held_pairs
    }


def _held_by_product(
    held_pairs: set[tuple[UUID, UUID, UUID]],
    organization_id: UUID,
    templates: list[UUID],
) -> set[tuple[UUID, UUID]]:
    """The held groups of the named products, each on every shelf it is held on."""
    if not templates:
        return set()
    named = set(templates)
    return {
        (t, loc)
        for (org, t, loc) in held_pairs
        if org == organization_id and t in named
    }


def _held_locks(
    db: AsyncSession,
) -> tuple[set[tuple[UUID, UUID]], set[tuple[UUID, UUID, UUID]]]:
    """The anchors this transaction has locked: ``(org, product)`` taken as every
    shelf of the product, and ``(org, product, shelf)`` taken one by one.
    """
    return transaction_memo(db, 'stock_anchors_held', lambda: (set(), set()))


@dataclass(frozen=True)
class QuantConsumption:
    """How much a draw took off one grain: a batch, on a shelf, of an owner."""

    lot_id: UUID | None
    consumed: Decimal
    storage_location_id: UUID | None = None
    owner_id: UUID | None = None
    #: Set only on stock that carries no batch, one entry per date drawn:
    #: the date the records were received with. A batch's date is the batch's.
    expiry_date: date | None = None
    #: The first record the draw took from for this entry, batch or not: the
    #: record a line of that batch or date stands for.
    record_id: UUID | None = None


def _by_grain(draws: Iterable[RecordDraw]) -> dict[Grain, Decimal]:
    """How much the plan takes per (shelf, batch, owner), in the order first drawn on."""
    grains: dict[Grain, Decimal] = {}
    for draw in draws:
        grain = (draw.storage_location_id, draw.lot_id, draw.owner_id)
        grains[grain] = grains.get(grain, Decimal('0')) + draw.quantity
    return grains


async def _plan_under_the_anchors_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None,
    quantity: Decimal | None,
    *,
    strategy: str,
    owner_id: UUID | None = None,
    any_owner: bool = False,
    lot_id: UUID | None = None,
    batchless: bool = False,
    undated: bool = False,
    require_active_lot: bool = True,
    file_when_emptied: bool = False,
    expires_from: date | None = None,
) -> DrawPlan:
    """Lock the groups a draw may take from, then plan it from their records.

    With every shelf of the product, a shelf first stocked after the lock has
    an anchor the lock never saw, yet the plan reads its stock once committed.
    So unheld shelves the plan drew on are locked by name and the plan read
    again (a key taken late, see ``lock_stock_async``). A draw that files
    emptied records locks the Consumed place here, with its shelf.
    """
    keys: list[tuple[UUID, UUID | None]] = [(product_template_id, storage_location_id)]
    if file_when_emptied and (
        place := await _consumed_place_id_async(db, organization_id)
    ):
        keys.append((product_template_id, place))
    held = await lock_stock_async(db, organization_id, keys=keys)
    while True:
        plan = await plan_draw_async(
            db,
            organization_id,
            product_template_id,
            storage_location_id,
            quantity,
            strategy=strategy,
            owner_id=owner_id,
            any_owner=any_owner,
            lot_id=lot_id,
            batchless=batchless,
            undated=undated,
            require_active_lot=require_active_lot,
            expires_from=expires_from,
        )
        unheld = {
            (product_template_id, draw.storage_location_id) for draw in plan.draws
        } - held
        if not unheld:
            return plan
        held |= await lock_stock_async(db, organization_id, keys=sorted(unheld))


async def _write_the_planned_records_async(
    db: AsyncSession,
    organization_id: UUID,
    plan: DrawPlan,
    *,
    user_id: UUID | None,
    source_document_id: UUID | None,
    history_changes: dict[str, Any] | None,
    file_when_emptied: bool = False,
) -> None:
    """Write each record of the plan down to its new number, one update each.

    Through the items service, so the period guard, interceptors and history
    apply. Its posting is off (``post_the_change=False``), as the draw writes
    the movements per shelf and batch, and so is valuation: the draw's cost is
    the caller's to post. *file_when_emptied* files an emptied record under
    Consumed.
    """
    from app.schemas.item import ItemQuantityUpdate
    from app.services.items import get_by_id_for_update_async, update_quantity

    for draw in plan.draws:
        record = await get_by_id_for_update_async(db, organization_id, draw.record_id)
        if record is None:
            # Unreachable: every writer of the group holds the anchor the plan
            # was read behind.
            raise ServiceRejectionError('item_not_found')
        held = record.quantity or Decimal('0')
        await update_quantity(
            db,
            record,
            ItemQuantityUpdate(quantity=held - draw.quantity),
            user_id=user_id,
            source_document_id=source_document_id,
            history_changes=history_changes,
            sync_valuation=False,
            post_the_change=False,
            file_when_emptied=file_when_emptied,
        )


async def take_from_the_records_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None,
    quantity: Decimal,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
    *,
    batchless: bool = False,
    undated: bool = False,
    require_active_lot: bool = True,
    any_owner: bool = False,
    removal_strategy: str | None = None,
    user_id: UUID | None = None,
    source_document_id: UUID | None = None,
    history_changes: dict[str, Any] | None = None,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    file_when_emptied: bool = False,
    expires_from: date | None = None,
) -> list[QuantConsumption]:
    """Take ``quantity`` off the records the draw plan names, one write each.

    The draw is planned under the anchors (``plan_draw_async``: removal
    strategy order, only what each grain has free of its reservation rows).
    The records are written, and one movement off the shelf per shelf, batch,
    owner and date drawn, naming ``reference_type`` and ``reference_id``.
    Returns what was taken, grain by grain.

    *storage_location_id* None draws on every shelf of the product in one
    removal order. *removal_strategy* overrides the product's.

    Owner scope (``docs/subsystems/STOCK.md``): a named ``owner_id`` takes only
    that owner's goods, ``any_owner`` whatever stands there (a production run
    consumes what is physically there), neither the organization's own.

    Refusals on one shelf use the codes a user reads (``NO_STOCK``,
    ``ALL_HELD``, ``NOT_ENOUGH``), on every shelf
    ``stock_insufficient_for_template`` (a ``ValueError``); nothing is written
    unless all of it can be. ``lot_id`` takes that batch and no other, and
    ``require_active_lot`` False lets a scrap take a held one.

    *expires_from* takes only records that last to that day.
    *file_when_emptied* (a production run) files a record taken to nothing
    under the Consumed place, off the products list.
    """
    if storage_location_id is None and quantity <= 0:
        return []
    # One number for the records and their movement. Left finer than stock keeps,
    # each is rounded by its own column, and half a step takes them apart. What
    # rounds to nothing stays as it is, for the movement to refuse.
    quantity = quantise(quantity, STOCK_PLACES) or quantity
    template = await db.scalar(
        select(ProductTemplate).where(ProductTemplate.id == product_template_id)
    )
    strategy = resolve_removal_strategy(template, override=removal_strategy)
    if lot_id is None:
        # The lift is about the named batch — a draw that follows the
        # strategy always honours the removal guard, scrap included.
        require_active_lot = True
    if lot_id is not None and require_active_lot:
        await assert_lot_consumable_async(db, lot_id, organization_id)

    plan = await _plan_under_the_anchors_async(
        db,
        organization_id,
        product_template_id,
        storage_location_id,
        quantity,
        strategy=strategy,
        owner_id=owner_id,
        any_owner=any_owner,
        lot_id=lot_id,
        batchless=batchless,
        undated=undated,
        require_active_lot=require_active_lot,
        file_when_emptied=file_when_emptied,
        expires_from=expires_from,
    )
    if storage_location_id is None:
        if plan.free < quantity:
            product, amounts = await _as_read(
                db,
                product_template_id,
                {'requested': quantity, 'available': plan.free},
            )
            raise ServiceRejectionError(
                'stock_insufficient_for_template',
                product=product,
                requested=amounts['requested'],
                available=amounts['available'],
            )
    elif not plan.draws:
        raise await _refuse(
            db,
            StockUnavailableError.ALL_HELD
            if plan.on_shelf
            else StockUnavailableError.NO_STOCK,
            'stock_all_batches_held' if plan.on_shelf else 'stock_none_at_location',
            product_template_id,
            storage_location_id,
        )
    elif plan.free < quantity:
        raise await _refuse(
            db,
            StockUnavailableError.NOT_ENOUGH,
            'stock_not_enough',
            product_template_id,
            storage_location_id,
            available=plan.free,
            requested=quantity,
        )

    await _write_the_planned_records_async(
        db,
        organization_id,
        plan,
        user_id=user_id,
        source_document_id=source_document_id,
        history_changes=history_changes,
        file_when_emptied=file_when_emptied,
    )
    return await _move_off_the_shelves_async(
        db,
        organization_id,
        product_template_id,
        plan.draws,
        user_id=user_id,
        reference_type=reference_type,
        reference_id=reference_id,
    )


async def _move_off_the_shelves_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    draws: Iterable[RecordDraw],
    *,
    user_id: UUID | None,
    reference_type: str | None,
    reference_id: UUID | None,
) -> list[QuantConsumption]:
    """One movement off the shelf per shelf, batch and owner the records gave up, in the order first drawn on.

    A movement names no record: two records of one batch leaving together are
    that batch leaving, which a recall follows. Stock of different owners or
    dates moves separately, and the answer keeps owners apart, as a consignor's
    share is the caller's to settle.
    """
    from app.services import stock_moves_service

    draws = list(draws)
    moves: dict[tuple[UUID, UUID | None, UUID | None, date | None], Decimal] = {}
    first_record: dict[tuple[UUID, UUID | None, UUID | None, date | None], UUID] = {}
    for draw in draws:
        key = (draw.storage_location_id, draw.lot_id, draw.owner_id, draw.expiry_date)
        moves[key] = moves.get(key, Decimal('0')) + draw.quantity
        first_record.setdefault(key, draw.record_id)
    for (shelf, batch, owner, expiry), amount in moves.items():
        await stock_moves_service.create_async(
            db,
            organization_id=organization_id,
            product_template_id=product_template_id,
            from_location_id=shelf,
            quantity=amount,
            lot_id=batch,
            owner_id=owner,
            expiry_date=expiry,
            reference_type=reference_type,
            reference_id=reference_id,
            created_by=user_id,
        )
    # A batch's date is the batch's, so its grain stays one entry; batchless
    # goods are told apart by the date they were received with.
    consumed: dict[tuple[UUID, UUID | None, UUID | None, date | None], Decimal] = {}
    records: dict[tuple[UUID, UUID | None, UUID | None, date | None], UUID] = {}
    for (shelf, batch, owner, expiry), amount in moves.items():
        key = (shelf, batch, owner, expiry if batch is None else None)
        consumed[key] = consumed.get(key, Decimal('0')) + amount
        records.setdefault(key, first_record[(shelf, batch, owner, expiry)])
    return [
        QuantConsumption(
            lot_id=batch,
            consumed=amount,
            storage_location_id=shelf,
            owner_id=owner,
            expiry_date=expiry,
            record_id=records.get((shelf, batch, owner, expiry)),
        )
        for (shelf, batch, owner, expiry), amount in consumed.items()
    ]


#: Where a pass that asks its shortage question once, at its end, keeps
#: ``(product, grain, quantity)`` per movement off a grain.
_ASKED_AT_THE_END = 'grains_asked_at_the_end'


async def _refuse_a_grain_left_short_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    grain: Grain,
    quantity: Decimal,
) -> None:
    """Refuse goods leaving a grain whose reservation rows they leave uncovered.

    The grain is a shelf, a batch and an owner. Asked after the records are
    stated: records less reservation rows must not be below zero, or an order's
    hold stands on goods that are gone. The caller's transaction takes the
    records back.

    Inside :func:`ask_what_each_grain_has_free_once` the question is kept for
    the end of that block.
    """
    if grain[0] is None:
        return
    session = getattr(db, 'sync_session', None)
    asked: list[tuple[UUID, Grain, Decimal]] | None = (
        session.info.get(_ASKED_AT_THE_END) if session is not None else None
    )
    if asked is not None:
        asked.append((product_template_id, grain, quantity))
        return
    await _refuse_grains_left_short_async(
        db, organization_id, [(product_template_id, grain, quantity)]
    )


async def _refuse_grains_left_short_async(
    db: AsyncSession,
    organization_id: UUID,
    movements: Sequence[tuple[UUID, Grain, Decimal]],
) -> None:
    """The refusal of :func:`_refuse_a_grain_left_short_async`, for many movements in one read.

    Names the first grain, in the order moved, that ended below zero;
    *requested* is everything that left it.
    """
    requested: dict[tuple[UUID, Grain], Decimal] = {}
    for template_id, grain, quantity in movements:
        key = (template_id, grain)
        requested[key] = requested.get(key, Decimal('0')) + quantity
    free = await free_in_grains_async(db, organization_id, requested)
    for (template_id, grain), taken in requested.items():
        left = free[(template_id, grain)]
        if left < 0:
            raise await _refuse(
                db,
                StockUnavailableError.NOT_ENOUGH,
                'stock_not_enough',
                template_id,
                grain[0],
                available=max(left + taken, Decimal('0')),
                requested=taken,
            )


@asynccontextmanager
async def ask_what_each_grain_has_free_once(
    db: AsyncSession, organization_id: UUID
) -> AsyncIterator[None]:
    """Ask the shortage question of a pass's movements once, when its lines are done.

    For corrections and adjustments, which move stock line by line: a grain a
    later line brought back above zero is not refused for having dipped. The
    same error is raised from the end of this block. Nesting joins the outer
    block.
    """
    info = db.sync_session.info
    if _ASKED_AT_THE_END in info:
        yield
        return
    asked: list[tuple[UUID, Grain, Decimal]] = []
    info[_ASKED_AT_THE_END] = asked
    try:
        yield
    finally:
        info.pop(_ASKED_AT_THE_END, None)
    await _refuse_grains_left_short_async(db, organization_id, asked)


async def _write_the_records(
    db: AsyncSession,
    organization_id: UUID,
    records: Sequence[RecordPostDTO],
    user_id: UUID | None,
) -> None:
    """State the records' numbers through the items service, locks held.

    The guarded path (inventory-period gate, interceptors, audit trail); the
    quantity is absolute.
    """
    if not records:
        return
    from app.schemas.item import ItemQuantityUpdate
    from app.services.items import get_by_id_for_update_async, update_quantity

    for record in records:
        item = await get_by_id_for_update_async(db, organization_id, record.item_id)
        if item is None:
            raise ServiceRejectionError('item_not_found')
        await update_quantity(
            db=db,
            item=item,
            quantity_update=ItemQuantityUpdate(quantity=record.new_quantity),
            user_id=user_id,
            source_document_id=record.source_document_id,
            history_changes=record.history,
            # This pass writes the movement; the posting would write it twice.
            post_the_change=False,
            file_when_emptied=record.file_when_emptied,
        )


async def post_movement_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    quantity: Decimal,
    *,
    from_location_id: UUID | None = None,
    to_location_id: UUID | None = None,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
    require_active_lot: bool = True,
    reference_type: str,
    reference_id: UUID,
    created_by: UUID | None = None,
    records: Sequence[RecordPostDTO] = (),
) -> list[QuantConsumption]:
    """State the records handed over and write the movement — one pass.

    A record written without its movement, or the reverse, is what the
    reconciliation's shelf-versus-ledger pair measures. Both are written here
    under anchor locks taken up front, so doors never change *records* before
    the locks.

    *to* only is goods arriving, *from* only goods leaving, both a change of
    shelf.

    What leaves is the grain named (shelf *from*, batch *lot_id*, None for
    batch-less stock, owner *owner_id*), which must still cover its reservation
    rows once the records are stated, or the pass refuses (``NOT_ENOUGH``) and
    the caller's transaction takes it back. *require_active_lot* applies to a
    named batch only: a held batch may be carried into quarantine, not
    consumed. *owner_id* is whose goods move, at both ends; None is the
    organization's own.

    *records* are not summed against *quantity* shelf by shelf, because the
    call does not see every record a movement stands for: a door that opens a
    record (a receipt, what a run makes) or carries a whole one to another
    shelf writes it itself and passes no post for it. Such a sum would refuse
    those postings and say nothing about the write made outside. The equality
    is held over generated sequences of operations instead, in
    ``tests/integration/test_the_stock_posting_invariants_hold.py``.

    Valuation is the caller's: what a movement costs depends on who moves it.
    Returns what was posted.
    """
    if from_location_id is None and to_location_id is None:
        # The caller's bug, not a refusal a user could meet.
        raise TypeError('post_movement_async needs from_location_id or to_location_id')

    # Both ends before either is written, or opposite moves A to B and B to A
    # deadlock.
    await lock_stock_async(
        db,
        organization_id,
        keys=[
            (product_template_id, location)
            for location in (from_location_id, to_location_id)
            if location is not None
        ],
    )

    if from_location_id is not None and lot_id is not None and require_active_lot:
        await assert_lot_consumable_async(db, lot_id, organization_id)

    # Stated inside the locks, with the movement they are one operation with.
    await _write_the_records(db, organization_id, records, created_by)
    if from_location_id is not None:
        await _refuse_a_grain_left_short_async(
            db,
            organization_id,
            product_template_id,
            (from_location_id, lot_id, owner_id),
            quantity,
        )

    from app.services import stock_moves_service

    await stock_moves_service.record_async(
        db,
        organization_id=organization_id,
        product_template_id=product_template_id,
        quantity=quantity,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        lot_id=lot_id,
        owner_id=owner_id,
        reference_type=reference_type,
        reference_id=reference_id,
        created_by=created_by,
    )
    return [
        QuantConsumption(
            lot_id=lot_id,
            consumed=quantity,
            storage_location_id=from_location_id or to_location_id,
            owner_id=owner_id,
        )
    ]
