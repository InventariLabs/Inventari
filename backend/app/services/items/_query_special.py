"""Specialized view-specific queries.

Groups the ``get_*_or_404``,
``get_archived_items`` and ``get_product_template_or_404`` families. These
are the queries backing dashboard widgets, alerts, archive views and
PO/template lookups. Single-item lookups live in ``_query_get.py``,
listings in ``_query_listing.py``, and lookups/counts in
``_query_lookup.py``.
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

    ``for_update`` takes the row lock a read-modify-write needs. The edit
    path computes ``delta = new - old`` from the quantity it read here, so
    two edits in flight both measured against the same stale ``old``: their
    deltas both reached the quants and ``Item.quantity`` kept whichever
    write landed last, leaving the cache and the stock it stands for at two
    different numbers for good. The scanning paths took this lock through
    ``get_by_id_for_update_async`` already; this is the same lock — ``FOR NO
    KEY UPDATE``, which leaves foreign key checks alone — on the door the
    form uses.

    The eager load changes with it: a row lock cannot ride an outer join, so
    the locking read fetches the unit in a second query instead.

    ``include_archived`` answers a screen whose record stays reachable after
    archiving — the archive is a soft delete, and a card linked from
    assignment history needs the row to render its archived state. The
    default keeps hiding it behind the archive-pointing 404 the live lists
    expect.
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
        # A soft-deleted product is in the archive, not nowhere:
        # the same 404 status — it is not part of the live lists — but a
        # code that lets the detail page say so and point at the archive
        # instead of claiming the record stopped existing.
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
    """The date the archive sorts by: when a record was archived.

    A record archived without one sorts by the day it was made.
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
    """List soft-deleted items, newest archived first, optionally scoped by module context.

    The order is total — the archive date (:func:`_archived_at`), then the id —
    because records archived in one go share an instant, and a page boundary
    between them would otherwise show one twice and hide another. The next
    page is asked for with the last row of this one (``after``: its date and
    id) rather than with a larger ``offset``, so a page deep in an archive
    that only grows costs what the first one costs. The count is the whole
    answer to the filters; a caller holding it from the first page passes it
    back as ``known_total`` and it is not taken again. ``count_up_to`` stops
    that count one row past it, so a total above it means the archive holds
    more (``db_utils.LIST_COUNT_CAP``).

    context_tag: positive filter — only items whose category has this tag.
    claimed_tags: negative filter — exclude items whose category tag is in
        this set (used by the Inventory view via exclude_module_contexts).
    module_scope: positive filter — everything one named vertical module
        counts as its own, which is ``context_tag`` plus the records filed
        under no category at all. A module's own Archive wants this one: the
        equipment form has never required a category, so an asset saved
        without one was archived out of the module's sight and could not be
        restored from inside it. A module nobody registered claims nothing.
    search: same ILIKE fields as the active list (``get_items``) — the
        archive is that list in another state, so it narrows the same way.
    Returns (items, total) so callers can build a paginated envelope.
    """
    conditions: list[ColumnElement[bool]] = [
        # The organization and the archived state are what the index is on;
        # the shelves keep the list to records that stand on one.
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

    ``delete_item`` writes the note and the quantity into the ``DELETED``
    history entry; a product deleted, restored and deleted again has several,
    and the latest one is the deletion the archive is showing.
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
