"""The items list with its totals, and the ``get_*_by_id`` family.

Lookup-by-barcode queries live in ``_query_lookup.py`` and the specialized
views (expiring, low_stock, archived) in ``_query_special.py``.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Select,
    and_,
    case,
    distinct,
    false,
    func,
    literal,
    or_,
    select,
    true,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, aliased, lazyload, selectinload
from sqlalchemy.sql.selectable import CTE, Subquery

from app.core.contracts import UserContextDTO
from app.core.db_utils import in_ids, paginate
from app.core.exceptions import (
    ContractViolationError,
    EntityNotFoundError,
)
from app.core.read_scope import keep_loaded
from app.core.txn_memo import records_locked
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom, UomCategory
from app.schemas.item import ProductPacks
from app.services.analytics._common import (
    VALUE_FROM_LAYERS,
    VALUE_FROM_PURCHASE_PRICE,
    VALUE_NOT_AVAILABLE_UNDER_FILTER,
    org_currency_filter,
)
from app.services.items.weight import (
    CONTINUOUS_UOM_CATEGORIES,
    REFERENCE_UNITS_PER_STORED_UNIT,
    VOLUME_UOM_CATEGORY,
)
from app.services.storage._queries import get_organization_storage_ids

from ._loaded import give_the_card_and_category
from ._query_per_product import page_of_products
from ._search_terms import item_matches_text
from ._unit_choice import PIECE_CATEGORY


def _apply_item_filters(  # noqa: C901 - the filter list is the list's contract
    query: Select[Any],
    *,
    organization_id: UUID | None = None,
    user_organization_id: UUID | None = None,
    user_storage_ids: list[UUID] | None = None,
    scope_organization_id: UUID | None = None,
    is_deleted: bool = False,
    location_usage: str | None = 'internal',
    include_empty: bool = False,
    storage_id: UUID | None = None,
    storage_ids: list[UUID] | None = None,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    claimed_tags: set[str] | None = None,
    search: str | None = None,
    expiring_days: int | None = None,
    only_expired: bool = False,
    only_low_stock: bool = False,
    needs_attention: bool = False,
    source_document_id: UUID | None = None,
    template_ids: list[UUID] | None = None,
    today: date | None = None,
    short_products_listed: bool = False,
) -> Select[Any]:
    """Every narrowing the items list supports, applied to any ``Item`` select.

    The list and the aggregates share this, so the footer sums describe the
    rows above them. The select must join ``Item`` to ``StorageLocation``.

    The scope is one of three:

    - *organization_id*: every location the organization owns, read through
      the join. Only this scope can list deleted records (*is_deleted*).
    - *user_organization_id*: the reader's organization, matched on the record
      too, so ``ix_items_org_created`` can serve a page.
    - *user_storage_ids*: only for a caller that names no organization. A long
      list of locations steers the planner onto a slow index, and more than
      32 767 cannot be bound to one statement.

    *scope_organization_id* narrows nothing. It names the organization whose
    stock ``only_low_stock`` sums as a whole, because a threshold belongs to a
    product rather than to a record.

    *short_products_listed* tells the location filter that the caller has
    already turned ``only_low_stock`` into ``template_ids``.
    """

    if organization_id is not None:
        query = query.where(
            StorageLocation.organization_id == organization_id,
            Item.is_deleted == is_deleted,
        )
    elif user_organization_id is not None:
        query = query.where(
            Item.organization_id == user_organization_id,
            StorageLocation.organization_id == user_organization_id,
            Item.is_deleted.is_(False),
        )
    else:
        query = query.where(
            in_ids(Item.storage_location_id, user_storage_ids or []),
            Item.is_deleted.is_(False),
        )

    # The organization a product's threshold is measured in.
    stock_org_id = organization_id or user_organization_id or scope_organization_id

    if location_usage:
        if include_empty:
            # "Show out of stock": a record with nothing left joins the rows
            # wherever it sits. Consuming the last unit files it under the
            # virtual Consumed location, which the internal default hides.
            query = query.where(
                or_(
                    StorageLocation.usage == location_usage,
                    Item.quantity <= 0,
                )
            )
        elif (
            (needs_attention or only_low_stock or short_products_listed)
            and location_usage == 'internal'
            and stock_org_id
        ):
            # A product used up to nothing is short, and has no record left
            # on a shelf: it joins by the record it was used up from, or the
            # count above the list names one product more than the rows.
            from app.services.items.low_stock import used_up_short_product_records

            query = query.where(
                or_(
                    StorageLocation.usage == location_usage,
                    Item.id.in_(
                        used_up_short_product_records(stock_org_id, claimed_tags)
                    ),
                )
            )
        else:
            query = query.where(StorageLocation.usage == location_usage)

    if storage_id:
        query = query.where(Item.storage_location_id == storage_id)
    if storage_ids:
        query = query.where(in_ids(Item.storage_location_id, storage_ids))
    if category_id:
        query = query.where(Item.category_id == category_id)

    if context_tag:
        from app.core.module_ownership import items_with_context_tag

        query = query.where(items_with_context_tag(context_tag))

    if claimed_tags:
        from app.core.module_ownership import unclaimed_by_a_module

        query = query.where(unclaimed_by_a_module(claimed_tags))

    if search:
        query = query.where(
            item_matches_text(search, organization_id or user_organization_id)
        )

    if only_low_stock:
        # The threshold belongs to the product, so the rows shown are all
        # the records of a short product.
        from app.services.items.low_stock import low_stock_template_ids

        # Without an organization the scope above is an empty list of
        # locations, so there is nothing to filter.
        if stock_org_id is not None:
            query = query.where(
                Item.template_id.in_(low_stock_template_ids(stock_org_id))
            )

    if expiring_days is not None or only_expired or needs_attention:
        if today is None:
            # The expiry filters cut on the organization's day
            # (TECHNICAL_DECISIONS §19), and the server's day does not stand in
            # for it. A caller with an organization forgot to pass it; one
            # without has an empty scope and nothing to date.
            if stock_org_id is not None:
                raise ContractViolationError(
                    "An expiry filter needs the organization's today; resolve "
                    'it with core_api.organizations.today_async and pass it '
                    'as *today*.'
                )
            return query.where(false())
        query = _apply_dated_filters(
            query,
            today=today,
            expiring_days=expiring_days,
            only_expired=only_expired,
            needs_attention=needs_attention,
            stock_org_id=stock_org_id,
            claimed_tags=claimed_tags,
        )

    if source_document_id:
        # Provenance lives in the item's history, one row per event; the
        # item's own column is never written.
        query = query.where(
            select(ItemHistory.id)
            .where(
                ItemHistory.item_id == Item.id,
                ItemHistory.source_document_id == source_document_id,
            )
            .exists()
        )
    # Neutral on purpose: whoever asks decides what the set of templates means
    # ("products with a formula" is maker's question).
    if template_ids:
        query = query.where(in_ids(Item.template_id, template_ids))

    return query


def _apply_dated_filters(
    query: Select[Any],
    *,
    today: date,
    expiring_days: int | None,
    only_expired: bool,
    needs_attention: bool,
    stock_org_id: UUID | None,
    claimed_tags: set[str] | None,
) -> Select[Any]:
    """The filters that ask which day it is, cut on the organization's *today*."""
    if expiring_days is not None:
        from app.services.items.expiry import is_expiring_soon

        # A horizon counted from *today*, and a floor that leaves out items
        # already past their date.
        query = query.where(is_expiring_soon(today, days=expiring_days))

    if only_expired:
        from app.services.items.expiry import is_expired

        query = query.where(is_expired(today))

    if needs_attention:
        # What the "needs attention" number counts: expired, expiring inside
        # the horizon, or a record of a product at its threshold. The three
        # filters combine with AND, so none of them can answer this OR. The
        # low-stock half keeps the count's module scoping.
        from app.services.items.expiry import (
            DEFAULT_EXPIRING_SOON_DAYS,
            is_expired,
            is_expiring_soon,
        )
        from app.services.items.low_stock import low_stock_template_ids

        reasons = [
            is_expired(today),
            is_expiring_soon(today, days=DEFAULT_EXPIRING_SOON_DAYS),
        ]
        if stock_org_id is not None:
            reasons.append(
                Item.template_id.in_(
                    low_stock_template_ids(stock_org_id, claimed_tags or None)
                )
            )
        query = query.where(or_(*reasons))

    return query


async def count_needing_attention_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    claimed_tags: set[str] | None,
    today: date,
) -> int:
    """How many rows the "needs attention" list has: the number that opens it.

    Not the sum of the shares beside it: ``low_stock`` counts products while
    the list shows records, and a record can be both dated and short.
    """
    query = _apply_item_filters(
        select(func.count(Item.id))
        .select_from(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
        user_organization_id=organization_id,
        claimed_tags=claimed_tags,
        needs_attention=True,
        today=today,
    )
    return await db.scalar(query) or 0


def get_items(
    db: Session,
    user: UserContextDTO | None = None,
    storage_id: UUID | None = None,
    storage_ids: list[UUID] | None = None,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    claimed_tags: set[str] | None = None,
    location_usage: str | None = 'internal',
    include_empty: bool = False,
    search: str | None = None,
    expiring_days: int | None = None,
    only_expired: bool = False,
    only_low_stock: bool = False,
    needs_attention: bool = False,
    offset: int = 0,
    limit: int = 100,
    user_storage_ids: list[UUID] | None = None,
    user_organization_id: UUID | None = None,
    sort_by: str | None = None,
    sort_order: str = 'asc',
    source_document_id: UUID | None = None,
    template_ids: list[UUID] | None = None,
    organization_id: UUID | None = None,
    is_deleted: bool = False,
    eager_load: bool = True,
    today: date | None = None,
    count_cap: int | None = None,
    product_packs: dict[UUID, ProductPacks] | None = None,
) -> tuple[list[Item], int]:
    """Fetch items with server-side filtering and pagination.

    The scope is ``organization_id``, or the reader's: ``user`` or
    ``user_storage_ids``, with ``user_organization_id`` so the page is served
    by the organization's own index rather than sorted in memory.

    *today* is the organization's own day, on which the expiry filters cut; it
    is resolved by the async caller, as the sync body has no clock for it.

    *count_cap* stops the count there (``db_utils.paginate``); the caller hands
    the same cap to ``from_slice``.

    A dict passed as *product_packs* asks for one row per product (see
    ``page_of_products``) and is filled with what each row stands for.
    """
    if (
        user_storage_ids is None
        and organization_id is None
        and user_organization_id is None
    ):
        if user and user.organization_id:
            user_storage_ids = get_organization_storage_ids(db, user.organization_id)
        else:
            user_storage_ids = []
    # Whether a product is running out is a sum over places this list may not
    # be showing, so the storage scope cannot answer it.
    scope_organization_id = (
        organization_id
        or user_organization_id
        or (user.organization_id if user else None)
    )

    short_products_listed = False
    if only_low_stock and scope_organization_id is not None:
        # Asked once and handed to the page and its count as a set: inside
        # both statements the sum over every record would run twice.
        from app.services.items.low_stock import low_stock_template_ids

        short = set(db.scalars(low_stock_template_ids(scope_organization_id)).all())
        template_ids = (
            [tid for tid in template_ids if tid in short]
            if template_ids
            else list(short)
        )
        if not template_ids:
            return [], 0
        only_low_stock = False
        short_products_listed = True

    query = _apply_item_filters(
        select(Item).join(StorageLocation),
        organization_id=organization_id,
        user_organization_id=user_organization_id,
        user_storage_ids=user_storage_ids,
        scope_organization_id=scope_organization_id,
        is_deleted=is_deleted,
        location_usage=location_usage,
        include_empty=include_empty,
        storage_id=storage_id,
        storage_ids=storage_ids,
        category_id=category_id,
        context_tag=context_tag,
        claimed_tags=claimed_tags,
        search=search,
        expiring_days=expiring_days,
        only_expired=only_expired,
        only_low_stock=only_low_stock,
        needs_attention=needs_attention,
        short_products_listed=short_products_listed,
        source_document_id=source_document_id,
        template_ids=template_ids,
        today=today,
    )

    # Loaded after the page is cut: joined, a search matching thousands of
    # records would carry four tables' columns into the sort that keeps fifty.
    loads = (
        (
            selectinload(Item.category),
            selectinload(Item.storage_location),
            selectinload(Item.uom),
            selectinload(Item.template),
            selectinload(Item.lot),
        )
        if eager_load
        else ()
    )
    if product_packs is not None:
        items, total, packs = page_of_products(
            db,
            query,
            loads=loads,
            sort_by=sort_by,
            sort_order=sort_order,
            limit=limit,
            offset=offset,
            count_cap=count_cap,
        )
        product_packs.update(packs)
        return items, total
    query = query.options(*loads)

    # Of the three alternatives to ``created_at`` only ``name`` has an index
    # for this list (``ix_items_org_name``): sorting a large organization by it
    # took three seconds a page. ``quantity`` and ``expiry_date`` have none on
    # purpose: stock movements rewrite them on the hottest write path, and each
    # write would pay for the index. The expiry sort is also on the effective
    # date (the batch's or, if earlier, the use-by given at opening), an
    # expression no plain index answers.
    _sort_cols = {
        'name': Item.name,
        'quantity': Item.quantity,
        'expiry_date': Item.effective_expiry_date,
    }
    sort_key = sort_by or 'created_at'
    order_col = _sort_cols.get(sort_key, Item.created_at)

    ordering = order_col.desc() if sort_order == 'desc' else order_col.asc()
    # Only ``expiry_date`` can be NULL, and a row without a date belongs at the
    # end either way. On the NOT NULL columns ``NULLS LAST`` would make
    # Postgres drop the DESC index for an in-memory sort.
    if sort_key == 'expiry_date':
        ordering = ordering.nullslast()
    query = query.order_by(ordering)

    return paginate(db, query, limit=limit, offset=offset, count_cap=count_cap)


@dataclass(frozen=True)
class ItemTotals:
    """What the list footer shows for the whole filtered set."""

    count: int
    #: How many products those records are of; a short product is counted in
    #: products.
    product_count: int
    total_weight: float
    #: Litres, kept apart from the kilograms of ``total_weight``. A line goes
    #: to the sum its own unit names, as in ``Item.total_weight_unit``.
    total_volume: float
    #: None when a filter narrowed the set and the organization prices from the
    #: cost ledger, which has no value for a slice (``get_items_aggregates``).
    total_value: float | None
    value_source: str
    unpriced_count: int
    #: The part of ``total_value`` on no shelf: what open production runs took
    #: off and have not put back. Zero unless the ledger prices the whole
    #: organization.
    work_in_progress_value: float = 0.0
    #: Records left out of the value because their product's cost history is in
    #: another currency than the organization's.
    excluded_currency_count: int = 0
    #: The currencies that history is in, named for the reader.
    excluded_currencies: list[str] = field(default_factory=list)
    #: True when the set leaves out items a vertical module owns, which the
    #: statistics tile counts; the footer names the difference.
    excludes_module_items: bool = False
    #: The stock counted in whole units (pieces, packs), which the weight and
    #: the volume leave out: (symbol, quantity) per unit, largest first.
    counted_units: list[dict[str, object]] = field(default_factory=list)
    #: True when the ledger holds open cost layers for products this list has
    #: no record of: the statistics tile counts them and this sum does not.
    excludes_unlisted_layers: bool = False


def get_items_aggregates(
    db: Session,
    *,
    user_storage_ids: list[UUID] | None = None,
    user_organization_id: UUID | None = None,
    location_usage: str | None = 'internal',
    include_empty: bool = False,
    storage_id: UUID | None = None,
    category_id: UUID | None = None,
    context_tag: str | None = None,
    claimed_tags: set[str] | None = None,
    search: str | None = None,
    expiring_days: int | None = None,
    only_expired: bool = False,
    only_low_stock: bool = False,
    needs_attention: bool = False,
    source_document_id: UUID | None = None,
    template_ids: list[UUID] | None = None,
    today: date | None = None,
    has_layers: bool = False,
    org_currency: str | None = None,
    work_in_progress_value: float = 0.0,
) -> ItemTotals:
    """Count, total weight and total value over the whole filtered set.

    The filter is ``_apply_item_filters``, so the totals describe the rows the
    list would show with the same filters and no pagination.
    ``user_organization_id`` must be given wherever the list gives it, or the
    footer counts rows the list leaves out.

    An organization that keeps a cost ledger (*has_layers*) is valued from its
    receipt layers, each record at its product's layer-average rate. The layers
    know products, not shelves, so the rates are organization-wide: under a
    filter that removes rows ``total_value`` is None and ``value_source`` says
    the slice has no ledger value. A value that only adds rows (every usage,
    the emptied records) keeps the figure.

    An organization without a ledger is valued from the price on each record,
    which can follow any filter. ``value_source`` says which source was used.

    ``unpriced_count`` is how many counted records have no cost history, or no
    price on the card, so the footer can say the sum leaves them out. A product
    priced only in another currency is in ``excluded_currency_count`` instead.

    Weight is the ADR-015 line weight, by the rule of
    ``app.services.items.weight``: a line in a continuous unit carries it in
    its quantity, a line in pieces takes the unit weight from its template.
    Kilograms go to ``total_weight`` and litres to ``total_volume``.
    """
    # Whether the request removes any row the default view holds, which
    # withholds the ledger figure. A new parameter goes here if it removes
    # rows, or under ``widening`` if it only adds them.
    narrowing = any(
        (
            storage_id is not None,
            category_id is not None,
            context_tag is not None,
            bool(search),
            expiring_days is not None,
            only_expired,
            only_low_stock,
            needs_attention,
            source_document_id is not None,
            bool(template_ids),
            # 'customer' or 'inventory' swaps the slice out, while '' (or None)
            # only drops the usage clause.
            bool(location_usage) and location_usage != 'internal',
        )
    )
    # Values that add rows without removing any: the ledger rates price
    # products, not views, so the figure stands.
    widening = any(
        (
            not location_usage,
            include_empty,
        )
    )
    filtered = narrowing

    if has_layers:
        source = VALUE_FROM_LAYERS
        unit_price = None
    else:
        source = VALUE_FROM_PURCHASE_PRICE
        # The statistics tile's own currency policy: a price counts when its
        # currency is the organization's or unstated.
        unit_price = case(
            (org_currency_filter(Item.currency, org_currency), Item.purchase_price)
        )

    # The records are added up once, per product and unit, and every sum below
    # is taken over those groups: joining products and units record by record
    # takes seconds at a hundred thousand products.
    group_columns: list[Any] = [
        Item.organization_id.label('organization_id'),
        Item.template_id.label('template_id'),
        Item.uom_id.label('uom_id'),
        func.count(Item.id).label('records'),
        # A record without a catalogue card is its own product, and a distinct
        # count does not count the NULL key.
        func.count(Item.id).filter(Item.template_id.is_(None)).label('cardless'),
        func.sum(Item.quantity).label('quantity'),
        # The part held as a fraction of a unit: the opened packages (see
        # ``_counted_units``).
        func.coalesce(
            func.sum(Item.quantity).filter(Item.quantity != func.trunc(Item.quantity)),
            0,
        ).label('fractional_quantity'),
    ]
    if unit_price is not None:
        group_columns += [
            func.sum(unit_price * Item.quantity).label('priced_value'),
            func.count(Item.id).filter(unit_price.is_(None)).label('unpriced'),
        ]
    grouped_records = _apply_item_filters(
        select(*group_columns)
        .select_from(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
        user_storage_ids=user_storage_ids,
        user_organization_id=user_organization_id,
        location_usage=location_usage,
        include_empty=include_empty,
        storage_id=storage_id,
        category_id=category_id,
        context_tag=context_tag,
        claimed_tags=claimed_tags,
        search=search,
        expiring_days=expiring_days,
        only_expired=only_expired,
        only_low_stock=only_low_stock,
        needs_attention=needs_attention,
        source_document_id=source_document_id,
        template_ids=template_ids,
        today=today,
    ).group_by(Item.organization_id, Item.template_id, Item.uom_id)
    groups = grouped_records.cte('record_groups')

    weight_kg, volume_l, measured = _weight_and_volume(groups)

    if unit_price is not None:
        value_columns = [
            func.coalesce(func.sum(groups.c.priced_value), 0.0).label('value'),
            func.coalesce(func.sum(groups.c.unpriced), 0).label('unpriced'),
            literal(0).label('excluded_currency_count'),
        ]
    else:
        value_columns = [
            literal(None).label('value'),
            literal(0).label('unpriced'),
            literal(0).label('excluded_currency_count'),
        ]
    query = select(
        func.coalesce(func.sum(groups.c.records), 0).label('records'),
        (
            func.count(distinct(groups.c.template_id))
            + func.coalesce(func.sum(groups.c.cardless), 0)
        ).label('products'),
        weight_kg.label('weight'),
        volume_l.label('volume'),
        *value_columns,
    ).select_from(measured)

    # The ledger prices what it holds, not what the cards claim: stock that
    # arrived without a priced receipt (a count overwrite, a hand-made record)
    # has no layer. Per template the valued quantity is therefore the smaller
    # of the cards in scope and the layers on hand.
    #
    # Under a filter the figure is withheld, and ``unpriced_count`` is zero
    # because there is no value to be left out of.
    if has_layers and not filtered:
        valued = _ledger_value(groups, org_currency, user_organization_id)
        # One statement, so the groups are added up once.
        sums = query.subquery()
        query = select(
            sums.c.records,
            sums.c.products,
            sums.c.weight,
            sums.c.volume,
            valued.c.value,
            valued.c.unpriced,
            valued.c.excluded_currency_count,
        ).select_from(sums.join(valued, true()))

    (
        count,
        product_count,
        total_weight,
        total_volume,
        total_value,
        unpriced,
        excluded_currency_count,
    ) = db.execute(query).one()
    in_production = 0.0
    if has_layers and filtered:
        source = VALUE_NOT_AVAILABLE_UNDER_FILTER
        unpriced = 0
        excluded_currency_count = 0
    elif has_layers and total_value is not None:
        # What a run under way took off the shelves has no record, so it is
        # added here, as the statistics tile and the stock-on-a-date total do.
        in_production = float(work_in_progress_value)
        total_value = float(total_value) + in_production

    excluded_currencies: list[str] = []
    if (
        excluded_currency_count
        and user_organization_id is not None
        and org_currency is not None
    ):
        currencies = db.scalars(
            select(StockValuationLayer.currency)
            .where(
                StockValuationLayer.organization_id == user_organization_id,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.remaining_qty > 0,
                StockValuationLayer.carries_a_cost,
                StockValuationLayer.currency.is_not(None),
                StockValuationLayer.currency != org_currency,
            )
            .distinct()
            .order_by(StockValuationLayer.currency)
        )
        excluded_currencies = [currency for currency in currencies if currency]

    # Set only when the scoping removed rows from this answer, and only on the
    # unfiltered view: under a filter the difference from the statistics tile
    # belongs to the filter.
    excludes_module_items = False
    if claimed_tags and not filtered and not widening and total_value is not None:
        from app.core.module_ownership import unclaimed_by_a_module

        rejected = _apply_item_filters(
            select(func.count(Item.id))
            .select_from(Item)
            .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
            user_storage_ids=user_storage_ids,
            user_organization_id=user_organization_id,
            location_usage=location_usage,
            storage_id=storage_id,
            category_id=category_id,
            context_tag=context_tag,
            claimed_tags=None,
            search=search,
            expiring_days=expiring_days,
            only_expired=only_expired,
            only_low_stock=only_low_stock,
            needs_attention=needs_attention,
            source_document_id=source_document_id,
            template_ids=template_ids,
            today=today,
        ).where(~unclaimed_by_a_module(claimed_tags))
        excludes_module_items = (db.execute(rejected).scalar() or 0) > 0

    # An open layer whose product has no record here is money the tile counts
    # and this sum cannot. Asked only on the unfiltered view, as above.
    excludes_unlisted_layers = False
    if not filtered and not widening and total_value is not None:
        # Asked without the module scoping: a product it hides is already
        # named by the module flag, and one amount must not get two
        # explanations.
        listed_templates = _apply_item_filters(
            select(Item.template_id)
            .select_from(Item)
            .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
            user_storage_ids=user_storage_ids,
            user_organization_id=user_organization_id,
            location_usage=location_usage,
            storage_id=storage_id,
            category_id=category_id,
            context_tag=context_tag,
            claimed_tags=None,
            search=search,
            expiring_days=expiring_days,
            only_expired=only_expired,
            only_low_stock=only_low_stock,
            needs_attention=needs_attention,
            source_document_id=source_document_id,
            template_ids=template_ids,
            today=today,
        ).where(Item.template_id.isnot(None))
        # The reader's organization: the one named, or the one their locations
        # belong to.
        reader_orgs: Any = None
        if user_organization_id is not None:
            reader_orgs = [user_organization_id]
        elif user_storage_ids:
            reader_orgs = (
                select(StorageLocation.organization_id)
                .where(in_ids(StorageLocation.id, user_storage_ids))
                .distinct()
            )
        # The layers the statistics tile sums (``analytics.stock_value_async``).
        # One the tile does not count either is no difference to explain.
        unlisted_layers = select(StockValuationLayer.product_template_id).where(
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.remaining_qty > 0,
            org_currency_filter(StockValuationLayer.currency, org_currency),
            StockValuationLayer.product_template_id.notin_(listed_templates),
        )
        if reader_orgs is not None:
            unlisted_layers = unlisted_layers.where(
                StockValuationLayer.organization_id.in_(reader_orgs)
            )
        unlisted = select(func.count()).select_from(unlisted_layers.limit(1).subquery())
        excludes_unlisted_layers = (db.execute(unlisted).scalar() or 0) > 0

    return ItemTotals(
        counted_units=_counted_units(db, groups),
        count=int(count),
        product_count=int(product_count),
        total_weight=float(total_weight),
        total_volume=float(total_volume),
        total_value=None if total_value is None else float(total_value),
        value_source=source,
        unpriced_count=int(unpriced),
        work_in_progress_value=in_production,
        excluded_currency_count=int(excluded_currency_count),
        excluded_currencies=excluded_currencies,
        excludes_module_items=excludes_module_items,
        excludes_unlisted_layers=excludes_unlisted_layers,
    )


def _counted_units(db: Session, groups: CTE) -> list[dict[str, object]]:
    """The stock counted in whole units, summed per unit, largest first.

    Continuous units (grams, litres) are already in the weight and the volume.
    So is a partly used package whose card says what a piece weighs or holds:
    its row reads in that measure ("170 g of 200 g"), and its fraction is not
    counted here.
    """
    template = aliased(ProductTemplate)
    quantity = func.sum(groups.c.quantity)
    # The rule ``partialPackage`` applies on the screen.
    has_measure = or_(
        and_(template.weight_value > 0, template.weight_uom_id.is_not(None)),
        and_(template.volume_value > 0, template.volume_uom_id.is_not(None)),
    )
    reads_as_measure = and_(UomCategory.name == PIECE_CATEGORY, has_measure)
    counted = quantity - func.coalesce(
        func.sum(groups.c.fractional_quantity).filter(reads_as_measure), 0
    )
    rows = db.execute(
        select(Uom.symbol, counted)
        .select_from(
            groups.join(Uom, groups.c.uom_id == Uom.id)
            .join(UomCategory, Uom.category_id == UomCategory.id)
            .outerjoin(template, groups.c.template_id == template.id)
        )
        .where(UomCategory.name.notin_(tuple(CONTINUOUS_UOM_CATEGORIES)))
        .group_by(Uom.symbol)
        .having(counted > 0)
        .order_by(counted.desc(), Uom.symbol)
    ).all()
    return [{'uom_symbol': symbol, 'quantity': total} for symbol, total in rows]


def _weight_and_volume(groups: Any) -> tuple[Any, Any, Any]:
    """The kilograms and the litres of the record groups, and what to join.

    Weight is the ADR-015 line weight (see ``get_items_aggregates``).
    """
    template = aliased(ProductTemplate)
    weight_uom = aliased(Uom)
    weight_uom_category = aliased(UomCategory)

    line_weight = case(
        (
            UomCategory.name.in_(tuple(CONTINUOUS_UOM_CATEGORIES)),
            groups.c.quantity * Uom.factor / REFERENCE_UNITS_PER_STORED_UNIT,
        ),
        else_=(
            groups.c.quantity
            * template.weight_value
            * func.coalesce(weight_uom.factor, 1)
            / REFERENCE_UNITS_PER_STORED_UNIT
        ),
    )
    # Which sum the line belongs to, as in ``Item.total_weight_unit``: a
    # continuous unit names its own category, a line in pieces takes the
    # template's weight unit, and a product with none counts as kilograms.
    line_is_volume = case(
        (UomCategory.name == VOLUME_UOM_CATEGORY, True),
        (UomCategory.name.in_(tuple(CONTINUOUS_UOM_CATEGORIES)), False),
        else_=func.coalesce(weight_uom_category.name == VOLUME_UOM_CATEGORY, False),
    )
    weight_kg = func.coalesce(
        func.sum(case((line_is_volume, None), else_=line_weight)), 0.0
    )
    volume_l = func.coalesce(func.sum(case((line_is_volume, line_weight))), 0.0)
    measured = (
        groups.outerjoin(Uom, groups.c.uom_id == Uom.id)
        .outerjoin(UomCategory, Uom.category_id == UomCategory.id)
        .outerjoin(template, groups.c.template_id == template.id)
        .outerjoin(weight_uom, template.weight_uom_id == weight_uom.id)
        .outerjoin(
            weight_uom_category, weight_uom.category_id == weight_uom_category.id
        )
    )
    return weight_kg, volume_l, measured


def _ledger_value(
    groups: Any, org_currency: str | None, organization_id: UUID | None
) -> Any:
    """The ledger's value of the record groups, and the records it cannot price.

    Per product, the smaller of the cards in scope and the layers on hand,
    at the layers' average rate (see ``get_items_aggregates``); a record
    whose product has no rate is counted as unpriced.
    """
    rates = _layer_average_rates(org_currency, organization_id)
    card = (
        select(
            groups.c.organization_id,
            groups.c.template_id,
            func.sum(groups.c.quantity).label('card_qty'),
            func.sum(groups.c.records).label('records'),
        )
        .group_by(groups.c.organization_id, groups.c.template_id)
        .subquery()
    )
    return (
        select(
            func.coalesce(
                func.sum(
                    func.least(
                        card.c.card_qty,
                        func.coalesce(rates.c.on_hand_qty, 0.0),
                    )
                    * func.coalesce(rates.c.rate, 0.0)
                ),
                0.0,
            ).label('value'),
            func.coalesce(
                func.sum(card.c.records).filter(
                    and_(rates.c.rate.is_(None), rates.c.excluded_currency.is_(None))
                ),
                0,
            ).label('unpriced'),
            func.coalesce(
                func.sum(card.c.records).filter(rates.c.excluded_currency.is_not(None)),
                0,
            ).label('excluded_currency_count'),
        )
        .select_from(card)
        .outerjoin(
            rates,
            and_(
                rates.c.organization_id == card.c.organization_id,
                rates.c.product_template_id == card.c.template_id,
            ),
        )
        .subquery()
    )


def _layer_average_rates(
    org_currency: str | None, organization_id: UUID | None = None
) -> Subquery:
    """Per (organization, product): the average cost of the layers on hand.

    The figure ``core_api.valuation.get_rates_batch_async`` returns, as a
    subquery the footer can join. As there, a product whose open layers
    disagree on a currency, or agree on one that is not the organization's, has
    no rate. NULL on a layer means the organization's currency.

    *organization_id* limits the layers read to that organization's.
    """
    currency = func.coalesce(StockValuationLayer.currency, org_currency)
    layers = (
        select(
            StockValuationLayer.organization_id.label('organization_id'),
            StockValuationLayer.product_template_id.label('product_template_id'),
            func.sum(StockValuationLayer.remaining_qty).label('on_hand_qty'),
            (
                func.sum(
                    StockValuationLayer.remaining_qty * StockValuationLayer.unit_cost
                )
                / func.sum(StockValuationLayer.remaining_qty)
            ).label('rate'),
            func.count(distinct(currency)).label('currencies'),
            func.min(currency).label('currency'),
        )
        .where(
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.remaining_qty > 0,
            # Stock that arrived with no price and no rate to borrow is on the
            # books at 0.00 marked unknown. It is not a cost, so it is not
            # averaged in, and a product with nothing else gets no rate.
            StockValuationLayer.carries_a_cost,
        )
        .group_by(
            StockValuationLayer.organization_id,
            StockValuationLayer.product_template_id,
        )
    )
    if organization_id is not None:
        layers = layers.where(StockValuationLayer.organization_id == organization_id)
    on_hand = layers.subquery()
    in_house_money = and_(
        on_hand.c.currencies == 1,
        or_(on_hand.c.currency.is_(None), on_hand.c.currency == org_currency),
    )
    # The open layers agree on one currency and it is not the organization's:
    # the rate is withheld, and the footer names the currency.
    excluded_currency = case(
        (
            and_(
                on_hand.c.currencies == 1,
                on_hand.c.currency.is_not(None),
                on_hand.c.currency != org_currency,
            ),
            on_hand.c.currency,
        ),
        else_=None,
    )
    return select(
        on_hand.c.organization_id,
        on_hand.c.product_template_id,
        on_hand.c.on_hand_qty,
        case((in_house_money, on_hand.c.rate), else_=None).label('rate'),
        excluded_currency.label('excluded_currency'),
    ).subquery()


def _item_active_query(organization_id: UUID, item_id: UUID) -> Select[Any]:
    return select(Item).where(
        Item.id == item_id,
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
    )


def _item_any_query(organization_id: UUID, item_id: UUID) -> Select[Any]:
    return select(Item).where(
        Item.id == item_id,
        Item.organization_id == organization_id,
    )


async def get_by_id_async(
    db: AsyncSession,
    organization_id: UUID,
    item_id: UUID,
) -> Item | None:
    """Return a single non-deleted item belonging to *organization_id*, or None."""
    result = await db.scalars(_item_active_query(organization_id, item_id))
    return result.first()


async def get_by_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    item_ids: Iterable[UUID],
) -> dict[UUID, Item]:
    """The batch twin of ``get_by_id_async``: id -> item, missing ids absent."""
    ids = list(item_ids)
    if not ids:
        return {}
    result = await db.scalars(
        select(Item).where(
            Item.id.in_(ids),
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
        )
    )
    return {item.id: item for item in result.all()}


async def existing_item_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    item_ids: set[UUID],
) -> set[UUID]:
    """The subset of *item_ids* that are live rows of *organization_id*."""
    if not item_ids:
        return set()
    rows = await db.scalars(
        select(Item.id).where(
            Item.id.in_(item_ids),
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
        )
    )
    return set(rows.all())


def _locked_loading() -> tuple[Any, ...]:
    """How a record read under its lock is loaded.

    The product and the category come from the session afterwards, where the
    card of a record being written already is. A function, because the options
    configure the mappers.
    """
    return (
        selectinload(Item.uom),
        selectinload(Item.storage_location),
        lazyload(Item.template),
        lazyload(Item.category),
    )


async def lock_records_async(
    db: AsyncSession, organization_id: UUID, item_ids: Iterable[UUID]
) -> None:
    """Take the row locks of *item_ids* in one statement, in id order.

    For a document about to ask for each of its lines' records in turn with
    :func:`get_by_id_for_update_async`, which then needs no statement. Ids
    that name no record are left to that request to refuse. The id order makes
    two such documents meet their common records in the same order.
    """
    held = records_locked(db)
    wanted = sorted({i for i in item_ids if (organization_id, i) not in held})
    if not wanted:
        return
    records = (
        await db.scalars(
            select(Item)
            .where(
                Item.id.in_(wanted),
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
            )
            .order_by(Item.id)
            .options(*_locked_loading())
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
    ).all()
    for record in records:
        await give_the_card_and_category(db, record)
        held.add((organization_id, record.id))
    keep_loaded(db, records)


async def get_by_id_for_update_async(
    db: AsyncSession,
    organization_id: UUID,
    item_id: UUID,
) -> Item | None:
    """Return a single item with row-level lock (SELECT ... FOR NO KEY UPDATE).

    For concurrent workflows (picking scan, stock adjustment) in which two
    callers must not change the same item at once. The lock is released when
    the surrounding transaction ends.

    ``FOR UPDATE`` would also block the ``FOR KEY SHARE`` an insert referring
    to the record takes for its foreign key, and two documents could deadlock
    over a line nobody was changing.

    The row is read again into the object (``populate_existing``), or an item
    this session had already loaded would keep the quantity it held before the
    lock was granted.
    """
    from sqlalchemy import inspect
    from sqlalchemy.orm.util import identity_key

    # Nobody else can change a row this transaction holds the lock of, so a
    # record in hand is still what the database says.
    held = records_locked(db)
    if (organization_id, item_id) in held:
        record = db.sync_session.identity_map.get(identity_key(Item, item_id))
        if (
            record is not None
            and record.organization_id == organization_id
            and not record.is_deleted
            and not inspect(record).expired_attributes
        ):
            return record

    result = await db.scalars(
        _item_active_query(organization_id, item_id)
        .options(*_locked_loading())
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    record = result.first()
    if record is not None:
        await give_the_card_and_category(db, record)
        held.add((organization_id, item_id))
        # The session forgets a record nobody holds, and the next layer of a
        # posting asks for this one again.
        keep_loaded(db, [record])
    return record


async def get_any_by_id_async(
    db: AsyncSession,
    organization_id: UUID,
    item_id: UUID,
) -> Item | None:
    """Return a single item (including soft-deleted) belonging to *organization_id*, or None."""
    result = await db.scalars(_item_any_query(organization_id, item_id))
    return result.first()


async def get_any_item_in_locations_async(
    db: AsyncSession,
    item_id: UUID,
    user_storage_ids: list[UUID],
) -> Item | None:
    """Return an item by id scoped to a set of storage locations, or None."""
    result = await db.scalars(
        select(Item).where(
            Item.id == item_id,
            in_ids(Item.storage_location_id, user_storage_ids),
        )
    )
    return result.first()


async def get_any_item_in_locations_or_404_async(
    db: AsyncSession,
    item_id: UUID,
    user_storage_ids: list[UUID],
) -> Item:
    """Return an item scoped to storage locations, or raise 404."""
    item = await get_any_item_in_locations_async(db, item_id, user_storage_ids)
    if not item:
        raise EntityNotFoundError('item')
    return item
