from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal
from uuid import UUID

from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError, StockUnavailableError
from app.core.import_run import current_import
from app.core.logging import get_logger
from app.core.money import quantise
from app.core.txn_memo import records_locked
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.stock_move import StockMoveReferenceType
from app.models.storage_location import LocationUsage
from app.schemas.validators import QUANTITY_MAX
from app.services._stock_draw import free_in_grain_async, records_by_grain_async
from app.services._stock_quant_ops import _refuse, lock_stock_async
from app.services._stock_quant_query import assert_lot_consumable_async
from app.services.assistant_stock_guard import refuse_stock_change_by_assistant
from app.services.storage._defaults import get_virtual_location_async
from app.services.uom_service import STOCK_PLACES

logger = get_logger(__name__)


async def _adopt_card_async(
    db: AsyncSession, item: Item, *, user_id: UUID | None
) -> UUID:
    """Give a record without a card the card its ledger writes need.

    The card is resolved, or minted, from the record's own words as on create,
    so two records of one hand-named product share a card. The bind refuses a
    record kept in another unit than the card's and fills in a missing one
    (``bind_item_to_template_async``).

    Returns the adopted card's id. What the record holds is not posted here:
    see :func:`post_opening_balance_async`.
    """
    from app.services.items._bind_template import bind_item_to_template_async
    from app.services.items._create import _default_piece_uom_id_async
    from app.services.items._query_get import get_by_id_async
    from app.services.items._template import resolve_template_default_async

    # A minted card inherits the record's unit, or the organization's piece
    # unit when the record names none, so it can say what it is counted in.
    uom_id = item.uom_id
    if uom_id is None:
        uom_id = await _default_piece_uom_id_async(db, item.organization_id)
    adopted, _created, _changes = await resolve_template_default_async(
        db,
        {
            'name': item.name,
            'brand': item.brand,
            'barcode': item.barcode,
            'uom_id': uom_id,
        },
        item.organization_id,
    )
    live = await get_by_id_async(db, item.organization_id, item.id)
    if live is None:
        raise ServiceRejectionError('item_not_found')
    await bind_item_to_template_async(
        db, live, item.organization_id, adopted.id, user_id=user_id
    )
    return adopted.id


async def post_opening_balance_async(
    db: AsyncSession,
    item: Item,
    *,
    template_id: UUID,
    quantity: Decimal,
    user_id: UUID | None,
    location_id: UUID | None = None,
    sync_valuation: bool = True,
) -> None:
    """Post the stock a record already holds into the ledger it just joined.

    Writes a movement marked ``opening_balance`` and, with *sync_valuation*,
    the cost layer the reconciliation report measures the shelf against: at
    the organization's own rate, or marked ``unknown`` where there is none.
    A caller that writes its own valuation passes ``False``.

    Every door that gives a record its card posts the opening here, the
    documents executor (through ``core_api.items``) included.

    *quantity* is what the record held before the door changed it, in the
    record's own unit, and lands in the card's. *location_id* defaults to the
    record's shelf; with no shelf at all nothing is posted.
    """
    from app.services.stock_moves_service import create_async as create_move_async
    from app.services.uom_service import to_stock_uom_async
    from app.services.valuation_service import ValuationService

    location_id = location_id or item.storage_location_id
    if quantity <= 0 or location_id is None:
        return
    stock_quantity = await to_stock_uom_async(
        db, item.organization_id, template_id, quantity, item.uom_id
    )
    await create_move_async(
        db,
        organization_id=item.organization_id,
        product_template_id=template_id,
        to_location_id=location_id,
        quantity=stock_quantity,
        owner_id=item.owner_id,
        reference_type=StockMoveReferenceType.OPENING_BALANCE,
        reference_id=item.id,
        created_by=user_id,
    )
    if sync_valuation:
        await ValuationService.record_receipt_by_id_async(
            db,
            item.organization_id,
            template_id,
            stock_quantity,
            None,
            item_id=item.id,
        )


async def adopt_card_with_opening_async(
    db: AsyncSession,
    item: Item,
    *,
    holding: Decimal,
    user_id: UUID | None,
    sync_valuation: bool = True,
) -> UUID:
    """Bring a record without a card into the register, card first.

    The ledger is keyed by the card, so the card comes before the opening.
    *holding* is what the record held before the door changed it, posted on
    the record's shelf. A door that needs only the card posts the opening
    too, or the register would miss stock the record states.

    Returns the adopted card's id.
    """
    template_id = await _adopt_card_async(db, item, user_id=user_id)
    await post_opening_balance_async(
        db,
        item,
        template_id=template_id,
        quantity=holding,
        sync_valuation=sync_valuation,
        user_id=user_id,
    )
    return template_id


#: The outflows that consume the goods. Only these need the batch active: a
#: recalled batch may be thrown away, and a quantity edit is a correction.
_CONSUMING = frozenset({ItemAction.USED.value})


async def _refuse_a_short_named_batch_async(
    db: AsyncSession,
    item: Item,
    template_id: UUID,
    lot_id: UUID,
    take: Decimal,
) -> None:
    """Refuse a shortage counted on one batch that the batch cannot give.

    A count that names its batch corrects no other: the removal strategy could
    take the shortage off goods the counter did not look at. So a batch without
    a record on the shelf, or left with less than its reservations hold, is an
    error. Asked after the record's new number is set.
    """
    location_id = item.storage_location_id
    grain = (location_id, lot_id, item.owner_id)
    left = await free_in_grain_async(db, item.organization_id, template_id, grain)
    if left >= 0:
        return
    on_hand = await records_by_grain_async(
        db, item.organization_id, template_id, location_id
    )
    if grain not in on_hand:
        raise await _refuse(
            db,
            StockUnavailableError.NO_STOCK,
            'stock_none_at_location',
            template_id,
            location_id,
        )
    raise await _refuse(
        db,
        StockUnavailableError.NOT_ENOUGH,
        'stock_not_enough',
        template_id,
        location_id,
        available=max(left + take, Decimal('0')),
        requested=take,
    )


def _as_an_import_writes_it(reference_type: str) -> tuple[str, str | None]:
    """A movement's source, and the reason an import's correction keeps.

    A number a file import overwrites is the import's movement. A correction
    keeps that as its reason, which leaves it out of what was received and
    issued. A source that names a document or a count stays as it is.
    """
    correction = StockMoveReferenceType.CORRECTION.value
    by_hand = (StockMoveReferenceType.ITEM.value, correction)
    if current_import() is None or reference_type not in by_hand:
        return reference_type, None
    restated = correction if reference_type == correction else None
    return StockMoveReferenceType.IMPORT.value, restated


async def _post_the_change_async(
    db: AsyncSession,
    item: Item,
    old_quantity: Decimal | None,
    new_quantity: Decimal | None,
    *,
    sync_valuation: bool = True,
    unit_cost: Decimal | None = None,
    outflow_reason: str | None = None,
    stated_reason: str | None = None,
    lot_id: UUID | None = None,
    move_reference_type: str = 'item',
    move_reference_id: UUID | None = None,
    user_id: UUID | None = None,
    internal: bool = False,
    move_note: str | None = None,
) -> None:
    """Write the movement and the cost of a change to a record's number.

    The record is the state, ``StockMove`` the journal that explains each
    change to it, and the valuation layers say what it cost. Every quantity
    change path posts here, whatever modules the organization has enabled.
    A record without a card adopts one first, with its stock posted as an
    opening. A record that names no shelf posts nothing.

    *sync_valuation* also records the cost; pass ``False`` when the caller
    records it itself (the document executor). *unit_cost* values a receipt;
    without it the organization's own rate applies.

    The movement names the record's own batch. *lot_id* is for a caller that
    counted a batch: that batch takes the change in both directions, and a
    shortage on it is an error (:func:`_refuse_a_short_named_batch_async`).

    *move_reference_type* and *move_reference_id* say what the movement came
    from, a stock take for example; by default it is an edit and points at the
    item. *move_note* is what the caller wrote about why.

    *outflow_reason* is why the stock leaves, where the caller knows it. It
    goes onto the outgoing layer, from which the waste report tells a use from
    a disposal; a use needs the record's batch ACTIVE. A plain quantity edit
    passes nothing, because nobody said why. *stated_reason* is for the
    movement alone: an "other" removal is costed as a use.

    *internal* marks a receipt the organization did not buy, such as a number
    corrected upwards: the layer holds the stock and its value, but the
    spending reports leave it out.
    """
    if item.storage_location_id is None:
        return

    old = old_quantity or Decimal('0')
    new = new_quantity or Decimal('0')
    delta = new - old

    if delta == 0:
        return

    from app.services.stock_moves_service import create_async as create_move_async
    from app.services.valuation_service import ValuationService

    org_id: UUID = item.organization_id
    location_id: UUID = item.storage_location_id
    template_id = item.template_id
    if template_id is None:
        # The ledger is keyed by the card, so the card comes first. The stock
        # the record already held is posted as an opening, apart from the
        # movement for the delta below.
        template_id = await adopt_card_with_opening_async(
            db, item, holding=old, user_id=user_id, sync_valuation=sync_valuation
        )
    abs_delta = abs(delta)
    source, restated = _as_an_import_writes_it(move_reference_type)
    named_lot = lot_id
    lot_id = named_lot if named_lot is not None else item.lot_id

    if delta > 0:
        if sync_valuation:
            # A cost of zero or none is no price: the organization's own rate
            # applies.
            await ValuationService.record_receipt_by_id_async(
                db,
                org_id,
                template_id,
                delta,
                unit_cost if unit_cost is not None and unit_cost > 0 else None,
                internal=internal,
                item_id=item.id,
            )
        await create_move_async(
            db,
            organization_id=org_id,
            product_template_id=template_id,
            to_location_id=location_id,
            quantity=delta,
            lot_id=lot_id,
            owner_id=item.owner_id,
            reason=restated or outflow_reason,
            reference_type=source,
            reference_id=move_reference_id or item.id,
            created_by=user_id,
            note=move_note,
        )
        return

    if named_lot is not None:
        # Counting is not consuming, so a batch on hold may still be
        # corrected, but only out of what it has.
        await _refuse_a_short_named_batch_async(
            db, item, template_id, named_lot, abs_delta
        )
    elif item.lot_id is not None and outflow_reason in _CONSUMING:
        await assert_lot_consumable_async(db, item.lot_id, org_id)
    if sync_valuation:
        await ValuationService.post_delivery_by_id_async(
            db,
            org_id,
            template_id,
            abs_delta,
            reason=outflow_reason,
            item_id=item.id,
        )
    await create_move_async(
        db,
        organization_id=org_id,
        product_template_id=template_id,
        from_location_id=location_id,
        quantity=abs_delta,
        lot_id=lot_id,
        owner_id=item.owner_id,
        reason=restated or stated_reason or outflow_reason,
        reference_type=source,
        reference_id=move_reference_id or item.id,
        created_by=user_id,
        note=move_note,
    )


#: What a change to a record's number depends on: the number and its grain.
_RECORD_GRAIN = ['quantity', 'template_id', 'storage_location_id', 'lot_id', 'owner_id']


async def lock_record_stock_async(
    db: AsyncSession,
    item: Item,
    *,
    read_again: Sequence[str] = _RECORD_GRAIN,
    filed_under: LocationUsage | None = None,
) -> None:
    """Lock the stock a change to *item* writes, then read the record again.

    The group's anchor is locked first: every writer of the group takes it.
    Then the record's own row, the only lock a record without a card has. The
    row is taken ``FOR NO KEY UPDATE``, so it does not block a document line
    whose foreign key names the record, nor deadlock with it.

    A door that works out the new number from the old one calls this before it
    reads ``item.quantity``, or two writers would both start from the same
    number. *read_again* names what is read under the lock, by default the
    number and the grain. The posting reads only the number, since its caller
    may have just set the batch or shelf; a caller that already knows the
    number it replaces passes nothing and takes the anchor alone.

    *filed_under* is for a door that uses the record up and files it under the
    organization's virtual place of that usage. That place's anchor is locked
    here together with the shelf's; taken later, it could deadlock with an
    operation that holds it and waits for the shelf.
    """
    if item.template_id is not None and item.storage_location_id is not None:
        keys = [(item.template_id, item.storage_location_id)]
        if filed_under is not None and (
            place := await get_virtual_location_async(
                db, str(item.organization_id), filed_under
            )
        ):
            keys.append((item.template_id, place.id))
        await lock_stock_async(db, item.organization_id, keys=keys)
    held = records_locked(db)
    if (item.organization_id, item.id) in held:
        # Already read under this transaction's lock, which nobody else can
        # write past.
        return
    if read_again and sa_inspect(item).persistent:
        # ``Item.version`` is read again too: the write is checked against
        # it, and a version from before the lock would refuse a door that
        # waited here for another writer.
        await db.refresh(
            item,
            attribute_names=[*read_again, 'version'],
            with_for_update={'key_share': True},
        )
        held.add((item.organization_id, item.id))


async def _refuse_what_the_grain_cannot_give_async(
    db: AsyncSession, item: Item, take: Decimal, *, unwritten: Decimal = Decimal('0')
) -> None:
    """Refuse a decrease that leaves the record's grain below its holds.

    The grain is the record's shelf, batch and owner. Asked after the record's
    new number is set: what the grain's records hold, less what its
    reservation rows hold, must not be below zero. The refusal does not look
    for the shortage in another batch, and the caller's transaction takes the
    number back.

    *unwritten* is a decrease only being foreseen, taken off here instead of
    off the record.
    """
    if item.template_id is None or item.storage_location_id is None:
        return
    grain = (item.storage_location_id, item.lot_id, item.owner_id)
    left = await free_in_grain_async(db, item.organization_id, item.template_id, grain)
    left -= unwritten
    if left < 0:
        raise await _refuse(
            db,
            StockUnavailableError.NOT_ENOUGH,
            'stock_not_enough',
            item.template_id,
            item.storage_location_id,
            available=max(left + take, Decimal('0')),
            requested=take,
        )


def stock_figures(previous: Decimal | None, new: Decimal | None) -> dict[str, Decimal]:
    """The before, after and difference an item event carries.

    Rounded to the places the column keeps: a record not read back since it
    was built still holds the number it was given, which may be an ``int``.
    """
    before = quantise(Decimal(str(previous or 0)), STOCK_PLACES)
    after = quantise(Decimal(str(new or 0)), STOCK_PLACES)
    return {
        'previous_quantity': before,
        'new_quantity': after,
        'quantity_change': after - before,
    }


async def apply_quantity_change_async(
    db: AsyncSession,
    item: Item,
    new_quantity: Decimal,
    *,
    old_quantity: Decimal | None = None,
    sync_valuation: bool = True,
    post_the_change: bool = True,
    unit_cost: Decimal | None = None,
    outflow_reason: str | None = None,
    stated_reason: str | None = None,
    lot_id: UUID | None = None,
    move_reference_type: str = 'item',
    move_reference_id: UUID | None = None,
    user_id: UUID | None = None,
    internal: bool = False,
    move_note: str | None = None,
) -> Decimal:
    """Set ``item.quantity`` and write its movement and its cost.

    Use this instead of assigning ``item.quantity``, so the ledger and the
    cost layers stay in step with the record. Returns the old quantity.

    The change is written under the group's anchor, and the record's number is
    read again there unless the caller names *old_quantity* (see
    :func:`lock_record_stock_async`). A decrease that would eat an order's
    hold is refused (``StockUnavailableError``) before the movement and the
    cost are written.

    *user_id* is who did this, kept on the movement; a background path has no
    author. The valuation and movement arguments are forwarded to
    :func:`_post_the_change_async`.
    """
    # The ceiling stands on the writer, not on an input schema, because
    # numbers also arrive from a stock take or a bridge. A value past what
    # numeric(12, 3) stores is refused here rather than by the driver.
    if new_quantity > QUANTITY_MAX:
        raise ServiceRejectionError(
            'item_quantity_above_ceiling',
            quantity=new_quantity,
            ceiling=QUANTITY_MAX,
        )
    # A serial number names one physical unit, so its record holds at most one,
    # whichever door states the number.
    if new_quantity > 1 and item.serial_number:
        raise ServiceRejectionError(
            'item_quantity_above_serialized_one',
            serial_number=item.serial_number,
        )
    await lock_record_stock_async(
        db, item, read_again=['quantity'] if old_quantity is None else []
    )
    old = old_quantity if old_quantity is not None else item.quantity
    if new_quantity != (old or Decimal('0')):
        refuse_stock_change_by_assistant()
    item.quantity = new_quantity
    # A batch the caller counted is not the record's grain, and has its own
    # check in the posting.
    if post_the_change and lot_id is None and old is not None and new_quantity < old:
        await _refuse_what_the_grain_cannot_give_async(db, item, old - new_quantity)
    if post_the_change:
        await _post_the_change_async(
            db,
            item,
            old,
            new_quantity,
            sync_valuation=sync_valuation,
            unit_cost=unit_cost,
            outflow_reason=outflow_reason,
            stated_reason=stated_reason,
            lot_id=lot_id,
            move_reference_type=move_reference_type,
            move_reference_id=move_reference_id,
            user_id=user_id,
            internal=internal,
            move_note=move_note,
        )
    return old or Decimal('0')
