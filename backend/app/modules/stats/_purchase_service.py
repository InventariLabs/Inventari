"""
Purchase pattern analysis service.

Analyzes recurring purchases, seasonal trends, price volatility,
and identifies bulk purchase opportunities.
"""

# architecture: allow_direct_db_access
# reason: Complex aggregation and window queries for purchase pattern analysis cannot be expressed through CoreAPI

import statistics
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import general_rows, hidden_module_tags_async
from app.core.public_api import core_api
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.services.analytics._common import (
    UNCATEGORIZED,
    born_as_a_purchase,
    bought_onto_standing_records,
    off_hidden_places,
    org_window_start_async,
    purchases_onto_standing_records,
    quantity_born_with,
)

from ._purchase_analysis import (
    analyze_seasonality,
    find_bulk_opportunities,
    parse_product_purchases,
    rounded,
)
from .constants import MAX_ANALYTICS_ROWS


async def _batch_assess_volatility(
    db: AsyncSession,
    organization_id: UUID,
    product_names: list[str],
    purchase_filters: list[ColumnElement[bool]],
    bought_in_window: ColumnElement[bool],
    added: Any,
) -> dict[str, str]:
    """Batch-load prices for all products and compute volatility in one query.

    *purchase_filters* are the conditions the purchase count reads its records
    by, so the price spread is measured over the purchases that were counted —
    including a record bought before the window and topped up inside it.
    """
    if not product_names:
        return {}

    rows = (
        await db.execute(
            select(Item.name, Item.purchase_price)
            .outerjoin(added, added.c.item_id == Item.id)
            .where(
                Item.organization_id == organization_id,
                Item.name.in_(product_names),
                Item.purchase_price.isnot(None),
                *purchase_filters,
                or_(bought_in_window, added.c.item_id.isnot(None)),
            )
            .limit(MAX_ANALYTICS_ROWS * 2)
        )
    ).all()

    prices_by_name: dict[str, list[float]] = {}
    for name, price in rows:
        if price is not None:
            prices_by_name.setdefault(name, []).append(float(price))

    result: dict[str, str] = {}
    for name in product_names:
        prices = prices_by_name.get(name, [])
        if len(prices) < 2:
            result[name] = 'insufficient_data'
            continue
        avg = statistics.mean(prices)
        std = statistics.stdev(prices)
        cv = (std / avg) * 100
        if cv > 15:
            result[name] = 'high'
        elif cv > 8:
            result[name] = 'medium'
        else:
            result[name] = 'low'
    return result


def most_recurring(products: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The ten products bought most often; equal ones in the order of their names.

    The rows come out of a ``GROUP BY`` in no order of their own, so a
    ranking by the count alone left a tie at the tenth place to the order the
    database returned them in.
    """
    return sorted(
        products,
        key=lambda x: (
            -x['total_purchases_last_6_months'],
            x['name'].casefold(),
            x['name'],
        ),
    )[:10]


async def get_purchase_patterns_async(
    db: AsyncSession, organization_id: UUID
) -> dict[str, Any]:
    date_from = await org_window_start_async(db, organization_id, 180)

    # A vertical module's records and places stay out with it, unless the
    # organization shows module data.
    hidden = await hidden_module_tags_async(db, organization_id)
    org_currency = await db.scalar(
        select(Organization.currency).where(Organization.id == organization_id)
    )

    purchase_filters: list[ColumnElement[bool]] = [
        Item.organization_id == organization_id,
        off_hidden_places(organization_id, hidden),
        Item.is_deleted.is_(False),
        general_rows(hidden),
        or_(
            Item.currency == org_currency,
            Item.currency.is_(None),
        ),
    ]

    # A record born in the window is a purchase only when its birth was one;
    # a receipt that topped up a record already standing is a purchase of its
    # own, whenever that record was born.
    bought_in_window = and_(
        Item.created_at >= date_from, born_as_a_purchase(organization_id)
    )
    added = bought_onto_standing_records(organization_id, date_from, org_currency)
    bought = case(
        (bought_in_window, quantity_born_with(organization_id)), else_=0
    ) + func.coalesce(added.c.quantity, 0)
    # A birth is worth the record's price; a delivery added onto it is worth
    # what that delivery cost, which the receipt layer holds — see
    # ``purchases_onto_standing_records``.
    born_value = case(
        (
            bought_in_window,
            quantity_born_with(organization_id) * func.coalesce(Item.purchase_price, 0),
        ),
        else_=0,
    )
    total_price = born_value + func.coalesce(added.c.value, 0)
    product_rows = (
        await db.execute(
            select(
                Item.name,
                func.coalesce(Item.brand, '').label('brand'),
                func.coalesce(Category.name, UNCATEGORIZED).label('category'),
                Category.code.label('category_code'),
                func.sum(bought).label('total_quantity'),
                func.sum(total_price).label('total_price'),
                func.array_agg(Item.created_at)
                .filter(bought_in_window)
                .label('purchase_dates'),
                func.array_agg(func.distinct(Item.uom_id)).label('uom_ids'),
            )
            .outerjoin(added, added.c.item_id == Item.id)
            .outerjoin(Category, Item.category_id == Category.id)
            .where(
                *purchase_filters,
                or_(bought_in_window, added.c.item_id.isnot(None)),
            )
            .group_by(
                Item.name,
                Item.brand,
                func.coalesce(Item.brand, ''),
                Category.name,
                func.coalesce(Category.name, UNCATEGORIZED),
                Category.code,
            )
            .limit(MAX_ANALYTICS_ROWS)
        )
    ).all()

    # The deliveries that topped up records already standing: each is a
    # purchase of its own, with its own date, but the quantity above is
    # already summed per record.
    top_ups = purchases_onto_standing_records(organization_id, date_from, org_currency)
    top_up_rows = (
        await db.execute(
            select(Item.name, top_ups.c.purchased_at)
            .join(top_ups, top_ups.c.item_id == Item.id)
            .where(*purchase_filters)
        )
    ).all()
    top_up_dates: dict[str, list[Any]] = {}
    for name, purchased_at in top_up_rows:
        top_up_dates.setdefault(name, []).append(purchased_at)

    symbols = {
        uom.id: uom.symbol
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    product_purchases = parse_product_purchases(product_rows, top_up_dates, symbols)

    top_recurring = []
    candidate_names = [
        name for name, data in product_purchases.items() if len(data['purchases']) >= 2
    ]
    volatility_map = await _batch_assess_volatility(
        db,
        organization_id,
        candidate_names,
        purchase_filters,
        bought_in_window,
        added,
    )

    for product_name in candidate_names:
        data = product_purchases[product_name]
        purchase_dates = sorted(data['purchases'])
        intervals = [
            (purchase_dates[i] - purchase_dates[i - 1]).days
            for i in range(1, len(purchase_dates))
        ]
        avg_frequency = rounded(statistics.mean(intervals), 1) if intervals else 0.0

        avg_price = (
            data['total_price'] / data['total_quantity']
            if data['total_quantity'] > 0
            else 0.0
        )
        avg_quantity = data['total_quantity'] / len(data['purchases'])

        top_recurring.append(
            {
                'name': product_name,
                'brand': data['brand'],
                'category': data['category'],
                'category_code': data['category_code'],
                'purchase_frequency_days': avg_frequency,
                'total_purchases_last_6_months': len(data['purchases']),
                'avg_price': rounded(avg_price),
                'avg_quantity': rounded(avg_quantity),
                'total_spent': rounded(data['total_price']),
                'price_volatility': volatility_map.get(
                    product_name, 'insufficient_data'
                ),
            }
        )

    top_recurring = most_recurring(top_recurring)

    seasonal_products = analyze_seasonality(product_purchases)
    bulk_opportunities = find_bulk_opportunities(product_purchases)

    return {
        'top_recurring_products': top_recurring,
        'seasonal_products': seasonal_products,
        'bulk_opportunities': bulk_opportunities,
        'value_source': 'purchase_price',
    }
