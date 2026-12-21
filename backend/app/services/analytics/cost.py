"""Cost summary read-model.

Total spent, total wasted, waste percentage, per-category cost breakdown,
monthly trend, and savings opportunities. Domain-neutral: cost analysis
applies to any inventory vertical.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Date, and_, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    CategoryCostDTO,
    CostSummaryDTO,
    MonthlyTrendDTO,
    SavingsOpportunityDTO,
)
from app.core.db_utils import in_ids
from app.core.module_ownership import (
    general_rows,
    hidden_module_tags_async,
    outside_module_products,
)
from app.models import Category, Item, ItemHistory
from app.models.item_history import DISPOSAL_ACTIONS, ItemAction
from app.models.stock_valuation_layer import StockValuationLayer
from app.services.analytics._outflow_value import (
    outflow_value_by_item_async,
    wasted_value_by_item_async,
    window_is_valued_async,
)
from app.services.storage._queries import list_storage_ids_async

from ._common import (
    UNCATEGORIZED,
    born_as_a_purchase,
    bought_onto_standing_records,
    get_org_currency_async,
    off_hidden_places,
    org_today_async,
    org_window_start_async,
    quantity_born_with,
    rounded,
)
from .outflows import layer_left_as, left_as


def _empty_summary() -> CostSummaryDTO:
    """Return a zeroed-out summary for orgs with no storage locations."""
    return CostSummaryDTO(
        total_spent=0.0,
        total_wasted=0.0,
        waste_value_percentage=0.0,
        top_expensive_categories=[],
        monthly_trend=[],
        savings_opportunities=[],
    )


async def _resolve_period_window_async(
    db: AsyncSession, organization_id: UUID, period: str
) -> datetime:
    """When the window opens, as an instant in the organization's own day.

    A bare date compared against a timestamp column is read as midnight UTC,
    so "the last thirty days" began at a moment with nothing to do with the
    organization's morning.
    """
    period_map = {'day': 1, 'week': 7, 'year': 365}
    return await org_window_start_async(db, organization_id, period_map.get(period, 30))


async def _compute_total_spent_async(
    db: AsyncSession,
    organization_id: UUID,
    org_currency: str,
    date_from: datetime,
    hidden_tags: set[str] | None = None,
) -> Decimal:
    """What the period's receipts cost, read from the valuation ledger.

    Both figures read the same population: what arrived in the window, priced
    by the layers, in the organization's money. The denominator is not the
    purchase value of what the window's receipts had *left*: an item bought
    and then thrown away would leave the denominator while its disposal stayed
    in the numerator, and the percentage would cross 100.

    Goods the organization's own books posted to themselves -- a production
    run's product, ingredients put back -- are not receipts from outside and
    are left out: the money was spent when the ingredients were bought, and
    counting the product too counted it twice. A quantity raised by hand or by
    a count is a correction of the record rather than goods that arrived, so
    its receipt layer carries the same mark and stays out too.

    That last clause is a filter, not a figure of speech. The query is
    narrowed by the organization first, in the WHERE clause below: the ledger
    holds every tenant's layers, and that filter keeps them apart.

    *hidden_tags* leaves a vertical module's products out
    (:func:`hidden_module_tags_async`): a household's family laptop is not
    what its pantry cost.
    """
    arrived_from = date_from.date()
    total_spent_row = await db.scalar(
        select(func.coalesce(func.sum(StockValuationLayer.total_value), 0)).where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.internal.is_(False),
            outside_module_products(
                StockValuationLayer.product_template_id, organization_id, hidden_tags
            ),
            func.coalesce(
                StockValuationLayer.document_date,
                cast(StockValuationLayer.created_at, Date),
            )
            >= arrived_from,
            or_(
                StockValuationLayer.currency == org_currency,
                StockValuationLayer.currency.is_(None),
            ),
        )
    )
    return Decimal(str(total_spent_row or 0))


async def _count_other_currency_items_async(
    db: AsyncSession,
    organization_id: UUID,
    org_currency: str,
    date_from: datetime,
    hidden_tags: set[str] | None = None,
) -> int:
    """Receipts in the window whose currency is not the organization's.

    They are correctly left out of the sum — two currencies do not add — but
    leaving them out silently turned "we cannot add these up" into "0.00".
    """
    arrived_from = date_from.date()
    count = await db.scalar(
        select(func.count(StockValuationLayer.id)).where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.direction == 'IN',
            outside_module_products(
                StockValuationLayer.product_template_id, organization_id, hidden_tags
            ),
            func.coalesce(
                StockValuationLayer.document_date,
                cast(StockValuationLayer.created_at, Date),
            )
            >= arrived_from,
            StockValuationLayer.currency.isnot(None),
            StockValuationLayer.currency != org_currency,
        )
    )
    return int(count or 0)


async def _compute_wasted_by_product_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_ids: list[UUID],
    date_from: datetime,
    hidden_tags: set[str] | None = None,
) -> tuple[Decimal, dict[str, dict[str, Any]]]:
    """What was thrown away, per product, priced by the valuation ledger.

    The figure is read from the valuation ledger, not from
    ``ItemHistory.changes['wasted_cost']``: no code writes that key, so a
    figure read from it would be 0.00 whatever had gone in the bin.

    An outflow is priced once, when it happens, and the ledger keeps it. See
    ``_outflow_value`` for what that leaves unknowable: outflows from before
    the ledger's outgoing half existed, and records with no product template.

    Returns (total_wasted, wasted_by_product) where wasted_by_product maps
    product name → {name, category_id, category, category_code, wasted_amount,
    avoidable_amount}. The total includes accidental damage; the advice reads
    the avoidable part alone, which is what planning could change.
    """
    # Trusts the filter: a row here says only which records had a disposal,
    # and what each one is worth comes from the ledger's disposal layers — a
    # row of another kind could add a product name, never a value. One line
    # per record, not per event: nothing about the event itself is read.
    discarded_result = await db.execute(
        select(
            ItemHistory.item_id,
            Item.name,
            Item.category_id,
            Category.name.label('category_name'),
            Category.code.label('category_code'),
        )
        .distinct()
        .join(Item, ItemHistory.item_id == Item.id)
        .outerjoin(Category, Item.category_id == Category.id)
        .where(
            ItemHistory.organization_id == organization_id,
            left_as(DISPOSAL_ACTIONS),
            ItemHistory.created_at >= date_from,
            in_ids(Item.storage_location_id, storage_ids),
            general_rows(hidden_tags),
        )
    )
    discarded_history = discarded_result.all()
    wasted_value = await wasted_value_by_item_async(db, organization_id, date_from)
    avoidable_value = await outflow_value_by_item_async(
        db,
        organization_id,
        date_from,
        (ItemAction.DISPOSED.value,),
        hidden_tags,
    )

    total_wasted = Decimal('0')
    wasted_by_product: dict[str, dict[str, Any]] = {}
    counted: set[Any] = set()
    for record in discarded_history:
        name = record.name
        wasted_by_product.setdefault(
            name,
            {
                'name': name,
                'category_id': record.category_id,
                'category': record.category_name or UNCATEGORIZED,
                'category_code': record.category_code,
                'wasted_amount': Decimal('0'),
                'avoidable_amount': Decimal('0'),
            },
        )
        # Once per record: the ledger already summed that record's outflows
        # over the window, so adding it per history row would multiply it by
        # the number of times the shelf was visited.
        if record.item_id is not None and record.item_id not in counted:
            counted.add(record.item_id)
            value = wasted_value.get(record.item_id, Decimal('0'))
            wasted_by_product[name]['wasted_amount'] += value
            wasted_by_product[name]['avoidable_amount'] += avoidable_value.get(
                record.item_id, Decimal('0')
            )
            total_wasted += value
    return total_wasted, wasted_by_product


async def _compute_category_costs_async(
    db: AsyncSession,
    organization_id: UUID,
    org_currency: str,
    date_from: datetime,
    wasted_by_product: dict[str, dict[str, Any]],
    hidden_tags: set[str] | None = None,
) -> dict[UUID | None, dict[str, Any]]:
    """Per-category spent + items_count, merged with wasted amounts.

    The top-5 by total_spent is applied by the caller.

    Spent is read off the records: a category is a property of the record, and
    the cost ledger knows only the product template, so there is no ledger
    figure per category to read. What counts is what was bought, not what a
    record holds now or where it stands: the quantity a record bought in the
    window was born with, at the record's purchase price, plus what the
    window's purchases added to records
    (:func:`bought_onto_standing_records`) at what each delivery cost. A
    delivery a document posted is worth its receipt layer; a raise with no
    document line behind it is worth the record's price. Opening a unit,
    using part of it, moving it to another shelf or using it up leaves that
    quantity alone; a split transfer's remainder is a record of its own and
    not a second purchase. A module's own inflow counts when its history says
    ``purchase: true``, and the goods it moved or made stay out. It is an
    estimate, and need not add up to the ledger's total where a receipt's
    freight or a birth's stated price is not on the record. Each record is
    rounded to the grosz before the category's sum, the way the ledger rounds
    a receipt's layer; a raw sum rounded once would state a grosz less than
    the total and the trend beside it. A quantity raised by hand is a
    correction of the record, not goods bought, and its receipt layer is
    internal, so neither this figure nor the total counts it.

    The rows say so (``value_source``) and count the records that carried no
    price, which are counted as well as summed — a category of ten unpriced
    records reports ten records, not none.

    Keyed by the category's id, not its name: two categories may share a
    name, and the code that names a seeded category in the reader's
    language belongs to one of them, not to the spelling.

    A deleted record keeps its spend: deleting it archives the row and posts
    the movement that empties it, but the money was still spent, and the
    receipt layer it left in the ledger is what the total and the monthly
    trend beside this breakdown count. Leaving deleted rows out here would
    make the categories add up to less than the total on the same screen.
    """
    bought_in_window = and_(
        Item.created_at >= date_from, born_as_a_purchase(organization_id)
    )
    added = bought_onto_standing_records(organization_id, date_from, org_currency)
    # A birth is worth the record's price; a delivery added onto it is worth
    # what that delivery cost, which the receipt layer holds — see
    # ``purchases_onto_standing_records``.
    bought_value = case(
        (
            bought_in_window,
            quantity_born_with(organization_id) * func.coalesce(Item.purchase_price, 0),
        ),
        else_=0,
    ) + func.coalesce(added.c.value, 0)
    # Each record to the grosz, then the category's sum. The total and the
    # trend add the ledger's layers, each rounded when it is written; a
    # category summed raw and rounded once states a grosz less (40.79 beside
    # a total of 40.80 for three goods at 13.598 each).
    rounded_per_record = func.round(bought_value, 2)
    category_costs_result = await db.execute(
        select(
            Category.id.label('category_id'),
            func.coalesce(Category.name, UNCATEGORIZED).label('category_name'),
            Category.code.label('category_code'),
            func.coalesce(func.sum(rounded_per_record), 0).label('total_spent'),
            func.count(Item.id).label('items_count'),
            func.count(Item.id)
            .filter(Item.purchase_price.is_(None))
            .label('unpriced_count'),
        )
        .select_from(Item)
        .outerjoin(added, added.c.item_id == Item.id)
        .outerjoin(Category, Item.category_id == Category.id)
        .where(
            Item.organization_id == organization_id,
            off_hidden_places(organization_id, hidden_tags),
            or_(
                Item.currency == org_currency,
                Item.currency.is_(None),
            ),
            or_(bought_in_window, added.c.item_id.isnot(None)),
            general_rows(hidden_tags),
        )
        .group_by(Category.id, Category.name, Category.code)
    )
    category_costs: dict[UUID | None, dict[str, Any]] = {}
    for row in category_costs_result.all():
        category_costs[row.category_id] = {
            'category_name': row.category_name,
            'category_code': row.category_code,
            'total_spent': Decimal(str(row.total_spent or 0)),
            'total_wasted': Decimal('0'),
            'items_count': row.items_count,
            'unpriced_count': int(row.unpriced_count or 0),
        }

    for product_data in wasted_by_product.values():
        category_id = product_data['category_id']
        if category_id in category_costs:
            category_costs[category_id]['total_wasted'] += product_data['wasted_amount']
    return category_costs


def _build_savings_opportunities(
    wasted_by_product: dict[str, dict[str, Any]],
) -> list[SavingsOpportunityDTO]:
    """Top-5 products with avoidable waste, each paired with a planning suggestion.

    Accidental damage is a loss in the waste total, but it is not something
    smaller packs or better planning could prevent; only the rest earns a tip.
    """

    def avoidable(data: dict[str, Any]) -> Decimal:
        value = data.get('avoidable_amount', data['wasted_amount'])
        return value if isinstance(value, Decimal) else Decimal(str(value))

    return [
        SavingsOpportunityDTO(
            product_name=name,
            category_name=data['category'],
            category_code=data['category_code'],
            wasted_amount=rounded(avoidable(data)),
            suggestion=f'Consider smaller packaging or better shopping planning for {name}',
        )
        for name, data in sorted(
            wasted_by_product.items(),
            key=lambda x: (-avoidable(x[1]), x[0].casefold(), x[0]),
        )[:5]
        if avoidable(data) > 0
    ]


async def _compute_monthly_trend_async(
    db: AsyncSession,
    organization_id: UUID,
    org_currency: str,
    date_from: datetime,
    today: date,
    hidden_tags: set[str] | None = None,
) -> list[MonthlyTrendDTO]:
    """Last 6 months spent + wasted, aligned to month-start buckets.

    Both figures come from the cost ledger, on the business date of the
    layer, not from the records' typed-in dates. A receipt is an IN layer
    worth what it cost, a disposal is an OUT layer with the reason on it, and
    the ledger prices both once, when they happen.
    """
    business_date = func.coalesce(
        StockValuationLayer.document_date,
        cast(StockValuationLayer.created_at, Date),
    )
    month_label = func.to_char(func.date_trunc('month', business_date), 'YYYY-MM')
    in_window = (
        StockValuationLayer.organization_id == organization_id,
        outside_module_products(
            StockValuationLayer.product_template_id, organization_id, hidden_tags
        ),
        business_date >= date_from.date(),
        or_(
            StockValuationLayer.currency == org_currency,
            StockValuationLayer.currency.is_(None),
        ),
    )

    monthly_spent_result = await db.execute(
        select(
            month_label.label('month'),
            func.coalesce(func.sum(StockValuationLayer.total_value), 0).label('spent'),
        )
        .where(
            *in_window,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.internal.is_(False),
        )
        .group_by(month_label)
    )
    monthly_spent_map = {
        row.month: Decimal(str(row.spent or 0)) for row in monthly_spent_result.all()
    }

    monthly_wasted_result = await db.execute(
        select(
            month_label.label('month'),
            func.coalesce(func.sum(StockValuationLayer.total_value), 0).label('wasted'),
        )
        .where(
            *in_window,
            StockValuationLayer.direction == 'OUT',
            layer_left_as(organization_id, DISPOSAL_ACTIONS),
        )
        .group_by(month_label)
    )
    monthly_wasted_map: dict[str, Decimal] = {
        row.month: Decimal(str(row.wasted or 0)) for row in monthly_wasted_result.all()
    }

    # Step back whole calendar months: a 30-day chunk drifts across short
    # months — from March 1, "30 days ago" lands on January 30, so February
    # never appears and January is labelled twice.
    month_labels: list[str] = []
    year, month = today.year, today.month
    for _ in range(6):
        month_labels.append(f'{year:04d}-{month:02d}')
        month -= 1
        if month == 0:
            month, year = 12, year - 1

    monthly_trend = [
        MonthlyTrendDTO(
            month=month_name,
            spent=rounded(monthly_spent_map.get(month_name, 0)),
            wasted=rounded(monthly_wasted_map.get(month_name, 0)),
        )
        for month_name in reversed(month_labels)
    ]
    return monthly_trend


async def get_cost_summary_async(
    db: AsyncSession, organization_id: UUID, period: str = 'month'
) -> CostSummaryDTO:
    """Cost analysis for the given period window.

    A vertical module's records and products stay out unless the organization
    shows module data, as they stay out of the products list and the overview
    beside this report — the family laptop topped a household's "most
    expensive categories".
    """
    storage_ids = await list_storage_ids_async(db, organization_id)
    if not storage_ids:
        return _empty_summary()
    hidden = await hidden_module_tags_async(db, organization_id)

    today = await org_today_async(db, organization_id)
    date_from = await _resolve_period_window_async(db, organization_id, period)
    org_currency = await get_org_currency_async(db, organization_id)

    total_spent = await _compute_total_spent_async(
        db, organization_id, org_currency, date_from, hidden
    )

    total_wasted, wasted_by_product = await _compute_wasted_by_product_async(
        db, organization_id, storage_ids, date_from, hidden
    )
    # See ``CostSummaryDTO.total_wasted``: an unpriced window is unknown,
    # and a percentage of an unknown is unknown too.
    valued = await window_is_valued_async(db, organization_id, date_from)
    waste_value_percentage = (
        (total_wasted / total_spent * 100) if total_spent > 0 else Decimal('0')
    )

    category_costs = await _compute_category_costs_async(
        db, organization_id, org_currency, date_from, wasted_by_product, hidden
    )
    top_expensive_categories = [
        CategoryCostDTO(
            **{
                **data,
                'total_spent': rounded(data['total_spent']),
                'total_wasted': rounded(data['total_wasted']),
            }
        )
        for data in sorted(
            category_costs.values(),
            key=lambda x: (
                -x['total_spent'],
                x['category_name'].casefold(),
                x['category_name'],
            ),
        )[:5]
    ]

    savings_opportunities = _build_savings_opportunities(wasted_by_product)

    monthly_trend = await _compute_monthly_trend_async(
        db, organization_id, org_currency, date_from, today, hidden
    )

    excluded = await _count_other_currency_items_async(
        db, organization_id, org_currency, date_from, hidden
    )

    return CostSummaryDTO(
        total_spent=rounded(total_spent),
        total_wasted=rounded(total_wasted) if valued else None,
        waste_value_percentage=rounded(waste_value_percentage) if valued else None,
        top_expensive_categories=top_expensive_categories,
        monthly_trend=monthly_trend,
        savings_opportunities=savings_opportunities,
        excluded_other_currency_count=excluded,
    )
