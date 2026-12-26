"""Queries returning many items: listings and per-product groupings."""

from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.module_ownership import general_rows
from app.models.item import Item
from app.models.storage_location import StorageLocation


async def list_by_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    storage_location_id: UUID | None = None,
    template_id: UUID | None = None,
    storage_usage: str | None = None,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[Item]:
    """Return non-deleted items for *organization_id*, newest first.

    The id breaks ties between records made at one instant, so a caller
    reading page after page (``offset``) meets every record once.
    """
    query = select(Item).options(
        selectinload(Item.category),
        selectinload(Item.storage_location),
        selectinload(Item.uom),
        selectinload(Item.template),
    )
    if storage_usage is not None:
        query = query.join(
            StorageLocation, Item.storage_location_id == StorageLocation.id
        ).where(StorageLocation.usage == storage_usage)

    query = query.where(
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
    )
    if storage_location_id is not None:
        query = query.where(Item.storage_location_id == storage_location_id)
    if template_id is not None:
        query = query.where(Item.template_id == template_id)
    if category_id is not None:
        query = query.where(Item.category_id == category_id)
    if context_tag is not None:
        from app.core.module_ownership import (
            claimed_category_ids_async,
            items_with_context_tag,
        )

        category_ids = await claimed_category_ids_async(
            db, organization_id, context_tag
        )
        query = query.where(items_with_context_tag(context_tag, category_ids))

    result = await db.scalars(
        query.order_by(Item.created_at.desc(), Item.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return list(result.all())


async def list_expiring_by_template_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    template_ids: set[UUID],
    expiry_after: date,
    expiry_before: date,
) -> dict[UUID, list[Item]]:
    """Items in stock whose effective expiry falls within the two dates, both
    included, grouped by template_id.
    """
    if not template_ids:
        return {}

    result = await db.execute(
        select(Item).where(
            Item.organization_id == organization_id,
            Item.template_id.in_(template_ids),
            Item.quantity > 0,
            Item.effective_expiry_date.isnot(None),
            Item.effective_expiry_date >= expiry_after,
            Item.effective_expiry_date <= expiry_before,
        )
    )
    items = list(result.scalars().all())

    grouped: dict[UUID, list[Item]] = {}
    for item in items:
        if item.template_id is not None:
            grouped.setdefault(item.template_id, []).append(item)
    return grouped


async def list_by_expiry_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    template_ids: Iterable[UUID] | None = None,
    location_id: UUID | None = None,
    storage_usage: str | None = None,
    order: str = 'asc',
    include_nulls_last: bool = True,
    expiry_after: date | None = None,
    expiry_before: date | None = None,
    limit: int = 500,
    hidden_tags: set[str] | None = None,
) -> list[Item]:
    """List items in stock sorted by effective expiry (FEFO picking order).

    Args:
        template_ids: Restrict to items bound to these templates; an empty
            collection answers with no items.
        location_id: Restrict to one storage location.
        storage_usage: Restrict to storage locations with this ``usage``
            (e.g. ``"INTERNAL"`` leaves out customer-side stock).
        order: 'asc' (earliest expiry first) or 'desc'.
        include_nulls_last: Items with no expiry sort last in either order.
        expiry_after: Inclusive lower bound on the effective expiry date.
            Filter a window here, so ``limit`` counts only the rows in it.
        expiry_before: Inclusive upper bound on the effective expiry date.
        limit: Safety cap.

    ``uom`` and ``storage_location`` are eager-loaded.
    """
    query = (
        select(Item)
        .options(
            selectinload(Item.uom),
            selectinload(Item.storage_location),
        )
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.quantity > 0,
            general_rows(hidden_tags),
        )
    )
    if template_ids is not None:
        tids = list(template_ids)
        if not tids:
            return []
        query = query.where(Item.template_id.in_(tids))
    if location_id is not None:
        query = query.where(Item.storage_location_id == location_id)
    if storage_usage is not None:
        query = query.join(
            StorageLocation, Item.storage_location_id == StorageLocation.id
        ).where(StorageLocation.usage == storage_usage)
    if expiry_after is not None:
        query = query.where(Item.effective_expiry_date >= expiry_after)
    if expiry_before is not None:
        query = query.where(Item.effective_expiry_date <= expiry_before)

    sort_col = (
        Item.effective_expiry_date.asc()
        if order == 'asc'
        else Item.effective_expiry_date.desc()
    )
    if include_nulls_last and order == 'asc':
        sort_col = Item.effective_expiry_date.asc().nullslast()
    elif include_nulls_last and order == 'desc':
        sort_col = Item.effective_expiry_date.desc().nullslast()

    query = query.order_by(sort_col, Item.quantity.desc()).limit(limit)
    result = await db.scalars(query)
    return list(result.all())


async def list_with_template_async(
    db: AsyncSession,
    organization_id: UUID,
    template_ids: Iterable[UUID],
) -> dict[UUID, list[Item]]:
    """Batch-load items in stock grouped by template_id, earliest expiry first.

    ``uom`` and ``storage_location`` are eager-loaded. A template with no
    matching items maps to ``[]``.
    """
    tids = list(template_ids)
    if not tids:
        return {}

    result = await db.execute(
        select(Item)
        .options(
            selectinload(Item.uom),
            selectinload(Item.storage_location),
        )
        .where(
            Item.organization_id == organization_id,
            Item.template_id.in_(tids),
            Item.is_deleted.is_(False),
            Item.quantity > 0,
        )
        .order_by(Item.effective_expiry_date.asc().nullslast(), Item.quantity.desc())
    )
    items = list(result.scalars().all())

    grouped: dict[UUID, list[Item]] = {tid: [] for tid in tids}
    for item in items:
        if item.template_id is not None:
            grouped.setdefault(item.template_id, []).append(item)
    return grouped


async def latest_purchase_prices_async(
    db: AsyncSession,
    organization_id: UUID,
    template_ids: Iterable[UUID],
) -> dict[UUID, Decimal]:
    """The price of each product's newest priced record, whatever it holds now.

    The price is wanted most when the shelf is empty and the product is bought
    again. A deleted record does not answer, because it was often entered
    wrong. A template with no priced record has no key in the result.
    """
    tids = list(template_ids)
    if not tids:
        return {}

    result = await db.execute(
        select(Item.template_id, Item.purchase_price)
        .where(
            Item.organization_id == organization_id,
            Item.template_id.in_(tids),
            Item.is_deleted.is_(False),
            Item.purchase_price.is_not(None),
        )
        .distinct(Item.template_id)
        .order_by(Item.template_id, Item.created_at.desc(), Item.id.desc())
    )
    # Both columns are nullable; the WHERE above has ruled the NULLs out.
    return cast(dict[UUID, Decimal], dict(result.tuples().all()))


async def distinct_uom_ids_for_template_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
) -> list[UUID | None]:
    """Every distinct unit the items of one product carry, no rows loaded.

    Reads the WHOLE set: in a paginated sample the newest rows would hide an
    older one's unit and flip the convertibility verdict.
    """
    result = await db.execute(
        select(Item.uom_id)
        .distinct()
        .where(
            Item.organization_id == organization_id,
            Item.template_id == template_id,
        )
    )
    return list(result.scalars().all())
