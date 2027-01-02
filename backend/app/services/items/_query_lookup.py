"""Lookup-by-attribute and counting queries."""

from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import Exists, Select, exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload

from app.core.barcode import fold_hyphens
from app.core.db_utils import in_ids
from app.core.module_ownership import unclaimed_by_a_module
from app.core.module_scope import get_claimed_context_tags
from app.core.read_scope import keep_loaded
from app.core.txn_memo import records_locked
from app.models.item import Item
from app.models.storage_location import StorageLocation

from ._consumed_place import EMPTIED_FROM
from ._loaded import give_the_card_and_category


def _barcode_exists_query(organization_id: UUID, barcode: str) -> Exists:
    """EXISTS probe matching a non-deleted item by barcode in *organization_id*."""
    return exists(
        select(Item.id)
        .join(StorageLocation)
        .where(
            Item.barcode == barcode,
            StorageLocation.organization_id == organization_id,
            Item.is_deleted.is_(False),
        )
    )


async def barcode_exists_async(
    db: AsyncSession,
    organization_id: UUID,
    barcode: str,
) -> bool:
    """Whether a non-deleted item in *organization_id* wears *barcode*."""
    result = await db.scalar(select(_barcode_exists_query(organization_id, barcode)))
    return bool(result)


async def find_by_barcode_async(
    db: AsyncSession,
    organization_id: UUID,
    barcode: str,
    *,
    quantity_positive: bool = True,
    for_update: bool = False,
) -> Item | None:
    """Return the first item with *barcode* in *organization_id*, or None.

    Eager-loads ``uom`` and ``storage_location``. ``quantity_positive=False``
    also matches depleted (zero-quantity) stock, which a picking scan may
    legitimately resolve to.

    ``for_update=True`` locks the record (FOR NO KEY UPDATE OF items), the
    lock ``get_by_id_for_update_async`` takes, for concurrent mutation flows.
    The shelf joined in is read, not locked.
    """
    from sqlalchemy.orm import selectinload

    barcode = fold_hyphens(barcode)
    query = (
        select(Item)
        .options(
            selectinload(Item.uom),
            selectinload(Item.storage_location),
        )
        .join(StorageLocation)
        .where(
            Item.barcode == barcode,
            StorageLocation.organization_id == organization_id,
            Item.is_deleted.is_(False),
        )
    )
    if quantity_positive:
        query = query.where(Item.quantity > 0)
    if for_update:
        query = query.with_for_update(of=Item, key_share=True)
    result = await db.scalars(query)
    return result.first()


async def find_stock_row_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    barcode: str | None = None,
    template_id: UUID | None = None,
    expiry_date: date | None = None,
    storage_location_id: UUID | None = None,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
    emptied_from: UUID | None = None,
    for_update: bool = False,
    unclaimed_only: bool = False,
) -> Item | None:
    """Return the record a delivery to this place tops up, or None.

    *emptied_from* names a shelf instead of *storage_location_id*, and wins
    over it: the record a door used up there and filed under the Consumed
    place, which gets stock again and returns to that shelf. Given only by a
    door that gives stock back to the record it took it from.

    With *for_update* the record comes back freshly read under its row lock
    (``FOR NO KEY UPDATE``), as from ``get_by_id_for_update_async``, and the
    transaction's later ask for the same lock costs nothing.

    Two kinds of record are never the answer:

    - one with a ``serial_number``, which is one physical thing;
    - one owned by a vertical module (``module_name``), because an asset in an
      equipment register is not warehouse stock even when it shares a template.

    A line naming a template matches on the product, the place, the
    ``expiry_date``, the batch and the owner (``lot_id``, ``owner_id``). The
    records' view and the movement ledger count stock per (template,
    location), so topping up a row on another shelf would put both shelves in
    drift. ``expiry_date`` is the rotation cache for non-lot stock, so merging
    two dates would leave FEFO reading one true of neither.

    A line naming no template is answered by the barcode alone, deliberately
    not narrowed by place or batch: ``uq_items_org_barcode_active`` allows one
    active row to carry it, so a narrower question would only lead to a second
    row the index refuses. Without a template there is no quant for a location
    to disagree with.

    *unclaimed_only* also passes over a record a module's register holds by its
    category or ``meta_data`` alone, which carries no ``module_name``.
    """
    if barcode is None and template_id is None:
        return None

    query = select(Item).where(
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
        Item.serial_number.is_(None),
        Item.module_name.is_(None),
    )
    if unclaimed_only:
        query = query.where(unclaimed_by_a_module(get_claimed_context_tags()))
    if template_id is None:
        query = query.where(Item.barcode == barcode)
    else:
        query = query.where(
            Item.template_id == template_id,
            # IS NOT DISTINCT FROM: two undated batches are the same batch.
            Item.expiry_date.is_not_distinct_from(expiry_date),
            Item.lot_id.is_not_distinct_from(lot_id),
            Item.owner_id.is_not_distinct_from(owner_id),
        )
        if emptied_from is not None:
            query = query.where(
                Item.meta_data[EMPTIED_FROM].astext == str(emptied_from)
            )
        elif storage_location_id is not None:
            query = query.where(Item.storage_location_id == storage_location_id)

    query = query.order_by(Item.created_at.asc()).limit(1)
    if for_update:
        # The product and the category come from the session below rather than
        # from their loaders: a posting must not send a statement per record.
        result = await db.scalars(
            query.options(lazyload(Item.template), lazyload(Item.category))
            .with_for_update(of=Item, key_share=True)
            .execution_options(populate_existing=True)
        )
        record = result.first()
        if record is not None:
            await give_the_card_and_category(db, record)
            records_locked(db).add((organization_id, record.id))
            keep_loaded(db, [record])
        return record
    result = await db.scalars(query)
    return result.first()


async def inherited_category_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    source_category_id: UUID | None = None,
    template_id: UUID | None = None,
) -> UUID | None:
    """The category a new record of this product is filed under.

    ``source_category_id``, the category of the record the goods came from
    (a transfer's source, the record a receipt borrows its identity from),
    answers first. Without one, it is the category most of the product's
    records carry, the newest record breaking a tie; ``None`` when there is
    nothing to inherit.
    """
    if source_category_id is not None:
        return source_category_id
    if template_id is None:
        return None
    newest = func.max(Item.created_at)
    stmt = (
        select(Item.category_id)
        .where(
            Item.organization_id == organization_id,
            Item.template_id == template_id,
            Item.is_deleted.is_(False),
            Item.category_id.is_not(None),
        )
        .group_by(Item.category_id)
        .order_by(func.count(Item.id).desc(), newest.desc())
        .limit(1)
    )
    return await db.scalar(stmt)


async def filing_by_template_async(
    db: AsyncSession, organization_id: UUID, template_ids: set[UUID]
) -> dict[UUID, list[tuple[UUID | None, UUID]]]:
    """Where each product's records are filed and stand: the distinct
    ``(category_id, location_id)`` pairs, used-up records among them.

    A product with no record is absent.
    """
    if not template_ids:
        return {}
    rows = await db.execute(
        select(Item.template_id, Item.category_id, Item.location_id)
        .where(
            Item.organization_id == organization_id,
            in_ids(Item.template_id, template_ids),
            Item.is_deleted.is_(False),
        )
        .distinct()
    )
    filing: dict[UUID, list[tuple[UUID | None, UUID]]] = {}
    for template_id, category_id, location_id in rows.all():
        if template_id is not None:
            filing.setdefault(template_id, []).append((category_id, location_id))
    return filing


def _serial_numbers_query(
    organization_id: UUID, serial_numbers: set[str]
) -> Select[Any]:
    return select(Item.serial_number).where(
        Item.organization_id == organization_id,
        Item.serial_number.in_(serial_numbers),
        Item.is_deleted.is_(False),
    )


async def list_existing_serials_async(
    db: AsyncSession,
    organization_id: UUID,
    serial_numbers: set[str],
) -> set[str]:
    """Return the subset of *serial_numbers* that already exist in the org."""
    if not serial_numbers:
        return set()
    result = await db.scalars(_serial_numbers_query(organization_id, serial_numbers))
    return {serial for serial in result.all() if serial is not None}


def _count_by_org_query(
    organization_id: UUID,
    *,
    is_deleted: bool = False,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    storage_location_id: UUID | None = None,
) -> Select[Any]:
    query = (
        select(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(
            StorageLocation.organization_id == organization_id,
            Item.is_deleted == is_deleted,
        )
    )
    if category_id:
        query = query.where(Item.category_id == category_id)
    if context_tag:
        from app.core.module_ownership import items_with_context_tag

        query = query.where(items_with_context_tag(context_tag))
    if storage_location_id:
        query = query.where(Item.storage_location_id == storage_location_id)
    return select(func.count()).select_from(query.subquery())


async def count_by_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    is_deleted: bool = False,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    storage_location_id: UUID | None = None,
) -> int:
    result = await db.scalar(
        _count_by_org_query(
            organization_id,
            is_deleted=is_deleted,
            category_id=category_id,
            context_tag=context_tag,
            storage_location_id=storage_location_id,
        )
    )
    return result or 0
