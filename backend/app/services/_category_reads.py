from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.item import Item


def _merge_field_definitions(
    existing: list[dict[str, Any]] | None,
    update: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    """Merge the field_definitions of a category *update*.

    (Declared module fields are merged by ``_merge_declared_field_definitions`` in
    ``app/core/_base_module.py``.)

    An incoming entry patches the stored one of its ``key``: it overrides the keys
    it carries and keeps the rest. ``label: None`` carries no name and erases
    nothing; ``''`` names a field blank. Users cannot grant ``is_system``.

    Omitting a user's field drops it, but system fields are kept: there is no
    delete verb for them, and refusing would make every client echo the whole
    catalog. Their label is locked one call up, in ``update_category``, which
    refuses a rename before this runs.
    """
    if update is None:
        return existing or []

    existing_by_key: dict[str, dict[str, Any]] = {f['key']: f for f in (existing or [])}
    result: dict[str, dict[str, Any]] = {}

    # Patch over the stored entry, stripping any attempted is_system grant.
    for field in update:
        key = field['key']
        prior = existing_by_key.get(key)
        merged: dict[str, Any] = {} if prior is None else dict(prior)
        for k, v in field.items():
            if k == 'is_system':
                continue
            if k == 'label' and v is None:
                # No name carried — the stored name stands (see the entry rule).
                continue
            merged[k] = v
        # Carry over existing is_system flag if set — user cannot override it
        if prior and prior.get('is_system'):
            merged['is_system'] = True
        result[key] = merged

    # Preserve existing system fields not included in user's update list
    for key, field in existing_by_key.items():
        if field.get('is_system') and key not in result:
            result[key] = field

    return list(result.values())


async def get_categories_async(
    db: AsyncSession, organization_id: UUID, include_inactive: bool = False
) -> list[Category]:
    """Fetch all categories visible to organization (org-specific + system)."""
    query = select(Category).where(
        or_(
            Category.organization_id == organization_id,
            Category.organization_id.is_(None),
        )
    )
    if not include_inactive:
        query = query.where(Category.is_active.is_(True))

    result = await db.scalars(query.order_by(Category.sort_order, Category.name))
    return list(result.all())


async def count_items_per_category_async(
    db: AsyncSession, organization_id: UUID, *, per_record: bool = False
) -> dict[UUID, int]:
    """How many products each category holds, keyed by category id.

    A product counts once however many records it has; a record without a
    catalogue card is its own product. With *per_record* every live record counts,
    for screens whose rows are physical things (assets). Categories with nothing
    filed are absent: callers default them to zero.
    """
    counted = (
        func.count(Item.id)
        if per_record
        else func.count(func.distinct(func.coalesce(Item.template_id, Item.id)))
    )
    rows = await db.execute(
        select(Item.category_id, counted)
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.category_id.isnot(None),
        )
        .group_by(Item.category_id)
    )
    return dict(rows.all())  # type: ignore[arg-type]


async def get_by_id_async(
    db: AsyncSession, organization_id: UUID, category_id: UUID
) -> Category | None:
    """Fetch a category by ID visible to *organization_id* (org-specific + system)."""
    result = await db.scalar(
        select(Category).where(
            Category.id == category_id,
            or_(
                Category.organization_id == organization_id,
                Category.organization_id.is_(None),
            ),
        )
    )
    return result


async def existing_category_ids_async(
    db: AsyncSession, organization_id: UUID, category_ids: set[UUID]
) -> set[UUID]:
    """The subset of *category_ids* visible to *organization_id*, in one query:
    the batch form of ``get_by_id_async``."""
    if not category_ids:
        return set()
    rows = await db.scalars(
        select(Category.id).where(
            Category.id.in_(category_ids),
            or_(
                Category.organization_id == organization_id,
                Category.organization_id.is_(None),
            ),
        )
    )
    return set(rows.all())


async def list_with_filters_async(
    db: AsyncSession,
    organization_id: UUID | None,
    *,
    include_inactive: bool = False,
    claimed_tags: set[str] | None = None,
) -> list[Category]:
    """List system and organization categories.

    Those whose ``context_tag`` is in *claimed_tags* are excluded (module-context
    isolation), and inactive ones unless requested.
    """
    from sqlalchemy import ColumnElement

    filters: list[ColumnElement[bool]] = [Category.organization_id.is_(None)]
    if organization_id is not None:
        filters.append(Category.organization_id == organization_id)

    query = select(Category).where(or_(*filters))

    if claimed_tags:
        query = query.where(
            or_(
                Category.context_tag.is_(None),
                Category.context_tag.notin_(claimed_tags),
            )
        )

    result = await db.scalars(query.order_by(Category.sort_order, Category.name))
    categories = list(result.all())
    if include_inactive:
        return categories
    return [c for c in categories if c.is_active]
