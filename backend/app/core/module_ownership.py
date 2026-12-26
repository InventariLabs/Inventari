"""Whose records these are: the predicates every list filters by.

What a named vertical module counts as its own, and what a general (non-module)
list may show, are mirrors of each other. They live in the core because modules
ask them too, so a module's list and a location row cannot disagree.
"""

from collections.abc import Callable, Iterable
from uuid import UUID

from sqlalchemy import Select, and_, bindparam, false, func, or_, select, true
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute
from sqlalchemy.sql.elements import ColumnElement

from app.core.module_scope import get_claimed_modules, get_context_tags_of
from app.models.category import Category
from app.models.item import Item
from app.models.storage_location import StorageLocation


def unclaimed_by_a_module(claimed_tags: set[str]) -> ColumnElement[bool]:
    """Rows a general (non-module) list is allowed to show.

    The category decides: one claimed by a module hides the record, any other
    keeps it, even when a module created the record. Only a record without a
    category falls through to its ``module_name`` or ``meta_data`` namespace.

    Asked as "not among the claimed categories", one uncorrelated set. A lookup
    correlated with each record keeps the same records, but the planner prices
    it per record and walks an index instead of reading the table, more than
    three times slower on a warehouse count. ``correlate(None)`` keeps the set
    independent of a statement that joins ``categories`` itself.
    """
    claimed_modules = get_claimed_modules()
    if not claimed_tags and not claimed_modules:
        return true()

    claimed_categories = (
        select(Category.id)
        .where(Category.context_tag.in_(claimed_tags))
        .correlate(None)
    )
    return or_(
        and_(
            Item.category_id.isnot(None),
            Item.category_id.notin_(claimed_categories),
        ),
        and_(
            Item.category_id.is_(None),
            or_(
                Item.module_name.is_(None),
                Item.module_name.notin_(claimed_modules),
            ),
            # An unstamped record with a claimed module's meta_data is that
            # module's, as in ``claimed_by_module``.
            *[
                ~Item.meta_data[claimed].isnot(None)
                for claimed in sorted(claimed_modules)
            ],
        ),
    )


def claimed_by_module(
    module_name: str,
    context_tags: set[str],
    category_ids: Iterable[UUID] | None = None,
) -> ColumnElement[bool]:
    """Rows one named vertical module counts as its own.

    The mirror of :func:`unclaimed_by_a_module`, reading in the same order: the
    category first, and ``module_name`` only for a record filed under none. In
    the other order an asset re-filed under an ordinary category would show in
    the module's list only.

    *category_ids*, when the caller has read them, are the categories that carry
    those tags (:func:`claimed_category_ids_async`). As literal values they let
    the planner see how few records stand under them and use the category index;
    asked through the categories table, it walks every record.
    """
    if category_ids is not None:
        category_side: ColumnElement[bool] = Item.category_id.in_(
            bindparam(
                'claimed_category_ids',
                list(category_ids),
                expanding=True,
                literal_execute=True,
                unique=True,
            )
        )
    elif context_tags:
        category_side = Item.category.has(Category.context_tag.in_(context_tags))
    else:
        category_side = false()
    return or_(
        category_side,
        and_(
            Item.category_id.is_(None),
            or_(
                Item.module_name == module_name,
                # A record written straight to the table (an import, a fixture,
                # anything older than the column) has no ``module_name``, only
                # the module's meta_data.
                Item.meta_data[module_name].isnot(None),
            ),
        ),
    )


def item_belongs_to_module(
    item: Item, module_name: str, context_tags: set[str]
) -> bool:
    """Whether one loaded record is *module_name*'s own.

    :func:`claimed_by_module` in Python, for a row already read.
    """
    if item.category_id is not None:
        return item.category is not None and item.category.context_tag in context_tags
    return item.module_name == module_name or (
        (item.meta_data or {}).get(module_name) is not None
    )


async def hidden_module_tags_async(
    db: AsyncSession, organization_id: UUID
) -> set[str] | None:
    """The category tags a general report hides for this organization.

    Unless the organization's ``show_module_data`` is on, a record a vertical
    module claims stays out of general reports, as it stays out of the products
    list: a household's statistics do not count the family laptop among the
    food. ``None`` when nothing is hidden: the setting is on, or no module claims
    a tag.
    """
    from app.core.module_scope import get_claimed_context_tags
    from app.models.organization import Organization

    settings = await db.scalar(
        select(Organization.settings).where(Organization.id == organization_id)
    )
    if (settings or {}).get('show_module_data') is True:
        return None
    return get_claimed_context_tags() or None


def general_rows(hidden_tags: set[str] | None) -> ColumnElement[bool]:
    """The records a general report keeps, given :func:`hidden_module_tags_async`."""
    return unclaimed_by_a_module(hidden_tags) if hidden_tags else true()


def general_places(hidden_tags: set[str] | None) -> ColumnElement[bool]:
    """The places a general list keeps: the counterpart of :func:`general_rows`."""
    if not hidden_tags:
        return true()
    return or_(
        StorageLocation.context_tag.is_(None),
        StorageLocation.context_tag.notin_(hidden_tags),
    )


def outside_module_products(
    product_column: ColumnElement[UUID] | InstrumentedAttribute[UUID],
    organization_id: UUID,
    hidden_tags: set[str] | None,
) -> ColumnElement[bool]:
    """Rows of a per-product report whose product a general report keeps.

    Such a report (the cost ledger, the stock on a date) can leave out only a
    whole product, so one with any record a vertical module claims goes. Always
    true when nothing is hidden.
    """
    if not hidden_tags:
        return true()
    claimed = select(Item.template_id).where(
        Item.organization_id == organization_id,
        Item.template_id.is_not(None),
        ~general_rows(hidden_tags),
    )
    return product_column.notin_(claimed)


async def claimed_category_ids_async(
    db: AsyncSession, organization_id: UUID, tag: str
) -> list[UUID] | None:
    """The categories a module's tag claims, among those an organization uses:
    its own and the shared ones.

    ``None`` when *tag* names no registered module: such a tag is a plain label.
    """
    claimed = get_context_tags_of(tag)
    if not claimed:
        return None
    rows = await db.scalars(
        select(Category.id).where(
            Category.context_tag.in_(claimed),
            or_(
                Category.organization_id == organization_id,
                Category.organization_id.is_(None),
            ),
        )
    )
    return list(rows.all())


def items_with_context_tag(
    tag: str, category_ids: Iterable[UUID] | None = None
) -> ColumnElement[bool]:
    """The filter behind a ``context_tag`` ask on items.

    A tag that names a registered module is answered by
    :func:`claimed_by_module`, which includes the module's records filed under
    no category. Any other tag is an organization's plain label, matched on the
    category alone.

    *category_ids* are the claimed categories, read beforehand
    (:func:`claimed_category_ids_async`).
    """
    claimed = get_context_tags_of(tag)
    if claimed:
        return claimed_by_module(tag, claimed, category_ids)
    return and_(
        Item.category_id.isnot(None),
        Item.category.has(Category.context_tag == tag),
    )


#: One organization's records standing away from their own location for a
#: while, as ``select(<item id>, <location id>)`` — at most one row per record.
PlacementFn = Callable[[UUID], Select[tuple[UUID, UUID | None]]]

_placements: dict[str, PlacementFn] = {}


def register_record_placement(module_name: str, fn: PlacementFn) -> None:
    """Let a module say where its records stand while they are away from home.

    ``storage_location_id`` is a record's home. A module may place it elsewhere
    for a while, as equipment checked out to a place, without moving it;
    :func:`standing_location` then gives every reader the same answer. Called by
    the owning module at import time. A module outside the repository has no way
    to register, so its records stand at home.
    """
    _placements[module_name] = fn


def _placement_column(
    module_name: str, organization_id: UUID
) -> ColumnElement[UUID] | None:
    """The place *module_name* put a record, correlated by record id.

    ``None`` when the module registered no placement: its records stand at home.
    """
    fn = _placements.get(module_name)
    if fn is None:
        return None
    placed = fn(organization_id).subquery()
    item_id, location_id = placed.c
    return select(location_id).where(item_id == Item.id).limit(1).scalar_subquery()


def standing_location(module_name: str, organization_id: UUID) -> ColumnElement[UUID]:
    """Where one of *module_name*'s records stands now: the place a module put
    it while that lasts, its own location otherwise."""
    placed = _placement_column(module_name, organization_id)
    if placed is None:
        return Item.storage_location_id.expression
    return func.coalesce(placed, Item.storage_location_id)


def record_placements(
    organization_id: UUID,
) -> list[Select[tuple[UUID, UUID | None]]]:
    """Every module's placements of the organization, one select per module.

    Each is ``select(<item id>, <location id>)``, as registered. For a reader not
    narrowed to one module, such as the delete guard, which must refuse every
    place any module's record names. Joined to the records, the work follows the
    number of placements; a correlated column would run for every record.
    """
    return [fn(organization_id) for _, fn in sorted(_placements.items())]
