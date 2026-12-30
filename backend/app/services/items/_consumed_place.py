"""Where a record stands once it has nothing left, and where it comes back to.

A record that runs out is filed under the organization's virtual Consumed
place (:func:`file_under_consumed_async`), so it leaves the products list, the
attention list and the statistics counters. One that gets stock again there
returns to the shelf it left (:func:`bring_back_from_consumed_async`): no
screen shows a positive quantity in a place that counts no stock.

That shelf is kept in ``meta_data['emptied_from']`` and shown as the product's
last place.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO
from app.core.exceptions import ServiceRejectionError
from app.models.item import Item
from app.models.storage_location import LocationUsage, StorageLocation

from ._stock_relocation import lock_shelf_change_async

EMPTIED_FROM = 'emptied_from'


async def file_under_consumed_async(
    db: AsyncSession,
    item: Item,
    user_id: UUID | None,
    *,
    virtual_usage: LocationUsage = LocationUsage.CUSTOMER,
) -> UUID | None:
    """Move an emptied record to the virtual place of *virtual_usage*.

    Returns the shelf it left, or None when the record was not moved (no
    virtual place, or it already stands in one).
    """
    from app.services.storage._defaults import (
        ensure_virtual_locations_async,
        get_virtual_location_async,
    )

    organization_id = str(item.organization_id)
    await ensure_virtual_locations_async(
        db,
        organization_id,
        str(user_id) if user_id else organization_id,
        align_names=False,
    )
    virtual_loc = await get_virtual_location_async(db, organization_id, virtual_usage)
    if virtual_loc is None or virtual_loc.id == item.storage_location_id:
        return None
    shelf = item.storage_location_id
    await lock_shelf_change_async(db, [item], virtual_loc.id)
    item.storage_location_id = virtual_loc.id
    item.meta_data = {**(item.meta_data or {}), EMPTIED_FROM: str(shelf)}
    return shelf


def clear_emptied_from(item: Item) -> None:
    """Forget the last shelf once the record stands on a real one again."""
    meta = dict(item.meta_data or {})
    if EMPTIED_FROM in meta:
        meta.pop(EMPTIED_FROM)
        item.meta_data = meta or None


async def bring_back_shelf_async(
    db: AsyncSession, item: Item
) -> StorageLocation | None:
    """The real shelf a virtual-place record returns to, when it is known."""
    place = await db.get(StorageLocation, item.storage_location_id)
    if place is None or place.usage not in (
        LocationUsage.CUSTOMER,
        LocationUsage.INVENTORY,
    ):
        return None
    meta: dict[str, Any] = dict(item.meta_data or {})
    shelf_id = meta.get(EMPTIED_FROM)
    if not shelf_id:
        return None
    shelf = await db.get(StorageLocation, UUID(str(shelf_id)))
    if (
        shelf is None
        or shelf.organization_id != item.organization_id
        or shelf.usage != LocationUsage.INTERNAL
    ):
        return None
    return shelf


async def posting_shelf_async(db: AsyncSession, record: ItemDTO) -> UUID:
    """The shelf a change of the record's number is posted on.

    Where the record stands. One filed as used up returns to the shelf it left
    when it gets stock again, so the movement belongs on that shelf.
    """
    # Only a record filed as used up stands anywhere else: no read for the rest.
    if EMPTIED_FROM not in (record.meta_data or {}):
        return record.location_id
    item = await db.scalar(
        select(Item).where(
            Item.id == record.id, Item.organization_id == record.organization_id
        )
    )
    shelf = await bring_back_shelf_async(db, item) if item is not None else None
    return shelf.id if shelf is not None else record.location_id


async def bring_back_from_consumed_async(db: AsyncSession, item: Item) -> bool:
    """Return a record that stands in the Consumed place to the shelf it left.

    Returns whether it was moved: False for a record on a real shelf, and for
    one whose shelf is unknown or gone.
    """
    shelf = await bring_back_shelf_async(db, item)
    if shelf is None:
        return False
    await lock_shelf_change_async(db, [item], shelf.id)
    item.storage_location_id = shelf.id
    clear_emptied_from(item)
    return True


async def refuse_a_raise_in_virtual_place_async(db: AsyncSession, item: Item) -> None:
    """Refuse a raise that would leave positive stock in a virtual place."""
    place = await db.get(StorageLocation, item.storage_location_id)
    if place is not None and place.usage != LocationUsage.INTERNAL:
        raise ServiceRejectionError(
            'item_quantity_raise_in_virtual_location', location=place.name
        )
