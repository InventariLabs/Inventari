from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import in_ids, paginate_async
from app.core.logging import get_logger
from app.core.module_ownership import general_rows
from app.models.item import Item
from app.models.storage_location import StorageLocation

from ._search_terms import item_matches_text

logger = get_logger(__name__)


async def search_by_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    query_text: str | None = None,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    storage_location_id: UUID | None = None,
    is_deleted: bool = False,
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[Item], int]:

    q = (
        select(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(
            StorageLocation.organization_id == organization_id,
            # Named on the record too: with the tenant only on the joined
            # table, the planner cannot use ``ix_items_org_created`` for the
            # ordering and walks other tenants' rows.
            Item.organization_id == organization_id,
            Item.is_deleted == is_deleted,
        )
    )

    if query_text:
        q = q.where(item_matches_text(query_text, organization_id))

    if category_id:
        q = q.where(Item.category_id == category_id)

    if context_tag:
        from app.core.module_ownership import items_with_context_tag

        q = q.where(items_with_context_tag(context_tag))

    if storage_location_id:
        q = q.where(Item.storage_location_id == storage_location_id)

    return await paginate_async(
        db,
        q.order_by(Item.created_at.desc()),
        limit=limit,
        offset=offset,
    )


async def search_cursor_paginated_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    storage_ids: list[UUID] | None = None,
    storage_id: UUID | None = None,
    search: str | None = None,
    quantity_above: Decimal | None = None,
    cursor_ts: datetime | None = None,
    cursor_id: UUID | None = None,
    limit: int = 50,
    hidden_tags: set[str] | None = None,
) -> list[Item]:
    """Cursor (keyset) pagination on Item.created_at for infinite-scroll UIs.

    Returns up to *limit* items ordered by created_at DESC, id DESC, with the
    text search shared with the other item reads and a stock floor (strictly
    above *quantity_above*). Pass both halves of the (cursor_ts, cursor_id)
    pair: without the id, rows sharing a created_at (bulk imports) are skipped
    or returned twice across pages.
    """
    from sqlalchemy import and_, or_
    from sqlalchemy.orm import joinedload

    q = select(Item).options(joinedload(Item.category), joinedload(Item.uom))
    q = q.where(general_rows(hidden_tags))

    if storage_ids:
        q = q.where(in_ids(Item.storage_location_id, storage_ids))
    if storage_id:
        q = q.where(Item.storage_location_id == storage_id)
    if search:
        q = q.where(item_matches_text(search, organization_id))
    if quantity_above is not None:
        # Applied before the LIMIT: after it, a page full of emptied records
        # would push off the record that still has goods. NULL fails the
        # comparison too, so records without a tracked quantity also drop.
        q = q.where(Item.quantity > quantity_above)
    if cursor_ts is not None:
        if cursor_id is not None:
            q = q.where(
                or_(
                    Item.created_at < cursor_ts,
                    and_(Item.created_at == cursor_ts, Item.id < cursor_id),
                )
            )
        else:
            q = q.where(Item.created_at < cursor_ts)
    q = q.where(
        Item.is_deleted.is_(False),
        Item.storage_location_id.isnot(None),
    )
    if organization_id is not None:
        # Tenant scoping MUST be applied unconditionally. Relying solely on
        # ``storage_ids`` leaks cross-tenant when the caller's org has zero
        # storage locations (storage_ids == [] -> the IN filter is skipped).
        q = q.where(Item.organization_id == organization_id)

    result = await db.scalars(
        q.order_by(Item.created_at.desc(), Item.id.desc()).limit(limit)
    )
    return list(result.unique().all())


async def search_stock_summary_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    storage_ids: list[UUID] | None = None,
    search: str | None = None,
    quantity_above: Decimal | None = None,
    limit: int = 50,
    hidden_tags: set[str] | None = None,
) -> list[tuple[Item, Decimal, bool]]:
    """Distinguishable stock rows individually, interchangeable ones summed.

    Records with a best-before or a serial come back one by one; the rest come
    back as one row per (product, shelf) with the shelf's total, so no record
    is counted twice. Records without a template group by their name.

    The summing happens in SQL before any page is cut, or the total would
    depend on the page size. Rows are ordered newest first, a group by its
    newest record, and the page is a top-N over both kinds: a shelf whose
    dated records fill it leaves its undated remainder out.

    Returns ``(item, offered_quantity, merged)`` triples: ``merged`` marks the
    summed rows, whose ``offered_quantity`` is the group's total and whose
    other fields come from the group's newest record.
    """
    from sqlalchemy import String, and_, func, or_
    from sqlalchemy.dialects.postgresql import aggregate_order_by
    from sqlalchemy.orm import joinedload

    def _base_filters(q: Select[Any]) -> Select[Any]:
        q = q.where(
            Item.is_deleted.is_(False),
            Item.storage_location_id.isnot(None),
            general_rows(hidden_tags),
        )
        if storage_ids:
            q = q.where(in_ids(Item.storage_location_id, storage_ids))
        if search:
            q = q.where(item_matches_text(search, organization_id))
        if quantity_above is not None:
            q = q.where(Item.quantity > quantity_above)
        # MUST be unconditional, as in the cursor search above.
        q = q.where(Item.organization_id == organization_id)
        return q

    # The date or the serial tells these apart, so they travel individually.
    distinct_q = _base_filters(
        select(Item).options(joinedload(Item.category), joinedload(Item.uom))
    ).where(or_(Item.expiry_date.isnot(None), Item.serial_number.isnot(None)))
    distinct_rows = list(
        (
            await db.scalars(
                distinct_q.order_by(Item.created_at.desc(), Item.id.desc()).limit(limit)
            )
        )
        .unique()
        .all()
    )

    # One row per (product or name, shelf). The where is the exact complement
    # of the pass above, or the same goods would be offered twice.
    group_key = func.coalesce(func.cast(Item.template_id, String), 'name:' + Item.name)
    grouped_q = _base_filters(
        select(
            Item.storage_location_id.label('shelf_id'),
            group_key.label('group_key'),
            # The group's newest record represents it; the ordered aggregate
            # yields its single id.
            func.array_agg(
                aggregate_order_by(Item.id, Item.created_at.desc(), Item.id.desc())
            )[1].label('seed_id'),
            func.sum(Item.quantity).label('total'),
        )
        .group_by(Item.storage_location_id, group_key)
        .order_by(func.max(Item.created_at).desc())
        .limit(limit)
    )
    grouped = grouped_q.where(
        Item.expiry_date.is_(None), Item.serial_number.is_(None)
    ).subquery()
    summed = await db.execute(
        select(Item, grouped.c.total)
        .join(
            grouped,
            and_(
                Item.storage_location_id == grouped.c.shelf_id,
                func.coalesce(func.cast(Item.template_id, String), 'name:' + Item.name)
                == grouped.c.group_key,
                Item.id == grouped.c.seed_id,
            ),
        )
        .where(
            # Redundant while the join rides the globally unique seed id; kept
            # so tenant scoping is visible here as in the cursor search.
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
        )
        .options(joinedload(Item.category), joinedload(Item.uom))
    )
    grouped_rows: list[tuple[Item, Decimal]] = [
        (item, total) for item, total in summed.unique().all()
    ]

    combined: list[tuple[Item, Decimal, bool]] = [
        *[(row, row.quantity, False) for row in distinct_rows],
        *[(item, total, True) for item, total in grouped_rows],
    ]
    combined.sort(key=lambda triple: triple[0].created_at, reverse=True)
    return [(item, offered, merged) for item, offered, merged in combined[:limit]]
