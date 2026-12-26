"""What the warehouse held on a given day, and what it was worth.

The count runs backwards from today's records (as ``stock_quants_from_records``
sums them) minus every movement after the date. Counting forward from zero would
miss opening stock typed into records with no document.

The value replays the live FIFO draw over the layers. "Inflows minus outflows"
would disagree with the dashboard, as outflow layers are priced at the day's
average and the receipts they drain are not.

The page and the whole report's figures come from one statement: at 100 000
products, reading the rows into Python would take most of the wait.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Numeric,
    and_,
    case,
    cast,
    func,
    literal,
    literal_column,
    not_,
    null,
    or_,
    select,
    text,
    true,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import ColumnElement, Select

from app.core.contracts import StockAsOfRowDTO
from app.core.db_utils import escape_ilike, in_ids
from app.core.module_ownership import (
    hidden_module_tags_async,
    outside_module_products,
)
from app.core.money import quantise
from app.models.item import Item
from app.models.item_history import (
    CONSUMPTION_ACTIONS,
    DISPOSAL_ACTIONS,
    ItemAction,
)
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove, StockMoveState
from app.models.stock_valuation_layer import (
    CostBasis,
    StockValuationLayer,
    layer_dated_at,
)
from app.models.uom import Uom
from app.services.analytics.outflows import layer_left_as
from app.services.stock_quants_service import searched_products
from app.services.storage._queries import descendant_ids_async
from app.services.storage._relocation import parents_as_of_async, subtree_of


def _moved_at() -> ColumnElement[datetime]:
    """The date a movement is about, not the date its row was written."""
    return func.coalesce(StockMove.completed_at, StockMove.created_at)


def _layer_dated_at() -> ColumnElement[datetime]:
    """The date a cost layer is about: its document's, else its UTC write date.

    Live FIFO casts the timestamp in the session's time zone instead, so the two
    can order undated layers differently near midnight where that zone is not
    UTC. UTC here because an index key cannot depend on the session's
    ``TimeZone``; that index lets the read stop at the date asked about.
    """
    return layer_dated_at()


def _layers_on_or_before(as_of: datetime, zone: tzinfo) -> ColumnElement[bool]:
    """Layers about a moment up to *as_of*, on the organization's calendar.

    A document's date counts when on or before *as_of*'s day in *zone*; a layer
    with no document counts when written not after *as_of* (as a UTC date, a
    receipt booked 00:30 local would fall on the evening before).
    """
    layer = StockValuationLayer
    day = as_of.astimezone(zone).date()
    return or_(
        and_(layer.document_date.is_not(None), layer.document_date <= day),
        and_(layer.document_date.is_(None), layer.created_at <= as_of),
    )


def _layers_dated_by(as_of: datetime, zone: tzinfo) -> ColumnElement[bool]:
    """The layers up to *as_of*, with the bound the index can serve.

    The indexed expression is bounded by the later of *as_of*'s day in *zone*
    and in UTC, so the read stops at the date asked about.
    """
    latest = max(as_of.astimezone(zone).date(), as_of.astimezone(UTC).date())
    return and_(
        _layer_dated_at() <= latest,
        _layers_on_or_before(as_of, zone),
    )


def _layers_after(as_of: datetime, zone: tzinfo) -> ColumnElement[bool]:
    """The layers past *as_of*, with the bound the index can serve."""
    earliest = min(
        as_of.astimezone(zone).date(),
        as_of.astimezone(UTC).date() - timedelta(days=1),
    )
    return and_(
        _layer_dated_at() > earliest,
        not_(_layers_on_or_before(as_of, zone)),
    )


def _settled() -> ColumnElement[bool]:
    """Only movements that actually happened.

    The shelves were only touched by settled movements, so undoing a draft or
    cancelled row would subtract what nobody added. Every row is ``done`` today;
    without the filter the first other state would silently rewrite past reports.
    """
    return StockMove.state == StockMoveState.DONE


#: The report reads a large share of the ledger, and left alone the planner walks
#: it through plain index scans, visiting a page once per row; bitmap scans took
#: the statement from 1.9 s to 1.4 s at 100 000 products. Plain index scans are
#: off for that one statement only (local to the transaction, so a failure drops
#: the setting too).
#:
#: At that size the default 16 MB spills every per-product sum to disk. The 64 MB is a
#: ceiling for the transaction, not a reservation, and is left in place.
_READ_BY_BITMAP = (
    "SELECT set_config('enable_indexscan', 'off', true),"
    " set_config('work_mem', '64MB', true)"
)
_READ_IN_INDEX_ORDER_AGAIN = 'SET LOCAL enable_indexscan TO DEFAULT'


async def ledger_starts_at_async(
    db: AsyncSession, organization_id: UUID
) -> datetime | None:
    """The oldest settled movement of the organization, or None.

    Everything before it is unknown, not zero.
    """
    oldest: datetime | None = await db.scalar(
        select(func.min(_moved_at())).where(
            StockMove.organization_id == organization_id,
            _settled(),
        )
    )
    return oldest


def _quantities_as_of(
    organization_id: UUID,
    as_of: datetime,
    location_ids: list[UUID] | None,
    hidden_tags: set[str] | None = None,
    product_pattern: str | None = None,
) -> Select[Any]:
    """Quantity per product on the date, summed over the places asked about.

    Today's side sums live records as ``stock_quants_from_records`` does (NaN set
    aside), read directly because the view also builds ids and reservations,
    which cost 0.75 s at 300 000 records. A record with no shelf is left out,
    as the ledger could not undo it.

    Every movement after the date is undone, both sides in one pass; a transfer
    moves the places and leaves the total.
    """
    # A vertical module's product stays off unless the organization shows module
    # data, movements included, or the movements alone would put it back.
    held = select(
        Item.template_id.label('product_template_id'),
        func.sum(func.nullif(Item.quantity, literal_column("'NaN'::numeric"))).label(
            'quantity'
        ),
    ).where(
        Item.organization_id == organization_id,
        Item.is_deleted.is_(False),
        Item.template_id.is_not(None),
        Item.storage_location_id.is_not(None),
    )
    arrived: ColumnElement[bool] = StockMove.to_location_id.is_not(None)
    left: ColumnElement[bool] = StockMove.from_location_id.is_not(None)
    if location_ids is not None:
        held = held.where(in_ids(Item.storage_location_id, location_ids))
        arrived = in_ids(StockMove.to_location_id, location_ids)
        left = in_ids(StockMove.from_location_id, location_ids)
    held = held.group_by(Item.template_id)

    undone = (
        select(
            StockMove.product_template_id,
            (
                func.sum(case((left, StockMove.quantity), else_=0))
                - func.sum(case((arrived, StockMove.quantity), else_=0))
            ).label('quantity'),
        )
        .where(
            StockMove.organization_id == organization_id,
            _settled(),
            _moved_at() > as_of,
            arrived | left,
        )
        .group_by(StockMove.product_template_id)
    )

    sides = union_all(held, undone).subquery('sides')
    quantities = (
        select(
            sides.c.product_template_id,
            func.sum(sides.c.quantity).label('quantity'),
        )
        .group_by(sides.c.product_template_id)
        .having(func.sum(sides.c.quantity) != 0)
    )
    quantities = quantities.where(
        outside_module_products(
            sides.c.product_template_id, organization_id, hidden_tags
        )
    )
    if product_pattern is not None:
        # Search reads products as the stock list does, and narrows the figures
        # beside the rows along with the rows.
        quantities = quantities.where(
            sides.c.product_template_id.in_(
                searched_products(organization_id, product_pattern)
            )
        )
    return quantities


def _values_as_of(
    organization_id: UUID,
    as_of: datetime,
    org_currency: str,
    zone: tzinfo = UTC,
) -> Select[Any]:
    """Value per product on the date, replaying the FIFO draw of the layers.

    One row per product with a receipt up to the date: ``value``, what its
    priced receipts still hold, and ``priced``, whether any receipt carries a
    cost. ``value`` is NULL where nothing of known cost is held, as 0.00 would
    be a valuation nobody performed.

    A receipt still holds what its running total exceeds what left, up to its
    own quantity. An unpriced receipt (``unknown``,
    :attr:`StockValuationLayer.carries_a_cost`) takes its turn in the draw, as
    in the live drain, but adds no value. A layer revalued later
    (``revalued_at``) reads its earlier value for an instant before that.

    Layers are cut on their document's date, else their write date, and ordered
    as live FIFO down to the tiebreakers, so both reach one answer. Receipts and
    issues in another currency are left out of the draw.
    """
    layer = StockValuationLayer
    delivered = (
        select(
            layer.product_template_id,
            func.sum(layer.quantity).label('delivered'),
        )
        .where(
            layer.organization_id == organization_id,
            layer.direction == 'OUT',
            _layers_dated_by(as_of, zone),
            # An issue in another currency drained receipts in that currency;
            # subtracting it would take goods off a shelf it never touched.
            (layer.currency.is_(None)) | (layer.currency == org_currency),
        )
        .group_by(layer.product_template_id)
        .subquery('delivered')
    )
    # A cost added after posting is not in the past (``revalued_at``).
    not_yet_revalued = layer.revalued_at > as_of
    receipts = (
        select(
            layer.product_template_id,
            layer.quantity,
            case(
                (not_yet_revalued, layer.unit_cost_before), else_=layer.unit_cost
            ).label('unit_cost'),
            case(
                (not_yet_revalued, layer.cost_basis_before != CostBasis.UNKNOWN),
                else_=layer.carries_a_cost,
            ).label('priced'),
            func.sum(layer.quantity)
            .over(
                partition_by=layer.product_template_id,
                order_by=(
                    _layer_dated_at().asc(),
                    layer.created_at.asc(),
                    layer.id.asc(),
                ),
            )
            .label('received'),
        )
        .where(
            layer.organization_id == organization_id,
            layer.direction == 'IN',
            _layers_dated_by(as_of, zone),
            (layer.currency.is_(None)) | (layer.currency == org_currency),
        )
        .subquery('receipts')
    )
    still_held = func.least(
        receipts.c.quantity,
        receipts.c.received - func.coalesce(delivered.c.delivered, 0),
    )
    return (
        select(
            receipts.c.product_template_id,
            func.sum(still_held * receipts.c.unit_cost)
            .filter(receipts.c.priced & (still_held > 0))
            .label('value'),
            func.bool_or(receipts.c.priced).label('priced'),
        )
        .select_from(
            receipts.outerjoin(
                delivered,
                delivered.c.product_template_id == receipts.c.product_template_id,
            )
        )
        .group_by(receipts.c.product_template_id)
    )


async def _foreign_receipts_async(
    db: AsyncSession,
    organization_id: UUID,
    as_of: datetime,
    org_currency: str,
    zone: tzinfo = UTC,
) -> int:
    """Receipts up to the date priced in another currency, left out of the draw."""
    return int(
        await db.scalar(
            select(func.count()).where(
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.direction == 'IN',
                _layers_dated_by(as_of, zone),
                StockValuationLayer.carries_a_cost,
                StockValuationLayer.currency.is_not(None),
                StockValuationLayer.currency != org_currency,
            )
        )
        or 0
    )


async def _foreign_currencies_async(
    db: AsyncSession,
    organization_id: UUID,
    as_of: datetime,
    org_currency: str,
    zone: tzinfo = UTC,
) -> list[str]:
    """The currencies those receipts are priced in, for the screen to name.

    A list: besides a past organization currency, an imported receipt may carry
    a supplier's.
    """
    currencies = await db.scalars(
        select(StockValuationLayer.currency)
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.direction == 'IN',
            _layers_dated_by(as_of, zone),
            StockValuationLayer.carries_a_cost,
            StockValuationLayer.currency.is_not(None),
            StockValuationLayer.currency != org_currency,
        )
        .distinct()
        .order_by(StockValuationLayer.currency)
    )
    return [currency for currency in currencies if currency]


@dataclass(frozen=True)
class StockAsOfPage:
    """One page of the report, and the figures of the whole of it.

    ``total``, ``unpriced`` (rows whose value nobody can state) and
    ``total_value`` cover every row, not just ``rows``.

    ``excluded`` counts the receipts left out as priced in another currency,
    ``excluded_products`` the products with no value for that reason alone, and
    ``excluded_currencies`` names those currencies.
    """

    rows: list[StockAsOfRowDTO]
    total: int
    unpriced: int
    total_value: Decimal | None
    excluded: int
    excluded_products: int
    excluded_currencies: list[str]


async def report_async(
    db: AsyncSession,
    organization_id: UUID,
    as_of: datetime,
    *,
    location_id: UUID | None = None,
    org_currency: str,
    has_layers: bool,
    limit: int | None = None,
    offset: int = 0,
    search: str | None = None,
    zone: tzinfo = UTC,
) -> StockAsOfPage:
    """The rows of one organization on one date, in name order.

    ``limit`` of them from ``offset``; all when ``limit`` is None, as the files
    want. One statement answers the page and the whole report's figures.
    """
    location_ids: list[UUID] | None = None
    if location_id is not None:
        # The place as it stood on the date: a location moved since counts where
        # it was then.
        parents_then = await parents_as_of_async(db, organization_id, as_of)
        location_ids = (
            subtree_of(parents_then, location_id)
            if parents_then is not None
            else [
                location_id,
                *await descendant_ids_async(db, organization_id, location_id),
            ]
        )

    # Layers are per product, not per shelf, so under a location filter a value
    # could only be an apportionment; none is stated.
    priced = has_layers and location_id is None

    hidden_tags = await hidden_module_tags_async(db, organization_id)
    quantities = _quantities_as_of(
        organization_id,
        as_of,
        location_ids,
        hidden_tags,
        f'%{escape_ilike(search)}%' if search else None,
    ).cte('quantities')
    if priced:
        values = _values_as_of(organization_id, as_of, org_currency, zone).cte(
            'stock_values'
        )
        # Priced receipts only in another currency is a cost history that cannot
        # be added, not "no cost history".
        layer = StockValuationLayer
        foreign_receipts = (
            select(layer.product_template_id)
            .where(
                layer.organization_id == organization_id,
                layer.direction == 'IN',
                _layers_dated_by(as_of, zone),
                layer.carries_a_cost,
                layer.currency.is_not(None),
                layer.currency != org_currency,
            )
            .distinct()
            .cte('foreign_receipt_products')
        )
        rows = (
            select(
                quantities.c.product_template_id,
                quantities.c.quantity,
                # Quantity has three decimals and unit cost four; the total adds
                # the rounded figures the rows print, half away from zero.
                func.round(values.c.value, 2).label('value'),
                foreign_receipts.c.product_template_id.is_not(None).label(
                    'foreign_history'
                ),
            )
            .select_from(
                quantities.outerjoin(
                    values,
                    values.c.product_template_id == quantities.c.product_template_id,
                ).outerjoin(
                    foreign_receipts,
                    foreign_receipts.c.product_template_id
                    == quantities.c.product_template_id,
                )
            )
            .cte('report_rows')
        )
        foreign_products_count: ColumnElement[Any] = func.count(
            rows.c.product_template_id
        ).filter(and_(rows.c.value.is_(None), rows.c.foreign_history))
    else:
        rows = select(
            quantities.c.product_template_id,
            quantities.c.quantity,
            cast(null(), Numeric).label('value'),
            literal(False).label('foreign_history'),
        ).cte('report_rows')
        foreign_products_count = literal(0)

    figures = select(
        func.count().label('total'),
        func.count(rows.c.value).label('stated'),
        func.sum(rows.c.value).label('total_value'),
        foreign_products_count.label('foreign_products'),
    ).subquery('figures')
    ordered = (
        select(
            rows.c.product_template_id,
            rows.c.quantity,
            rows.c.value,
            ProductTemplate.name,
            Uom.symbol,
        )
        .select_from(
            rows.outerjoin(
                ProductTemplate, ProductTemplate.id == rows.c.product_template_id
            ).outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
        )
        # Name order as Python's ``str.lower``: by code point, whatever the
        # database's collation.
        .order_by(
            func.lower(func.coalesce(ProductTemplate.name, '')).collate('C'),
            rows.c.product_template_id,
        )
        # Rendered, not bound: a bound LIMIT lets a generic plan guess the page
        # size (see ``stock_quants_service``).
        .offset(literal(int(offset), literal_execute=True))
    )
    if limit is not None:
        ordered = ordered.limit(literal(int(limit), literal_execute=True))
    page = ordered.lateral('page')

    await db.execute(text(_READ_BY_BITMAP))
    result = (
        await db.execute(
            select(*figures.c, *page.c).select_from(figures.outerjoin(page, true()))
        )
    ).all()
    await db.execute(text(_READ_IN_INDEX_ORDER_AGAIN))
    head = result[0]
    if not head.total:
        return StockAsOfPage(
            rows=[],
            total=0,
            unpriced=0,
            total_value=(quantise(Decimal('0')) if priced else None),
            excluded=0,
            excluded_products=0,
            excluded_currencies=[],
        )

    excluded = (
        await _foreign_receipts_async(db, organization_id, as_of, org_currency, zone)
        if priced
        else 0
    )
    excluded_currencies = (
        await _foreign_currencies_async(db, organization_id, as_of, org_currency, zone)
        if excluded
        else []
    )
    foreign_products = int(head.foreign_products or 0) if priced else 0
    # A product with nothing priced held has no statable value, not 0.00.
    page_rows = [
        StockAsOfRowDTO(
            product_template_id=row.product_template_id,
            product_name=row.name,
            uom_symbol=row.symbol,
            quantity=row.quantity,
            value=row.value,
        )
        for row in result
        if row.product_template_id is not None
    ]

    # The total adds what is known. There is none where no cost was ever named,
    # or where nothing held states a value in this currency but some products
    # have history in another: 0.00 would read as "worth nothing".
    total_value: Decimal | None = (
        quantise(head.total_value or Decimal('0'))
        if priced and (head.stated or not foreign_products)
        else None
    )
    return StockAsOfPage(
        rows=page_rows,
        total=head.total,
        unpriced=max(0, head.total - head.stated - foreign_products),
        total_value=total_value,
        excluded=excluded,
        excluded_products=foreign_products,
        excluded_currencies=excluded_currencies,
    )


@dataclass(frozen=True)
class LayerMovements:
    """What the cost layers say moved the stock's value inside a period.

    Signed as they change the value: receipts positive, issues negative.
    ``excluded_receipts`` and ``excluded_issues`` count movements left out as
    priced in another currency.
    """

    receipts: Decimal
    internal_receipts: Decimal
    used: Decimal
    disposed: Decimal
    dispatched: Decimal
    other_issues: Decimal
    excluded_receipts: int
    excluded_issues: int
    excluded_currencies: list[str]


async def layer_movements_async(
    db: AsyncSession,
    organization_id: UUID,
    after: datetime,
    until: datetime,
    *,
    org_currency: str,
    zone: tzinfo = UTC,
) -> LayerMovements:
    """The layers dated after *after* and up to *until*, told apart by kind.

    What came in (from outside or from the organization's own books) and what
    left, by reason.

    Cut as the stock-on-a-date report cuts (``> after`` and ``<= until`` on the
    layer's date), so movements and the two dates' values use one ruler.
    Module-owned products stay off as there, and an outflow is read at what it
    was posted at.
    """
    layer = StockValuationLayer
    hidden_tags = await hidden_module_tags_async(db, organization_id)
    on_document = layer.document_line_id.is_not(None)
    in_period = (
        layer.organization_id == organization_id,
        _layers_dated_by(until, zone),
        _layers_after(after, zone),
        outside_module_products(
            layer.product_template_id, organization_id, hidden_tags
        ),
    )
    # A deletion's layer has no reason; the record's history row says use or
    # disposal.
    reason = case(
        (layer_left_as(organization_id, CONSUMPTION_ACTIONS), ItemAction.USED.value),
        (layer_left_as(organization_id, DISPOSAL_ACTIONS), ItemAction.DISPOSED.value),
        else_=layer.reason,
    )
    lines = (
        select(
            layer.direction,
            layer.internal,
            reason.label('reason'),
            on_document.label('on_document'),
            layer.total_value,
        )
        .where(
            *in_period,
            # Other currencies are counted below and left out on both sides, or a
            # currency change would invent a loss and a balancing "other change".
            (layer.currency.is_(None)) | (layer.currency == org_currency),
        )
        .subquery()
    )
    kinds = (lines.c.direction, lines.c.internal, lines.c.reason, lines.c.on_document)
    rows = (
        await db.execute(select(*kinds, func.sum(lines.c.total_value)).group_by(*kinds))
    ).all()

    zero = Decimal('0')
    receipts = internal = used = disposed = dispatched = other = zero
    for direction, is_internal, reason, is_document, total in rows:
        total = total or zero
        if direction == 'IN':
            if is_internal:
                internal += total
            else:
                receipts += total
        elif reason == ItemAction.USED.value:
            used -= total
        elif reason == ItemAction.DISPOSED.value:
            disposed -= total
        elif is_document:
            dispatched -= total
        else:
            other -= total

    excluded_receipts, excluded_issues = (
        await db.execute(
            select(
                func.count().filter(layer.direction == 'IN').label('excluded_receipts'),
                func.count().filter(layer.direction == 'OUT').label('excluded_issues'),
            ).where(
                *in_period,
                layer.currency.is_not(None),
                layer.currency != org_currency,
            )
        )
    ).one()
    excluded_currencies = []
    if excluded_receipts or excluded_issues:
        currencies = await db.scalars(
            select(layer.currency)
            .where(
                *in_period,
                layer.currency.is_not(None),
                layer.currency != org_currency,
            )
            .distinct()
            .order_by(layer.currency)
        )
        excluded_currencies = [currency for currency in currencies if currency]
    return LayerMovements(
        receipts=quantise(receipts),
        internal_receipts=quantise(internal),
        used=quantise(used),
        disposed=quantise(disposed),
        dispatched=quantise(dispatched),
        other_issues=quantise(other),
        excluded_receipts=int(excluded_receipts or 0),
        excluded_issues=int(excluded_issues or 0),
        excluded_currencies=excluded_currencies,
    )
