"""What "running low" means, said once for every screen that asks.

``ProductTemplate.min_quantity`` is **one value per product**, compared with
the product's stock summed over its places. Counting short ``Item`` rows
instead would invent a shortage per place, and vary with how a name was typed
at goods-in.

Two conditions complete the rule for every surface (the dashboard tile, the
products filter, the statistics screen, the purchasing engine):

- stock in a non-internal location (customer, production, consumed,
  external) is not on the shelf;
- a product with *active* stock outside the shelf is not short, because
  something already on its way is not bought again.

A product with no records at all is not short either.

The queries join the records on the organization as well as on the product:
``items`` has no index that starts at ``template_id``, so a join on the
product alone reads the whole table once per short product.
"""

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Select, String, case, cast, exists, func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LowStockProductDTO
from app.core.module_ownership import unclaimed_by_a_module
from app.core.module_scope import get_claimed_context_tags
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.uom import Uom


def claimed_tags_for(exclude_module_contexts: bool) -> set[str] | None:
    """The category tags a general list hides, or ``None`` when it hides none.

    A build whose modules claim only a namespace has no tags to hide by.
    """
    if not exclude_module_contexts:
        return None
    return get_claimed_context_tags() or None


def low_stock_template_ids(
    organization_id: UUID, claimed_tags: set[str] | None = None
) -> Select[Any]:
    """Products whose stock on the shelves has reached their threshold.

    Returns a selectable of ``ProductTemplate.id``, one row per product, to
    count or to filter records by.

    *claimed_tags* is what a general list hides (see :func:`claimed_tags_for`):
    a short product whose every record is a module's drops out with them.
    """
    internal_qty = case(
        (StorageLocation.usage == LocationUsage.INTERNAL, Item.quantity),
        else_=0,
    )
    active_outside = case(
        (
            (StorageLocation.usage != LocationUsage.INTERNAL) & (Item.quantity > 0),
            1,
        ),
        else_=0,
    )
    short = (
        select(ProductTemplate.id)
        .outerjoin(
            Item,
            (Item.organization_id == organization_id)
            & (Item.template_id == ProductTemplate.id)
            & (Item.is_deleted.is_(False)),
        )
        .outerjoin(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(
            ProductTemplate.organization_id == organization_id,
            ProductTemplate.min_quantity.isnot(None),
            ProductTemplate.min_quantity > 0,
        )
        .group_by(ProductTemplate.id, ProductTemplate.min_quantity)
        .having(
            func.coalesce(func.sum(internal_qty), 0) <= ProductTemplate.min_quantity,
            func.count(Item.id) > 0,
            func.coalesce(func.sum(active_outside), 0) == 0,
        )
    )
    if claimed_tags is None:
        return short
    short_ids = short.subquery()
    visible_record = select(Item.id).where(
        Item.template_id == short_ids.c.id,
        # No filter on the shelves: a used-up product has its last record
        # under the virtual Consumed location, and only a module hides it.
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
        unclaimed_by_a_module(claimed_tags),
    )
    return select(short_ids.c.id).where(exists(visible_record))


def used_up_short_product_records(
    organization_id: UUID, claimed_tags: set[str] | None = None
) -> Select[Any]:
    """The record a list shows for a short product with nothing on the shelves.

    Using up the last unit moves the record to the virtual Consumed place, so
    a list of the shelves would show fewer products than the count. This names
    one record per such product, the most recently changed. A product with a
    record on a shelf is shown by that record and gets none here.

    *claimed_tags* is what the list hides (:func:`claimed_tags_for`): the
    record named is one the list can show.
    """
    shown = unclaimed_by_a_module(claimed_tags) if claimed_tags else true()
    shelved = (
        select(Item.template_id)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(
            Item.organization_id == organization_id,
            Item.template_id.is_not(None),
            Item.is_deleted.is_(False),
            StorageLocation.usage == LocationUsage.INTERNAL,
            shown,
        )
    )
    return (
        select(Item.id)
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.template_id.in_(low_stock_template_ids(organization_id, claimed_tags)),
            Item.template_id.not_in(shelved),
            shown,
        )
        .distinct(Item.template_id)
        .order_by(Item.template_id, Item.updated_at.desc(), Item.id.desc())
    )


async def template_stock_total_async(
    db: AsyncSession, organization_id: UUID, template_id: UUID
) -> Decimal:
    """How much of one product is on the shelves, summed the same way.

    The number the threshold is compared against. The screen that sets a
    threshold shows this total and not the quantity of the open record, or the
    threshold of a product kept in several places would be set too low.
    """
    total = await db.scalar(
        select(func.coalesce(func.sum(Item.quantity), 0))
        .select_from(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(
            Item.organization_id == organization_id,
            Item.template_id == template_id,
            Item.is_deleted.is_(False),
            StorageLocation.usage == LocationUsage.INTERNAL,
        )
    )
    return Decimal(str(total or 0))


async def low_stock_count_async(
    db: AsyncSession, organization_id: UUID, claimed_tags: set[str] | None
) -> int:
    """How many products are short: the tile's number and the list's total.

    *claimed_tags* is already resolved (``claimed_tags_for``).
    """
    return (
        await db.scalar(
            select(func.count()).select_from(
                low_stock_template_ids(organization_id, claimed_tags).subquery()
            )
        )
        or 0
    )


async def low_stock_products_async(
    db: AsyncSession,
    organization_id: UUID,
    limit: int = 100,
    exclude_module_contexts: bool = False,
    offset: int = 0,
) -> list[LowStockProductDTO]:
    """The products behind the tile's number, the emptiest first.

    The same query as the tile counts (``low_stock_template_ids``). A product
    with nothing on the shelves is listed with ``on_hand`` of 0.
    ``exclude_module_contexts`` leaves out what the item list leaves out, and
    the row's record to open is always one the list can show.
    """
    claimed_tags = claimed_tags_for(exclude_module_contexts)
    short_ids = low_stock_template_ids(organization_id, claimed_tags)
    shown = unclaimed_by_a_module(claimed_tags) if claimed_tags else true()
    internal_qty = case(
        (StorageLocation.usage == LocationUsage.INTERNAL, Item.quantity),
        else_=0,
    )
    rows = await db.execute(
        select(
            ProductTemplate.id,
            ProductTemplate.name,
            ProductTemplate.min_quantity,
            func.coalesce(func.sum(internal_qty), 0).label('on_hand'),
            # Shelf records sort ahead of the rest ('0' < '1'), so a used-up
            # product falls back to its last record. A record the list hides
            # has no key, so it is never the one to open.
            func.min(
                case(
                    (
                        shown,
                        func.concat(
                            case(
                                (StorageLocation.usage == LocationUsage.INTERNAL, '0'),
                                else_='1',
                            ),
                            cast(Item.id, String),
                        ),
                    )
                )
            ).label('item_id'),
            Uom.symbol,
        )
        .outerjoin(
            Item,
            (Item.organization_id == organization_id)
            & (Item.template_id == ProductTemplate.id)
            & (Item.is_deleted.is_(False)),
        )
        .outerjoin(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .outerjoin(Uom, ProductTemplate.uom_id == Uom.id)
        .where(ProductTemplate.id.in_(short_ids))
        .group_by(ProductTemplate.id, ProductTemplate.name, Uom.symbol)
        # The id breaks a tie, so a page boundary cannot repeat or drop a row.
        .order_by('on_hand', ProductTemplate.name, ProductTemplate.id)
        .offset(offset)
        .limit(limit)
    )
    return [
        LowStockProductDTO(
            template_id=row[0],
            name=row[1],
            minimum=float(row[2]),
            on_hand=float(row[3]),
            item_id=UUID(row[4][1:]) if row[4] else None,
            uom_symbol=row[5],
        )
        for row in rows.all()
    ]
