"""Expense forecast read-model.

Predicts spending from purchase trends, the savings from less waste, and the top
cost-driver categories.
"""

from __future__ import annotations

import statistics
from datetime import date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import CategoryCostDTO, ExpenseForecastDTO
from app.core.module_ownership import (
    general_rows,
    hidden_module_tags_async,
    outside_module_products,
)
from app.models.category import Category
from app.models.item import Item
from app.models.stock_valuation_layer import StockValuationLayer, layer_dated_at

from ._common import (
    UNCATEGORIZED,
    born_as_a_purchase,
    bought_onto_standing_records,
    get_org_currency_async,
    off_hidden_places,
    org_currency_filter,
    org_window_start_async,
    quantity_born_with,
    rounded,
)
from ._outflow_value import wasted_value_by_item_async

_MAX_ROWS = 500

# Fewer weeks give no rate, and the trend (first three weeks against last three)
# needs six, so a prediction is never just the historical average.
_MIN_WEEKS_FOR_FORECAST = 6


def _calculate_trend(current: float, previous: float) -> float | None:
    if previous == 0:
        return None
    return rounded(((current - previous) / previous) * 100, 1)


async def _calculate_waste_potential_async(
    db: AsyncSession, organization_id: UUID, hidden_tags: set[str] | None = None
) -> float:
    """Annual savings achievable by halving monthly waste.

    Waste is priced by the valuation ledger;
    ``ItemHistory.changes['wasted_cost']`` is written by no code.
    """
    date_from = await org_window_start_async(db, organization_id, 30)

    wasted_value = await wasted_value_by_item_async(
        db, organization_id, date_from, hidden_tags
    )
    total_wasted = sum(wasted_value.values(), start=Decimal('0'))

    return rounded(total_wasted * Decimal('0.5') * 12)


async def _get_top_cost_drivers_async(
    db: AsyncSession,
    organization_id: UUID,
    date_from: datetime,
    hidden_tags: set[str] | None = None,
) -> list[CategoryCostDTO]:
    """Top 5 categories by what was bought in the forecast's window.

    Summed in the database, so no row limit can drop a category. The figure
    follows the cost analysis's rule (``_compute_category_costs_async`` in
    ``cost``).
    """
    org_currency = await get_org_currency_async(db, organization_id)

    # Off the records: cost layers know products, not categories. Price times
    # quantity, or the ranking would order by how many rows carry a price.
    bought_in_window = and_(
        Item.created_at >= date_from, born_as_a_purchase(organization_id)
    )
    added = bought_onto_standing_records(organization_id, date_from, org_currency)
    # A birth is worth the record's price; a top-up is worth what that delivery
    # cost (``purchases_onto_standing_records``).
    bought_value = case(
        (
            bought_in_window,
            quantity_born_with(organization_id) * func.coalesce(Item.purchase_price, 0),
        ),
        else_=0,
    ) + func.coalesce(added.c.value, 0)
    spent = func.sum(bought_value)
    category_name = func.coalesce(Category.name, UNCATEGORIZED)

    rows = (
        await db.execute(
            select(
                category_name.label('category_name'),
                Category.code.label('category_code'),
                spent.label('total_spent'),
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
                Item.is_deleted.is_(False),
                off_hidden_places(organization_id, hidden_tags),
                # Ours or unstated, the policy every value report shares.
                org_currency_filter(Item.currency, org_currency),
                or_(bought_in_window, added.c.item_id.isnot(None)),
                general_rows(hidden_tags),
            )
            # By category id: two categories may share a name.
            .group_by(Category.id, Category.name, Category.code)
            .order_by(spent.desc(), category_name, Category.id)
            .limit(5)
        )
    ).all()

    # The forecast computes no per-category waste.
    return [
        CategoryCostDTO(
            category_name=row.category_name,
            category_code=row.category_code,
            total_spent=rounded(row.total_spent),
            total_wasted=0.0,
            items_count=row.items_count,
            unpriced_count=int(row.unpriced_count or 0),
        )
        for row in rows
    ]


def _weekly_series(weekly_spend: list[tuple[date, float]]) -> list[float]:
    """Spend per week, from the first week with a purchase to the last.

    Weeks with no purchase are zeros; skipping them would read a fortnightly
    shopper as a weekly one.
    """
    buckets: dict[date, float] = {}
    for week_start, spent in weekly_spend:
        buckets[week_start] = buckets.get(week_start, 0.0) + spent

    if not buckets:
        return []

    first, last = min(buckets), max(buckets)
    span = (last - first).days // 7 + 1
    return [buckets.get(first + timedelta(weeks=i), 0.0) for i in range(span)]


def _forecast_confidence(series: list[float]) -> float:
    """How far the material under the prediction carries it.

    Decided by how long spending has been observed and how steady it was, not
    by the waste savings, which the forecast is not made of.
    """
    if not series:
        return 0.0

    coverage = min(len(series) / (_MIN_WEEKS_FOR_FORECAST * 3), 1.0)

    mean = statistics.mean(series)
    if mean <= 0:
        return 0.0
    # Coefficient of variation, so a large steady spend does not look erratic.
    spread = statistics.pstdev(series) / mean
    steadiness = max(0.0, 1.0 - min(spread, 1.0))

    # Never 1.0: a forecast cannot be certain.
    return rounded(min(0.95, coverage * 0.5 + steadiness * 0.5))


async def get_expense_forecast_async(
    db: AsyncSession, organization_id: UUID, period: str = 'month'
) -> ExpenseForecastDTO:
    """Prediction of future spend over a forecast period, at the recent rate.

    A vertical module's products stay out unless the organization shows module
    data.
    """
    hidden = await hidden_module_tags_async(db, organization_id)
    date_from = await org_window_start_async(db, organization_id, 90)

    # What arrived each week at cost, from the receipt layers on their business
    # date. Summed in the database: a row limit would empty the oldest weeks
    # first and the trend would read that as rising spend.
    org_currency = await get_org_currency_async(db, organization_id)
    business_date = layer_dated_at()
    week_start = func.date_trunc('week', business_date)
    weekly = (
        await db.execute(
            select(week_start.label('week'), func.sum(StockValuationLayer.total_value))
            .where(
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.internal.is_(False),
                outside_module_products(
                    StockValuationLayer.product_template_id, organization_id, hidden
                ),
                business_date >= date_from.date(),
                or_(
                    StockValuationLayer.currency == org_currency,
                    StockValuationLayer.currency.is_(None),
                ),
            )
            .group_by(week_start)
            .order_by(week_start)
        )
    ).all()

    series = _weekly_series([(row.week.date(), float(row[1] or 0)) for row in weekly])
    weeks_of_data = len(series)

    trend = 'no_data'
    trend_percentage: float | None = None
    predicted = 0.0
    historical_avg = 0.0
    confidence = 0.0

    if weeks_of_data >= _MIN_WEEKS_FOR_FORECAST:
        avg_weekly = statistics.mean(series)
        trend = 'stable'

        first_3 = statistics.mean(series[:3])
        last_3 = statistics.mean(series[-3:])
        if last_3 > first_3 * 1.1:
            trend = 'increasing'
        elif last_3 < first_3 * 0.9:
            trend = 'decreasing'
        trend_percentage = _calculate_trend(last_3, first_3)

        # The last three weeks' rate, which cannot outrun what was spent. The
        # window average scaled by ``trend_percentage`` would, on a few large
        # late purchases.
        period_mult = {'week': 1, 'quarter': 13}.get(period, 4.33)
        predicted = last_3 * period_mult
        historical_avg = avg_weekly * 4.33
        confidence = _forecast_confidence(series)

    annual_savings = await _calculate_waste_potential_async(db, organization_id, hidden)
    top_categories = await _get_top_cost_drivers_async(
        db, organization_id, date_from, hidden
    )

    return ExpenseForecastDTO(
        forecast_period=period,
        predicted_spending=rounded(predicted),
        historical_avg=rounded(historical_avg),
        trend=trend,
        trend_percentage=trend_percentage,
        top_cost_drivers=top_categories,
        waste_reduction_potential=annual_savings,
        confidence=confidence,
        weeks_of_data=weeks_of_data,
        weeks_required=_MIN_WEEKS_FOR_FORECAST,
    )
