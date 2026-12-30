# architecture: allow_direct_db_access
# reason: JSONB meta_data and open-assignment filters are not expressible through CoreAPI list_async

"""Server-side filtering for the equipment asset list.

Core ``GET /items`` cannot filter by equipment status or by an open assignment,
so this list does. "Checked out" is read from the assignment table, as on the
Overview tile.
"""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import Select, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.contracts import ItemDTO
from app.core.db_utils import code_ilike, escape_ilike, paginate_async
from app.core.module_ownership import claimed_by_module, standing_location
from app.core.module_scope import get_context_tags_of
from app.core.public_api import core_api
from app.models.item import Item

from ._departure import is_gone
from ._holder import Holder, holder_of_assignment
from .models import EquipmentAssignment

# `location` needs an outer join, so it is ordered separately below.
_SORT_KEYS = ('name', 'created_at', 'purchase_price', 'warranty_until', 'location')


def open_placements(org_id: UUID) -> Select[tuple[UUID, UUID | None]]:
    """The org's assets checked out to a place, with that place.

    Registered with Core (``register_record_placement``), so every location
    count and filter agrees with the list. One row per asset: an asset has at
    most one open assignment.
    """
    return select(
        EquipmentAssignment.item_id, EquipmentAssignment.checkout_location_id
    ).where(
        EquipmentAssignment.organization_id == org_id,
        EquipmentAssignment.checked_in_at.is_(None),
        EquipmentAssignment.checkout_location_id.is_not(None),
    )


def present_clause(org_id: UUID) -> ColumnElement[bool]:
    """The assets the register still counts: in stock, or in somebody's hands.

    A held asset stays with the present ones whatever its quantity says, so
    it can still be found and returned.
    """
    return or_(Item.quantity > 0, Item.id.in_(_held(org_id)))


def _held(org_id: UUID) -> Select[tuple[UUID]]:
    """The ids of the assets somebody holds right now."""
    return select(EquipmentAssignment.item_id).where(
        EquipmentAssignment.organization_id == org_id,
        EquipmentAssignment.checked_in_at.is_(None),
    )


async def gone_among_async(
    db: AsyncSession, org_id: UUID, items: Collection[ItemDTO]
) -> set[UUID]:
    """The ids of *items* that ``present_clause`` leaves out."""
    empty = {item.id for item in items if is_gone(item.quantity)}
    if not empty:
        return empty
    held = await db.scalars(_held(org_id).where(EquipmentAssignment.item_id.in_(empty)))
    return empty - set(held.all())


def _asset_filters(
    org_id: UUID,
    *,
    search: str | None,
    category_id: UUID | None,
    storage_id: UUID | None,
    status: str | None,
    checked_out: bool,
    hide_retired: bool = False,
) -> list[ColumnElement[bool]]:
    """The WHERE clauses of the asset list, shared with the bulk-by-filter path.

    Core's own predicate says which records are equipment. It also lists this
    module's locations and counts their assets, so a location's count always
    matches the list it opens.
    """
    clauses: list[ColumnElement[bool]] = [
        Item.organization_id == org_id,
        Item.is_deleted.is_(False),
        claimed_by_module('equipment', get_context_tags_of('equipment')),
    ]
    if storage_id is not None:
        # Where the asset stands now: the place it is checked out to, or its
        # own location otherwise.
        clauses.append(standing_location('equipment', org_id) == storage_id)
    if category_id is not None:
        clauses.append(Item.category_id == category_id)
    if search:
        pattern = f'%{escape_ilike(search)}%'
        clauses.append(
            Item.name.ilike(pattern)
            | Item.brand.ilike(pattern)
            | code_ilike(Item.barcode, pattern)
            | Item.label_code.ilike(pattern)
            # Older rows keep the serial in the namespace; the asset tag lives
            # only there.
            | Item.serial_number.ilike(pattern)
            | Item.meta_data['equipment']['serial_number'].astext.ilike(pattern)
            | Item.meta_data['equipment']['asset_tag'].astext.ilike(pattern)
        )
    if status is not None:
        clauses.append(Item.meta_data['equipment']['equipment_status'].astext == status)
        # A retired asset stays under its filter; no other status holds one
        # that is gone.
        if status != 'RETIRED':
            clauses.append(present_clause(org_id))
    held = _held(org_id)
    if checked_out:
        clauses.append(Item.id.in_(held))
    if hide_retired:
        # A retired asset is out of the fleet unless somebody still holds it,
        # and so is one with no stock left.
        clauses.append(present_clause(org_id))
        clauses.append(
            Item.meta_data['equipment']['equipment_status'].astext.is_distinct_from(
                'RETIRED'
            )
            | Item.id.in_(held)
        )
    return clauses


async def list_matching_asset_ids_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None = None,
    category_id: UUID | None = None,
    location_id: UUID | None = None,
    status: str | None = None,
    checked_out: bool = False,
    hide_retired: bool = False,
) -> list[UUID]:
    """Every asset id the list's filters match: the scope of a bulk action.

    Not paged, so the caller must check the count is one it can walk in a single
    request. The keywords are the fields of ``AssetFilter``.
    """
    clauses = _asset_filters(
        org_id,
        search=search,
        category_id=category_id,
        storage_id=location_id,
        status=status,
        checked_out=checked_out,
        hide_retired=hide_retired,
    )
    rows = await db.execute(select(Item.id).where(*clauses))
    return list(rows.scalars().all())


async def list_equipment_assets_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None = None,
    category_id: UUID | None = None,
    storage_id: UUID | None = None,
    status: str | None = None,
    checked_out: bool = False,
    hide_retired: bool = False,
    item_ids: Collection[UUID] | None = None,
    sort: str | None = None,
    sort_dir: str = 'desc',
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Item], int, dict[UUID, Holder]]:
    """List the org's equipment assets, with the total and each one's holder."""
    clauses = _asset_filters(
        org_id,
        search=search,
        category_id=category_id,
        storage_id=storage_id,
        status=status,
        checked_out=checked_out,
        hide_retired=hide_retired,
    )
    if item_ids is not None:
        clauses.append(Item.id.in_(item_ids))
    query = (
        select(Item)
        .options(
            selectinload(Item.category),
            selectinload(Item.storage_location),
            selectinload(Item.uom),
            selectinload(Item.template),
        )
        .where(*clauses)
    )

    if sort not in _SORT_KEYS or sort is None:
        query = query.order_by(Item.created_at.desc())
    elif sort == 'location':
        # By the place the asset stands in now, not its home. The outer join
        # keeps an asset without a location, sorted last in both directions.
        location = Item.storage_location.property.mapper.class_
        ordering = (
            location.name.asc().nulls_last()
            if sort_dir == 'asc'
            else location.name.desc().nulls_last()
        )
        query = query.outerjoin(
            location, location.id == standing_location('equipment', org_id)
        ).order_by(ordering)
    else:
        column = {
            'name': Item.name,
            'created_at': Item.created_at,
            'purchase_price': Item.purchase_price,
            'warranty_until': Item.meta_data['equipment']['warranty_until'].astext,
        }[sort]
        ordering = (
            column.asc().nulls_last()
            if sort_dir == 'asc'
            else column.desc().nulls_last()
        )
        query = query.order_by(ordering)

    rows, total = await paginate_async(db, query, limit=limit, offset=offset)
    items = list(rows)

    # One query for all the open assignments of the page. The holders are
    # returned beside the rows, so no ORM row is changed after the select.
    assigned: dict[UUID, Holder] = {}
    if items:
        assign_rows = (
            (
                await db.execute(
                    select(EquipmentAssignment).where(
                        EquipmentAssignment.organization_id == org_id,
                        EquipmentAssignment.item_id.in_([i.id for i in items]),
                        EquipmentAssignment.checked_in_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        for assignment in assign_rows:
            holder = holder_of_assignment(assignment)
            if holder is not None:
                assigned[assignment.item_id] = holder

    return items, total, assigned


async def list_all_equipment_assets_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None = None,
    category_id: UUID | None = None,
    hide_retired: bool = False,
    item_ids: Collection[UUID] | None = None,
) -> tuple[list[Item], dict[UUID, Holder]]:
    """Every asset the filters match, with each one's holder.

    For an answer about the whole fleet: stopping at one page would silently
    leave the rest of it out.
    """
    items: list[Item] = []
    holders: dict[UUID, Holder] = {}
    offset = 0
    while True:
        found, total, held = await list_equipment_assets_async(
            db,
            org_id,
            search=search,
            category_id=category_id,
            hide_retired=hide_retired,
            item_ids=item_ids,
            limit=1000,
            offset=offset,
        )
        items.extend(found)
        holders.update(held)
        offset += len(found)
        if not found or offset >= total:
            return items, holders


async def get_asset_async(
    db: AsyncSession, org_id: UUID, item_id: UUID, *, include_archived: bool = False
) -> ItemDTO | None:
    """The record *item_id* names, when it is one of the register's assets.

    Every route of the register that takes one id reads it here. Without that
    check ``equipment:read`` would open the valuation, papers and histories of
    an ordinary product, and a retire or an archive would write a status into
    one. None when the register does not list the record; callers answer 404.

    ``include_archived`` is for the card's reads; a write asks for a live asset.
    """
    claimed = await db.scalar(
        select(Item.id).where(
            Item.id == item_id,
            Item.organization_id == org_id,
            claimed_by_module('equipment', get_context_tags_of('equipment')),
        )
    )
    if claimed is None:
        return None
    if include_archived:
        return await core_api.items.get_any_async(db, org_id, item_id)
    return await core_api.items.get_async(db, org_id, item_id)
