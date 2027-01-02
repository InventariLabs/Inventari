from collections.abc import Iterable
from typing import cast
from uuid import UUID

from sqlalchemy import exists, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.sql.elements import ColumnElement

from app.core.db_utils import acquire_advisory_lock, in_ids
from app.core.logging import get_logger
from app.core.module_ownership import (
    general_places,
    general_rows,
    unclaimed_by_a_module,
)
from app.models.item import Item
from app.models.label_pool import LabelPool
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.schemas.storage_location import (
    StorageLocationBreadcrumb,
    StorageLocationNode,
)

logger = get_logger(__name__)

#: A product as a list with one row per product tells them apart: the template, or
#: the record when it has none, and the kind of unit.
ProductRow = tuple[UUID, UUID | None]


async def list_storage_ids_async(db: AsyncSession, organization_id: UUID) -> list[UUID]:
    """Return just the storage location IDs for *organization_id*."""
    result = await db.scalars(
        select(StorageLocation.id).where(
            StorageLocation.organization_id == organization_id
        )
    )
    return list(result.all())


async def display_names_by_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_ids: Iterable[UUID],
) -> dict[UUID, str]:
    """The name of each shelf these ids name, asked in one read.

    Archived ones too, as documents filed there still print. An id of another
    organization or none is absent, and the caller keeps its fallback.
    """
    ids = list(dict.fromkeys(storage_ids))
    if not ids:
        return {}
    rows = await db.execute(
        select(StorageLocation.id, StorageLocation.name).where(
            StorageLocation.organization_id == organization_id,
            in_ids(StorageLocation.id, ids),
        )
    )
    return {row[0]: row[1] for row in rows.all()}


async def locations_holding_stock_async(
    db: AsyncSession, organization_id: UUID, location_ids: list[UUID]
) -> set[UUID]:
    """The locations among *location_ids* where the register still holds stock.

    Stock on hand and stock reserved both count: a deletion would take either
    out of the register with no movement to say so.
    """
    if not location_ids:
        return set()
    rows = await db.scalars(
        select(stock_quants_from_records.c.storage_location_id)
        .where(
            stock_quants_from_records.c.organization_id == organization_id,
            in_ids(stock_quants_from_records.c.storage_location_id, location_ids),
            or_(
                stock_quants_from_records.c.quantity > 0,
                stock_quants_from_records.c.reserved_quantity > 0,
            ),
        )
        .distinct()
    )
    return set(rows.all())


def get_organization_storage_ids(
    db: Session, organization_id: UUID | None
) -> list[UUID]:
    """Sync helper: all storage location IDs for a given organization."""
    if organization_id is None:
        return []
    storages = db.scalars(
        select(StorageLocation.id).where(
            StorageLocation.organization_id == organization_id
        )
    ).all()
    return list(storages)


async def get_storage_with_type_async(
    db: AsyncSession, organization_id: UUID, storage_id: UUID
) -> StorageLocation | None:
    """Return a storage location with eager-loaded storage_type, or ``None``."""
    result = await db.scalar(
        select(StorageLocation)
        .options(joinedload(StorageLocation.storage_type))
        .where(
            StorageLocation.id == storage_id,
            StorageLocation.organization_id == organization_id,
        )
    )
    return result


async def list_for_org_with_filters_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    usage: str | None = None,
    context_tag: str | None = None,
) -> list[StorageLocation]:
    """List storage locations for *organization_id* with optional filters."""
    query = select(StorageLocation).where(
        StorageLocation.organization_id == organization_id,
        not_archived_condition(),
    )
    if usage:
        query = query.where(StorageLocation.usage == usage)
    if context_tag == '__none__':
        query = query.where(StorageLocation.context_tag.is_(None))
    elif context_tag:
        query = query.where(StorageLocation.context_tag == context_tag)

    result = await db.scalars(query)
    return list(result.unique().all())


async def item_counts_by_location_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_ids: list[UUID],
    module_scope: str | None = None,
    *,
    claimed_tags: set[str] | None = None,
) -> dict[UUID, int]:
    """Count the organization's own non-deleted items per storage location.

    The org filter is required: writes do not check that an item's location is
    in its organization, so foreign records would inflate a count and a storage
    id alone would reveal another organization's size.

    With ``module_scope`` only that module's records count (category first,
    ``module_name`` for the uncategorised), where they stand now; an
    unregistered module counts zero.

    ``claimed_tags`` counts only what ``GET /items`` shows under
    ``exclude_module_contexts``.
    """
    if not storage_ids:
        return {}
    # A module's records count where they stand now, to agree with its list
    # filtered by place (see ``standing_location``); others at home.
    where: ColumnElement[UUID] = Item.storage_location_id.expression
    if module_scope is not None:
        from app.core.module_ownership import (
            claimed_by_module,
            claimed_category_ids_async,
            standing_location,
        )

        where = standing_location(module_scope, organization_id)
    stmt = (
        select(where, func.count(Item.id).label('total'))
        .where(Item.is_deleted.is_(False))
        .where(Item.organization_id == organization_id)
        .where(in_ids(where, storage_ids))
    )
    if module_scope is not None:
        from app.core.module_scope import get_context_tags_of

        tags = get_context_tags_of(module_scope)
        if not tags:
            return {}
        # Read once and written in as values: through the categories table the
        # predicate is correlated, costing a visit per record.
        category_ids = await claimed_category_ids_async(
            db, organization_id, module_scope
        )
        stmt = stmt.where(claimed_by_module(module_scope, tags, category_ids))
    elif claimed_tags:
        from app.core.module_ownership import unclaimed_by_a_module

        stmt = stmt.where(unclaimed_by_a_module(claimed_tags))
    result = await db.execute(stmt.group_by(where))
    return {row[0]: row[1] for row in result.all()}


async def products_by_location_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_ids: list[UUID],
    *,
    claimed_tags: set[str] | None = None,
) -> dict[UUID, set[ProductRow]]:
    """The products whose records stand in each location.

    Over the records :func:`item_counts_by_location_async` counts, told apart as
    the items list's rows are with ``per_product``: by template, a record without
    one on its own, and by the kind of unit.
    """
    if not storage_ids:
        return {}
    stmt = (
        select(
            Item.storage_location_id,
            func.coalesce(Item.template_id, Item.id),
            Uom.category_id,
        )
        .outerjoin(Uom, Uom.id == Item.uom_id)
        .where(
            Item.is_deleted.is_(False),
            Item.organization_id == organization_id,
            in_ids(Item.storage_location_id, storage_ids),
        )
        .distinct()
    )
    if claimed_tags:
        stmt = stmt.where(unclaimed_by_a_module(claimed_tags))
    found: dict[UUID, set[ProductRow]] = {}
    for location_id, product, unit_kind in (await db.execute(stmt)).all():
        found.setdefault(location_id, set()).add((product, unit_kind))
    return found


async def item_counts_naming_locations_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_ids: list[UUID],
) -> dict[UUID, int]:
    """Count the organization's records that name each of *storage_ids*.

    A record placed for a while names that place and its home, and counts in
    both: the delete guard refuses either.
    """
    if not storage_ids:
        return {}
    counts = dict(await item_counts_by_location_async(db, organization_id, storage_ids))
    from app.core.module_ownership import record_placements

    # Driven from the placements, so work follows checkouts, not records.
    for select_placed in record_placements(organization_id):
        placed = select_placed.subquery()
        item_id, location_id = placed.c
        rows = await db.execute(
            select(location_id, func.count(Item.id))
            .join(Item, Item.id == item_id)
            .where(
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
                in_ids(location_id, storage_ids),
                # Checked out to its own home: the home count already has it.
                Item.storage_location_id.is_distinct_from(location_id),
            )
            .group_by(location_id)
        )
        for placed_id, count in rows.all():
            counts[placed_id] = counts.get(placed_id, 0) + count
    return counts


def subtree_item_counts(
    direct_counts: dict[UUID, int],
    parents: dict[UUID, UUID | None],
) -> dict[UUID, int]:
    """Items in each location's subtree, the location itself included.

    Folded in Python from maps the caller holds (see
    ``count_items_in_subtree_async`` otherwise). Cycle-guarded, as it runs on
    whatever is in the table.
    """
    totals: dict[UUID, int] = dict.fromkeys(parents, 0)
    for node_id, count in direct_counts.items():
        if not count:
            continue
        current: UUID | None = node_id
        seen: set[UUID] = set()
        while current is not None and current not in seen:
            seen.add(current)
            if current in totals:
                totals[current] += count
            current = parents.get(current)
    return totals


async def list_items_in_location_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_id: UUID,
    *,
    include_inside: bool = False,
    limit: int | None = None,
    offset: int = 0,
    claimed_tags: set[str] | None = None,
) -> list[Item]:
    """List non-deleted items in *storage_id* ordered by expiry ascending.

    ``claimed_tags`` leaves out a module's records, as the general screens do,
    so list and count agree. ``include_inside`` reads the places below too, at
    any depth. The item id breaks expiry ties, keeping ``limit``/``offset``
    pages disjoint.
    """
    where = [
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
    ]
    if include_inside:
        scope_ids = [storage_id] + await descendant_ids_async(
            db, organization_id, storage_id
        )
        where.append(in_ids(Item.storage_location_id, scope_ids))
    else:
        where.append(Item.storage_location_id == storage_id)
    if claimed_tags:
        from app.core.module_ownership import unclaimed_by_a_module

        where.append(unclaimed_by_a_module(claimed_tags))
    result = await db.scalars(
        select(Item)
        .options(joinedload(Item.category), joinedload(Item.uom), joinedload(Item.lot))
        .where(*where)
        .order_by(Item.effective_expiry_date.asc().nullslast(), Item.id)
        .offset(offset)
        .limit(limit)
    )
    return list(result.all())


async def count_items_in_location_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_id: UUID,
    *,
    claimed_tags: set[str] | None = None,
) -> int:
    """Count non-deleted items in *storage_id*.

    ``claimed_tags`` as in :func:`list_items_in_location_async`.
    """
    stmt = select(func.count(Item.id)).where(
        Item.organization_id == organization_id,
        Item.storage_location_id == storage_id,
        Item.is_deleted.is_(False),
    )
    if claimed_tags:
        from app.core.module_ownership import unclaimed_by_a_module

        stmt = stmt.where(unclaimed_by_a_module(claimed_tags))
    return await db.scalar(stmt) or 0


async def count_items_in_subtree_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_id: UUID,
    *,
    claimed_tags: set[str] | None = None,
) -> int:
    """Count non-deleted items in *storage_id* and all its descendants.

    No usage filter, the way the subtree counters on the storage lists count.
    """
    scope_ids = [storage_id] + await descendant_ids_async(
        db, organization_id, storage_id
    )
    counts = await item_counts_by_location_async(
        db, organization_id, scope_ids, claimed_tags=claimed_tags
    )
    return sum(counts.values())


async def expiring_counts_by_location_async(
    db: AsyncSession,
    organization_id: UUID | None,
    storage_ids: list[UUID],
    days: int = 7,
    hidden_tags: set[str] | None = None,
) -> dict[UUID, int]:
    """Count non-deleted items expiring within *days*, per storage location.

    The window is ``items.expiry.is_expiring_soon``. A missing organization
    gets zero counts, never another tenant's rows.
    """
    if not storage_ids or organization_id is None:
        return {}
    from app.services.items.expiry import expiry_today_async, is_expiring_soon

    today = await expiry_today_async(db, organization_id)
    rows = (
        await db.execute(
            select(
                Item.storage_location_id,
                func.count(Item.id).label('expiring'),
            )
            .where(
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
                in_ids(Item.storage_location_id, storage_ids),
                is_expiring_soon(today, days),
                general_rows(hidden_tags),
            )
            .group_by(Item.storage_location_id)
        )
    ).all()
    return {row[0]: row[1] for row in rows}


async def count_expiring_soon_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_id: UUID,
    *,
    days: int = 7,
    hidden_tags: set[str] | None = None,
) -> int:
    """Count non-deleted items in *storage_id* expiring within *days*.

    Through ``expiring_counts_by_location_async``, so detail and list agree.
    """
    counts = await expiring_counts_by_location_async(
        db, organization_id, [storage_id], days, hidden_tags
    )
    return counts.get(storage_id, 0)


async def get_storage_async(
    db: AsyncSession, organization_id: UUID, storage_id: UUID
) -> StorageLocation | None:
    """Async: fetch a single storage location by ID within organization."""
    return cast(
        StorageLocation | None,
        await db.scalar(
            select(StorageLocation).where(
                StorageLocation.id == storage_id,
                StorageLocation.organization_id == organization_id,
            )
        ),
    )


async def get_storages_async(
    db: AsyncSession, organization_id: UUID, storage_ids: Iterable[UUID]
) -> list[StorageLocation]:
    """:func:`get_storage_async` for many ids in one read, archived ones too."""
    result = await db.scalars(
        select(StorageLocation).where(
            StorageLocation.organization_id == organization_id,
            StorageLocation.id.in_(list(storage_ids)),
        )
    )
    return list(result.all())


async def find_by_context_tag_async(
    db: AsyncSession, organization_id: UUID, context_tag: str
) -> StorageLocation | None:
    """Async: find first storage location with given context_tag."""
    return cast(
        StorageLocation | None,
        await db.scalar(
            select(StorageLocation).where(
                StorageLocation.organization_id == organization_id,
                StorageLocation.context_tag == context_tag,
            )
        ),
    )


async def list_storages_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    context_tag: str | None = None,
    usage: str | None = None,
    limit: int = 200,
    offset: int = 0,
    hidden_tags: set[str] | None = None,
) -> list[StorageLocation]:
    """Async: return storage locations for *organization_id* with optional filters."""
    query = select(StorageLocation).where(
        StorageLocation.organization_id == organization_id,
        not_archived_condition(),
        general_places(hidden_tags),
    )
    if context_tag:
        query = query.where(StorageLocation.context_tag == context_tag)
    if usage:
        query = query.where(StorageLocation.usage == usage)
    result = await db.scalars(
        query.order_by(StorageLocation.name.asc()).offset(offset).limit(limit)
    )
    return list(result.all())


async def is_descendant_async(
    db: AsyncSession,
    organization_id: UUID,
    ancestor_id: UUID,
    node_id: UUID,
) -> bool:
    """Return True if *node_id* is a descendant of *ancestor_id*."""
    cte = (
        select(StorageLocation.id)
        .where(
            StorageLocation.parent_id == ancestor_id,
            StorageLocation.organization_id == organization_id,
        )
        .cte(name='descendants', recursive=True)
    )
    cte = cte.union_all(
        select(StorageLocation.id)
        .join(cte, StorageLocation.parent_id == cte.c.id)
        .where(StorageLocation.organization_id == organization_id)
    )
    result = await db.scalar(select(cte.c.id).where(cte.c.id == node_id).limit(1))
    return result is not None


async def descendant_ids_async(
    db: AsyncSession, organization_id: UUID, node_id: UUID
) -> list[UUID]:
    """All descendant ids below *node_id* (recursive CTE, excludes the node)."""
    below = await descendants_of_async(db, organization_id, [node_id])
    return below.get(node_id, [])


async def descendants_of_async(
    db: AsyncSession, organization_id: UUID, node_ids: Iterable[UUID]
) -> dict[UUID, list[UUID]]:
    """:func:`descendant_ids_async` for many nodes in one read.

    A node with nothing below it is left out.
    """
    cte = (
        select(StorageLocation.parent_id.label('node_id'), StorageLocation.id)
        .where(
            in_ids(StorageLocation.parent_id, node_ids),
            StorageLocation.organization_id == organization_id,
        )
        .cte(name='descendant_ids', recursive=True)
    )
    cte = cte.union_all(
        select(cte.c.node_id, StorageLocation.id)
        .join(cte, StorageLocation.parent_id == cte.c.id)
        .where(StorageLocation.organization_id == organization_id)
    )
    below: dict[UUID, list[UUID]] = {}
    for node_id, place in (await db.execute(select(cte.c.node_id, cte.c.id))).all():
        below.setdefault(node_id, []).append(place)
    return below


async def subtree_and_ancestors_async(
    db: AsyncSession, organization_id: UUID, node_id: UUID
) -> tuple[list[StorageLocation], list[StorageLocation]]:
    """The location with everything below it, and the chain above it.

    Returns ``(subtree, ancestors)``: the node then its descendants (unordered),
    and ancestors nearest first. An archived node answers ``([], [])`` and hides
    what hangs from it; an archived ancestor ends the chain. Two recursive
    queries, never the size of the organization.
    """
    visible = (
        StorageLocation.organization_id == organization_id,
        not_archived_condition(),
    )
    below = (
        select(StorageLocation.id)
        .where(StorageLocation.id == node_id, *visible)
        .cte(name='subtree_ids', recursive=True)
    )
    below = below.union_all(
        select(StorageLocation.id)
        .join(below, StorageLocation.parent_id == below.c.id)
        .where(*visible)
    )
    subtree_rows = (
        await db.scalars(
            select(StorageLocation).where(StorageLocation.id.in_(select(below.c.id)))
        )
    ).all()
    node = next((row for row in subtree_rows if row.id == node_id), None)
    if node is None:
        return [], []
    subtree = [node, *(row for row in subtree_rows if row.id != node_id)]

    above = (
        select(StorageLocation.id, StorageLocation.parent_id, literal(1).label('depth'))
        .where(StorageLocation.id == node.parent_id, *visible)
        .cte(name='ancestor_ids', recursive=True)
    )
    above = above.union_all(
        select(StorageLocation.id, StorageLocation.parent_id, above.c.depth + 1)
        .join(above, StorageLocation.id == above.c.parent_id)
        .where(*visible)
    )
    ancestor_rows = (
        await db.scalars(
            select(StorageLocation)
            .join(above, StorageLocation.id == above.c.id)
            .order_by(above.c.depth)
        )
    ).all()
    return subtree, list(ancestor_rows)


async def list_holding_stock_with_ancestors_async(
    db: AsyncSession, organization_id: UUID, *, usage: str
) -> list[StorageLocation]:
    """The locations of *usage* that hold a live record, and the chains above them.

    One statement, so empty shelves are never read. Archived locations are
    hidden and hide the chain above them.
    """
    visible = (
        StorageLocation.organization_id == organization_id,
        not_archived_condition(),
    )
    holders = (
        select(StorageLocation.id, StorageLocation.parent_id)
        .where(
            *visible,
            StorageLocation.usage == usage,
            exists().where(
                Item.storage_location_id == StorageLocation.id,
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
            ),
        )
        .cte(name='holders_and_ancestors', recursive=True)
    )
    holders = holders.union(
        select(StorageLocation.id, StorageLocation.parent_id)
        .join(holders, StorageLocation.id == holders.c.parent_id)
        .where(*visible)
    )
    rows = await db.scalars(
        select(StorageLocation)
        .where(StorageLocation.id.in_(select(holders.c.id)))
        .order_by(StorageLocation.name.asc())
    )
    return list(rows.all())


async def list_storages_by_ids_async(
    db: AsyncSession, organization_id: UUID, storage_ids: Iterable[UUID]
) -> list[StorageLocation]:
    """The listed locations that exist and are not archived, by name."""
    wanted = list(set(storage_ids))
    found: list[StorageLocation] = []
    for start in range(0, len(wanted), 5000):
        found += (
            await db.scalars(
                select(StorageLocation).where(
                    StorageLocation.organization_id == organization_id,
                    StorageLocation.id.in_(wanted[start : start + 5000]),
                    not_archived_condition(),
                )
            )
        ).all()
    return sorted(found, key=lambda row: row.name)


def not_archived_condition() -> ColumnElement[bool]:
    """SQLAlchemy condition: archived rows are hidden from lists.

    The flag lives in the JSON ``settings`` (no Core column); rows with a NULL
    or missing flag stay visible.
    """
    return cast(
        ColumnElement[bool],
        StorageLocation.settings['archived'].as_string().is_distinct_from('true'),
    )


async def list_archived_async(
    db: AsyncSession,
    organization_id: UUID,
    claimed_tags: set[str] | None = None,
) -> list[StorageLocation]:
    """The locations every other listing hides — the screen that restores them.

    ``claimed_tags`` applies the active tab's module-data policy, so a restored
    row appears there.
    """
    stmt = (
        select(StorageLocation)
        .where(
            StorageLocation.organization_id == organization_id,
            StorageLocation.settings['archived'].as_string() == 'true',
        )
        .order_by(StorageLocation.name.asc())
    )
    if claimed_tags:
        stmt = stmt.where(
            or_(
                StorageLocation.context_tag.is_(None),
                ~StorageLocation.context_tag.in_(claimed_tags),
            )
        )
    result = await db.scalars(stmt)
    return list(result.all())


async def get_breadcrumb_async(
    db: AsyncSession, storage_id: UUID, organization_id: UUID
) -> list[StorageLocationBreadcrumb]:
    path: list[StorageLocationBreadcrumb] = []
    current_id: UUID | None = storage_id
    visited: set[UUID] = set()
    while current_id and current_id not in visited:
        visited.add(current_id)
        loc = await db.scalar(
            select(StorageLocation).where(
                StorageLocation.id == current_id,
                StorageLocation.organization_id == organization_id,
            )
        )
        if not loc:
            break
        path.insert(0, StorageLocationBreadcrumb(id=loc.id, name=loc.name))
        current_id = loc.parent_id
    return path


def walk_order(row: StorageLocation) -> tuple[bool, int, str, str]:
    """The order a person reads siblings in: their walk number, then name."""
    return (row.sequence is None, row.sequence or 0, row.name.casefold(), str(row.id))


def build_tree(
    locations: list[StorageLocation],
    item_counts: dict[UUID, int],
) -> list[StorageLocationNode]:
    """Builds a nested tree from a flat list of StorageLocation objects.

    Roots and children stand in walk order, the order the location lists page
    in.
    """
    locations = sorted(locations, key=walk_order)
    node_map: dict[UUID, StorageLocationNode] = {}
    below: dict[UUID, int] = {}
    for loc in locations:
        if loc.parent_id is not None and loc.parent_id != loc.id:
            below[loc.parent_id] = below.get(loc.parent_id, 0) + 1
    for loc in locations:
        node_map[loc.id] = StorageLocationNode(
            id=loc.id,
            name=loc.name,
            parent_id=loc.parent_id,
            usage=loc.usage,
            location_type_id=loc.storage_type_id,
            short_code=loc.short_code,
            sequence=loc.sequence,
            # NULL means universal, so leaving the tag out would assert the
            # opposite of it.
            context_tag=loc.context_tag,
            partner_name=loc.partner_name,
            items_count=item_counts.get(loc.id, 0),
            children_count=below.get(loc.id, 0),
            children=[],
        )

    roots: list[StorageLocationNode] = []
    for loc in locations:
        node = node_map[loc.id]
        if loc.parent_id and loc.parent_id in node_map:
            node_map[loc.parent_id].children.append(node)
        else:
            roots.append(node)

    # Nodes reaching no root (a cycle, or below one) would be dropped and their
    # items unreachable from the UI: attach them as roots and warn.
    reachable: set[UUID] = set()
    stack = list(roots)
    while stack:
        node = stack.pop()
        reachable.add(node.id)
        stack.extend(node.children)

    unreachable = [node for node in node_map.values() if node.id not in reachable]
    if unreachable:
        for node in unreachable:
            node.children = []  # break loop edges; the tree must stay finite
        roots.extend(unreachable)
        logger.warning(
            'Storage tree: %d node(s) unreachable from the roots '
            '(cycle or dangling parent), attached as roots: %s',
            len(unreachable),
            [str(node.id) for node in unreachable],
        )

    _fill_subtree_counts(roots)
    return roots


def with_subtree_products(
    nodes: list[StorageLocationNode], products: dict[UUID, set[ProductRow]]
) -> tuple[list[StorageLocationNode], set[ProductRow]]:
    """The nodes with their count of distinct products, own and below, and those products.

    Counts do not add up here: one product on two shelves of a cupboard is one
    product of the cupboard. Run before the tree is cut to a depth.
    """
    counted: list[StorageLocationNode] = []
    found: set[ProductRow] = set()
    for node in nodes:
        children, below = with_subtree_products(node.children, products)
        held = products.get(node.id, set()) | below
        counted.append(
            node.model_copy(
                update={'children': children, 'subtree_products_count': len(held)}
            )
        )
        found |= held
    return counted, found


def ids_below(locations: list[StorageLocation], parent_id: UUID | None) -> list[UUID]:
    """Every location under ``parent_id`` (all of them for ``None``), each once.

    Cycle-guarded: it runs on whatever is in the table.
    """
    children_of: dict[UUID | None, list[UUID]] = {}
    for loc in locations:
        children_of.setdefault(loc.parent_id, []).append(loc.id)
    if parent_id is None:
        return [loc.id for loc in locations]
    seen: set[UUID] = set()
    stack = list(children_of.get(parent_id, ()))
    while stack:
        node_id = stack.pop()
        if node_id in seen:
            continue
        seen.add(node_id)
        stack.extend(children_of.get(node_id, ()))
    return list(seen)


def tree_level(
    roots: list[StorageLocationNode],
    *,
    parent_id: UUID | None,
    depth: int,
) -> list[StorageLocationNode]:
    """Cut a built tree to ``depth`` levels, starting at the roots or below one.

    With ``parent_id`` the answer is the levels *below* it (none if unknown).
    Nodes keep the whole tree's counts; only ``children`` is cut.
    """
    start = roots
    if parent_id is not None:
        found: StorageLocationNode | None = None
        stack = list(roots)
        while stack and found is None:
            node = stack.pop()
            if node.id == parent_id:
                found = node
            else:
                stack.extend(node.children)
        start = found.children if found is not None else []

    def cut(nodes: list[StorageLocationNode], left: int) -> list[StorageLocationNode]:
        return [
            node.model_copy(
                update={'children': cut(node.children, left - 1) if left > 1 else []}
            )
            for node in nodes
        ]

    return cut(start, depth)


def _fill_subtree_counts(nodes: list[StorageLocationNode]) -> int:
    """Sum each node's own items with everything below it (ADR-018).

    Run after loop edges are broken, so it cannot loop.
    """
    total = 0
    for node in nodes:
        node.subtree_items_count = node.items_count + _fill_subtree_counts(
            node.children
        )
        total += node.subtree_items_count
    return total


async def ensure_short_code_async(
    db: AsyncSession, storage: StorageLocation, *, user_id: UUID | None = None
) -> StorageLocation:
    """Give a location that has no code the one it would get as a new place.

    Journalled under *user_id* as a renumber journals a changed code. One that
    has a code keeps it and writes nothing.
    """
    if not storage.short_code:
        # The organization's code lock first, as renumber and create take it,
        # then the row again under its lock: a second request finds the code
        # given and journals nothing.
        await acquire_advisory_lock(db, f'storage_codes:{storage.organization_id}')
        await db.refresh(storage, with_for_update=True)
    if not storage.short_code:
        from app.models.audit_log import AuditAction, AuditTargetType
        from app.services.audit_service import log_action_async
        from app.services.storage._codes import code_for_new_location_async

        storage.short_code = await code_for_new_location_async(
            db, storage.organization_id, storage.parent_id
        )
        await db.flush()
        await db.refresh(storage)
        await log_action_async(
            db,
            organization_id=storage.organization_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.STORAGE,
            target_id=storage.id,
            snapshot={
                'name': storage.name,
                'before': {'short_code': None},
                'after': {'short_code': storage.short_code},
            },
        )
    return storage


async def scannable_code_async(
    db: AsyncSession, organization_id: UUID, storage_id: UUID
) -> str | None:
    """The code a worker can scan to name a location, or ``None`` when none exists.

    Its own short code, else the lowest STORAGE pool label's — the two shapes
    ``find_by_scanned_code_async`` answers to.
    """
    own = await db.scalar(
        select(StorageLocation.short_code).where(
            StorageLocation.id == storage_id,
            StorageLocation.organization_id == organization_id,
        )
    )
    if own:
        return own
    return cast(
        str | None,
        await db.scalar(
            select(func.min(LabelPool.short_code)).where(
                LabelPool.target_storage_location_id == storage_id,
                LabelPool.organization_id == organization_id,
                LabelPool.label_type == 'STORAGE',
            )
        ),
    )


async def find_by_scanned_code_async(
    db: AsyncSession, organization_id: UUID, code: str
) -> StorageLocation | None:
    """The location a scanned code names, without taking a scan's side effects.

    Its own short code or a pool label's, as the scan chain's storage providers
    answer. Only reads: the label is not counted as scanned.
    """
    shelf = await db.scalar(
        select(StorageLocation).where(
            StorageLocation.short_code == code,
            StorageLocation.organization_id == organization_id,
        )
    )
    if shelf is not None:
        return shelf
    return cast(
        StorageLocation | None,
        await db.scalar(
            select(StorageLocation)
            .join(
                LabelPool,
                LabelPool.target_storage_location_id == StorageLocation.id,
            )
            .where(
                LabelPool.short_code == code,
                LabelPool.organization_id == organization_id,
                LabelPool.label_type == 'STORAGE',
            )
        ),
    )
