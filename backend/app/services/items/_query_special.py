"""Queries behind single views: the item and template 404 lookups, the
archive, and what a deletion or a production run left in the history.
"""

from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal
from typing import Any, NamedTuple
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, joinedload, noload, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.db_utils import in_ids
from app.core.exceptions import (
    EntityNotFoundError,
    NotFoundRejectionError,
)
from app.core.keyset import read_page_after
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory
from app.models.product_template import ProductTemplate


async def get_item_or_404_async(
    db: AsyncSession,
    item_id: UUID,
    user_storage_ids: list[UUID],
    *,
    for_update: bool = False,
    include_archived: bool = False,
) -> Item:
    """Return an item by id restricted to *user_storage_ids*, or 404.

    ``for_update`` takes the row lock (``FOR NO KEY UPDATE``, which leaves
    foreign key checks alone) a read-modify-write needs: the edit path computes
    ``delta = new - old`` from the quantity read here, and two edits measured
    against one stale ``old`` leave the cache and the stock at different
    numbers. A row lock cannot ride an outer join, so that read fetches the
    relations in further queries.

    ``include_archived`` answers a screen that still links to an archived
    record (a card in assignment history); by default an archived record is the
    archive-pointing 404 the live lists expect.
    """
    query = select(Item).where(
        Item.id == item_id, in_ids(Item.storage_location_id, user_storage_ids)
    )
    if for_update:
        query = query.options(
            selectinload(Item.uom), selectinload(Item.lot)
        ).with_for_update(of=Item, key_share=True)
    else:
        query = query.options(joinedload(Item.uom), joinedload(Item.lot))
    result = await db.scalars(query)
    item = result.first()
    if not item:
        raise EntityNotFoundError('item')
    if item.is_deleted and not include_archived:
        # Its own code, so the detail page can point at the archive instead of
        # claiming the record stopped existing.
        raise NotFoundRejectionError('item_archived')
    return item


async def production_order_number_for_item_async(
    db: AsyncSession,
    item_id: UUID,
) -> str | None:
    """The production batch that made *item*, when a production run created it."""
    birth = await db.scalar(
        select(ItemHistory.changes)
        .where(
            ItemHistory.item_id == item_id,
            ItemHistory.action == ItemAction.CREATED.value,
        )
        .order_by(ItemHistory.created_at.asc())
        .limit(1)
    )
    if not isinstance(birth, dict) or birth.get('reason') != 'production_run':
        return None
    number = birth.get('production_order_number')
    return number if isinstance(number, str) else None


def _archived_at() -> ColumnElement[Any]:
    """When a record was archived, or was made if it carries no archive date.

    ``ix_items_org_archived_at`` is on this exact expression.
    """
    return func.coalesce(Item.deleted_at, Item.created_at)


async def get_archived_items_async(
    db: AsyncSession,
    user_storage_ids: list[UUID],
    *,
    organization_id: UUID,
    offset: int = 0,
    limit: int = 50,
    after: tuple[datetime, UUID] | None = None,
    known_total: int | None = None,
    count_up_to: int | None = None,
    context_tag: str | None = None,
    claimed_tags: set[str] | None = None,
    module_scope: str | None = None,
    search: str | None = None,
) -> tuple[list[Item], int]:
    """List soft-deleted items, newest archived first, and their total.

    The order is the archive date (:func:`_archived_at`), then the id, because
    records archived in one go share an instant. Ask for the next page with
    ``after``, the last row's date and id: a larger ``offset`` costs more the
    deeper it reads. The total covers all the filters; pass it back as
    ``known_total`` to skip the count. ``count_up_to`` stops the count one row
    past it, so a total above it means "more" (``db_utils.LIST_COUNT_CAP``).

    context_tag: only items whose category has this tag.
    claimed_tags: exclude items whose category tag is in this set (the
        Inventory view, via exclude_module_contexts).
    module_scope: everything one vertical module counts as its own, which is
        ``context_tag`` plus its records filed under no category. A module's
        own Archive needs this one, or a record saved without a category could
        not be restored from inside it. An unregistered module claims nothing.
    search: the same fields as the active list (``get_items``).

    ``module_scope`` wins over ``context_tag``, and that over ``claimed_tags``.
    """
    conditions: list[ColumnElement[bool]] = [
        # The index is on the organization and the archived state; the shelves
        # keep the list to records that stand on one.
        Item.organization_id == organization_id,
        Item.is_deleted.is_(True),
        in_ids(Item.storage_location_id, user_storage_ids),
    ]

    if search:
        from ._search_terms import item_matches_text

        conditions.append(item_matches_text(search))

    if module_scope:
        from app.core.module_ownership import claimed_by_module
        from app.core.module_scope import get_context_tags_of

        conditions.append(
            claimed_by_module(module_scope, get_context_tags_of(module_scope))
        )
    elif context_tag:
        from app.models.category import Category

        conditions.extend(
            (
                Item.category_id.isnot(None),
                Item.category.has(Category.context_tag == context_tag),
            )
        )
    elif claimed_tags:
        from app.core.module_ownership import unclaimed_by_a_module

        conditions.append(unclaimed_by_a_module(claimed_tags))

    counted = select(Item.id).where(*conditions)
    if count_up_to is not None:
        counted = counted.limit(count_up_to + 1)
    total = (
        known_total
        if known_total is not None
        else await db.scalar(select(func.count()).select_from(counted.subquery()))
    )

    async def read(
        extra: Sequence[ColumnElement[bool]], order: Sequence[Any], size: int
    ) -> list[Item]:
        rows = await db.scalars(
            select(Item)
            .options(joinedload(Item.category), joinedload(Item.uom))
            .options(
                noload(Item.storage_location),
                noload(Item.template),
            )
            .where(*conditions, *extra)
            .order_by(*order)
            .offset(0 if after else offset)
            .limit(size)
        )
        return list(rows.all())

    if after is None:
        page = await read([], [_archived_at().desc(), Item.id], limit)
    else:
        page = await read_page_after(
            read, moment=_archived_at(), row_id=Item.id, after=after, limit=limit
        )
    return page, int(total or 0)


class DeletionDetails(NamedTuple):
    """What the ``DELETED`` history entry kept of an archived product."""

    #: The note typed into the delete dialog.
    notes: str | None = None
    #: What restoring brings back, not the zero the archived row holds now.
    quantity: Decimal | None = None


async def get_deletion_details_async(
    db: AsyncSession, item_ids: list[UUID]
) -> dict[UUID, DeletionDetails]:
    """The latest deletion entry per archived product.

    A product deleted, restored and deleted again has several ``DELETED``
    history entries; the latest is the deletion the archive shows.
    """
    if not item_ids:
        return {}
    rows = await db.execute(
        select(ItemHistory.item_id, ItemHistory.changes)
        .where(
            ItemHistory.item_id.in_(item_ids),
            ItemHistory.action == ItemAction.DELETED.value,
        )
        .order_by(ItemHistory.created_at.desc())
    )
    details: dict[UUID, DeletionDetails] = {}
    for item_id, changes in rows:
        entry = changes or {}
        quantity = entry.get('old_quantity')
        details.setdefault(
            item_id,
            DeletionDetails(
                notes=entry.get('notes') or None,
                quantity=None if quantity is None else Decimal(str(quantity)),
            ),
        )
    return details


def get_product_template_or_404(
    db: Session,
    template_id: UUID,
    organization_id: UUID,
) -> ProductTemplate:
    template = db.get(ProductTemplate, template_id)
    if not template:
        raise EntityNotFoundError('product_template')
    if template.organization_id and template.organization_id != organization_id:
        raise EntityNotFoundError('product_template')
    return template
