"""Moving one record's stock from one shelf to another, in one place.

The doors that write a record's shelf (the move, the bulk edit, and the single
edit behind ``PUT /items``, ``core_api.items.update_async`` and a re-imported
sheet) go through ``carry_record_stock_async``, so each follows the same rules:

* a source shelf holding reservations refuses the move, or the reservation
  rows would point at drained stock and a later release take it off twice;
* the lot travels with the goods;
* a ``StockMove`` is written, which the moves register reads.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.import_run import current_import
from app.services._stock_quant_ops import lock_stock_async, post_movement_async
from app.services.assistant_stock_guard import refuse_stock_change_by_assistant

if TYPE_CHECKING:
    from app.models.item import Item


async def relocate_stock_async(
    db: AsyncSession,
    *,
    org_id: UUID,
    template_id: UUID,
    from_location_id: UUID,
    to_location_id: UUID,
    quantity: Decimal,
    item_id: UUID,
    user_id: UUID | None = None,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
) -> None:
    """Carry *quantity* of the record *item_id* from one location to the other.

    Raises ``ServiceRejectionError`` when the source holds reservations. The
    goods keep the record's batch *lot_id* and owner *owner_id*, and one
    ``StockMove`` carries both ends, naming the record and *user_id*. Moving
    is not consuming, so a held batch moves too: that is how quarantined stock
    reaches a quarantine area.
    """
    from app.models.stock_quants_from_records import stock_quants_from_records
    from app.models.storage_location import StorageLocation

    # The destination decides which organization ends up holding the stock, so
    # it is checked here as well as by the callers.
    destination = await db.get(StorageLocation, to_location_id)
    if destination is None or destination.organization_id != org_id:
        raise ServiceRejectionError('relocation_destination_foreign')

    # Both shelves in one call, before either is written: taken one by one,
    # records crossing from A to B and from B to A would deadlock.
    await lock_stock_async(
        db,
        org_id,
        keys=[(template_id, from_location_id), (template_id, to_location_id)],
    )
    # Read under the lock above.
    held = await db.scalar(
        select(
            func.coalesce(func.sum(stock_quants_from_records.c.reserved_quantity), 0)
        ).where(
            stock_quants_from_records.c.organization_id == org_id,
            stock_quants_from_records.c.product_template_id == template_id,
            stock_quants_from_records.c.storage_location_id == from_location_id,
        )
    )
    if held and held > 0:
        raise ServiceRejectionError('relocation_blocked_by_reservations')

    await post_movement_async(
        db,
        org_id,
        template_id,
        quantity,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        lot_id=lot_id,
        owner_id=owner_id,
        require_active_lot=False,
        reference_type='item' if current_import() is None else 'import',
        reference_id=item_id,
        created_by=user_id,
    )


async def carry_record_stock_async(
    db: AsyncSession,
    item: Item,
    *,
    from_location_id: UUID | None,
    quantity: Decimal | None,
    user_id: UUID | None = None,
) -> None:
    """Carry the record's stock to the shelf it now stands on.

    The move, the single edit and the bulk edit call this after writing the
    shelf, so the register says how the record moved.

    *quantity* is what the record held on the old shelf, before any quantity
    change of the same request; the caller applies that afterwards, on the new
    shelf. A record without a card, stock or previous shelf has nothing in the
    register to carry.
    """
    to_location_id = item.storage_location_id
    if (
        to_location_id is None
        or from_location_id is None
        or from_location_id == to_location_id
        or not quantity
        or quantity <= 0
    ):
        return
    # Before the card check: a record without a card moves in no register, yet
    # its goods still change shelf.
    refuse_stock_change_by_assistant()
    if item.template_id is None:
        return
    await relocate_stock_async(
        db,
        org_id=item.organization_id,
        template_id=item.template_id,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        quantity=quantity,
        item_id=item.id,
        user_id=user_id,
        lot_id=item.lot_id,
        owner_id=item.owner_id,
    )


def shelf_change_keys(
    items: list[Item], to_location_id: UUID | None
) -> list[tuple[UUID, UUID]]:
    """The ``(product, shelf)`` groups *items* leave and join on a shelf change.

    A record already on the target shelf, one without a card (no group, no
    anchor) and a batch that names no target contribute nothing. The bulk edit
    merges these with its quantity groups and locks them all in one call.
    """
    return [
        key
        for item in items
        if item.template_id is not None
        and to_location_id is not None
        and item.storage_location_id != to_location_id
        for key in (
            (item.template_id, item.storage_location_id),
            (item.template_id, to_location_id),
        )
    ]


async def lock_shelf_change_async(
    db: AsyncSession, items: list[Item], to_location_id: UUID | None
) -> None:
    """Lock the groups *items* leave and join, before their shelf is written.

    A record with a card names its group's anchor by a foreign key, and the
    lock creates the anchor of a shelf the product has never stood on. So it
    must precede the column change; :func:`carry_record_stock_async` runs
    after it, and stops early for a record with no stock. A batch locks all
    its records in one call, so two batches crossing the same shelves wait for
    each other instead of deadlocking.
    """
    keys = shelf_change_keys(items, to_location_id)
    if keys:
        await lock_stock_async(db, items[0].organization_id, keys=keys)
