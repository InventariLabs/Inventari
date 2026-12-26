from collections.abc import Mapping, Sequence
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cache_get_or_set, org_query_key
from app.core.datetimes import parse_iso_date
from app.core.money import quantise
from app.core.public_api import core_api

from ._assets_service import get_asset_async, gone_among_async
from ._schemas_equipment import (
    FleetValuation,
    FleetValuationByCategory,
    ValuationAssetWithoutStatus,
)
from ._serial import serial_of
from ._types import AssetBookValue, BookValue
from .status_machine import resolve_previous_status

DEFAULT_USEFUL_LIFE_YEARS = 5
ZERO = Decimal('0')
HUNDRED = Decimal('100')

# An org-wide aggregate; a minute of staleness is acceptable.
_VALUATION_CACHE_TTL_SECONDS = 60

# The same cap as the dashboard's; 10k covers all realistic deployments.
_MAX_EQUIPMENT_ITEMS = 10000


def _months_between(start: date, end: date) -> int:
    return (end.year - start.year) * 12 + (end.month - start.month)


def compute_book_value(
    purchase_price: Decimal | None,
    purchase_date: date | str | None,
    useful_life_years: int = DEFAULT_USEFUL_LIFE_YEARS,
    *,
    as_of: date,
) -> BookValue:
    """Straight-line book value of one asset as at *as_of*.

    *as_of* is the organization's own day (``core_api.organizations.today_async``).
    It has no default: ``date.today()`` is the server's day, which can start a
    month of depreciation late.
    """
    if not purchase_price or purchase_price <= ZERO:
        return {
            'purchase_price': purchase_price,
            'book_value': ZERO,
            'depreciation_pct': ZERO,
            'useful_life_years': useful_life_years,
            'is_depreciable': False,
        }

    if isinstance(purchase_date, str):
        purchase_date = parse_iso_date(purchase_date)

    # Without a purchase date and a positive life there is nothing to depreciate
    # from. The asset answers with its price and is flagged as not depreciable,
    # not read as fully depreciated or as never losing value; the interface then
    # hides book value and depreciation.
    if not purchase_date or useful_life_years <= 0:
        return {
            'purchase_price': purchase_price,
            'book_value': purchase_price if purchase_price else ZERO,
            'depreciation_pct': ZERO,
            'useful_life_years': useful_life_years,
            'is_depreciable': False,
        }

    ref_date = as_of
    total_months = useful_life_years * 12
    elapsed = _months_between(purchase_date, ref_date)

    if elapsed >= total_months:
        depreciation_pct = HUNDRED
        book_value = ZERO
    elif elapsed <= 0:
        depreciation_pct = ZERO
        book_value = purchase_price
    else:
        depreciation_pct = Decimal(elapsed) / Decimal(total_months) * HUNDRED
        book_value = purchase_price * (
            Decimal(total_months - elapsed) / Decimal(total_months)
        )
        book_value = quantise(book_value)

    return {
        'purchase_price': purchase_price,
        'book_value': book_value,
        # Not money.quantise: a percentage is not an amount, and the card shows
        # one decimal.
        'depreciation_pct': depreciation_pct.quantize(Decimal('0.1')),
        'useful_life_years': useful_life_years,
        'is_depreciable': True,
    }


def _resolve_useful_life_years(
    eq_meta: Mapping[str, object],
    category_field_defs: Sequence[Mapping[str, object]] | None,
    module_settings: Mapping[str, object],
) -> int:
    """The asset's own value, else its category's default, else the module setting."""
    candidates = [eq_meta.get('useful_life_years')]
    candidates += [
        field.get('default')
        for field in category_field_defs or []
        if field.get('key') == 'useful_life_years'
    ]
    candidates.append(module_settings.get('default_useful_life_years'))
    for raw in candidates:
        if isinstance(raw, (int, float, str, Decimal)):
            try:
                return int(raw)
            except ValueError:
                pass
    return DEFAULT_USEFUL_LIFE_YEARS


async def get_asset_valuation_async(
    db: AsyncSession, org_id: UUID, item_id: UUID
) -> AssetBookValue | None:
    # An archived asset keeps its valuation: the card's Info tab still reads it.
    item = await get_asset_async(db, org_id, item_id, include_archived=True)
    if not item:
        return None

    module_settings = await core_api.settings.get_async(db, org_id, 'equipment') or {}
    category_field_defs = item.category.field_definitions if item.category else None

    eq_meta = (item.meta_data or {}).get('equipment', {})
    purchase_price = (
        Decimal(str(item.purchase_price)) if item.purchase_price is not None else None
    )
    purchase_date = eq_meta.get('purchase_date')
    useful_life = _resolve_useful_life_years(
        eq_meta, category_field_defs, module_settings
    )

    today = await core_api.organizations.today_async(db, org_id)
    val = compute_book_value(purchase_price, purchase_date, useful_life, as_of=today)
    return {
        **val,
        'item_id': str(item_id),
        'item_name': item.name,
        'serial_number': serial_of(item),
    }


async def get_fleet_valuation_async(db: AsyncSession, org_id: UUID) -> FleetValuation:
    """Org-wide fleet valuation, cached for ``_VALUATION_CACHE_TTL_SECONDS``.

    Only the organization's currency is summed. Assets that are retired, have
    no stock left, have no purchase price or are priced in another currency are
    left out and counted by reason, so the figures reconcile with the categories
    catalogue's.
    """

    async def _factory() -> FleetValuation:
        return await _compute_fleet_valuation_async(db, org_id)

    return await cache_get_or_set(  # type: ignore[no-any-return]
        await org_query_key(org_id, 'equipment_fleet_valuation'),
        ttl=_VALUATION_CACHE_TTL_SECONDS,
        factory=_factory,
        deserializer=FleetValuation.model_validate_json,
    )


async def _compute_fleet_valuation_async(
    db: AsyncSession, org_id: UUID
) -> FleetValuation:
    all_items = await core_api.items.list_async(
        db, org_id, context_tag='equipment', limit=_MAX_EQUIPMENT_ITEMS
    )

    # A single number can sum only one currency; assets in another are counted,
    # not added.
    organization = await core_api.organizations.get_async(db, org_id)
    org_currency = organization.currency if organization else None

    # Read once, on the organization's clock: a loop crossing midnight must not
    # depreciate two assets as at different days.
    today = await core_api.organizations.today_async(db, org_id)

    module_settings = await core_api.settings.get_async(db, org_id, 'equipment') or {}
    categories = await core_api.categories.list_async(db, org_id)
    category_field_defs: dict[UUID, list[dict[str, Any]] | None] = {
        c.id: c.field_definitions for c in categories
    }

    gone = await gone_among_async(db, org_id, all_items)

    total_purchase = ZERO
    total_book = ZERO
    total_depreciation = ZERO
    valued_count = 0
    depreciable_count = 0
    retired_count = 0
    gone_count = 0
    unpriced_count = 0
    foreign_currency_count = 0
    no_status_assets: list[ValuationAssetWithoutStatus] = []
    by_category: dict[str | None, dict[str, Any]] = {}

    for item in all_items:
        eq_meta = (item.meta_data or {}).get('equipment', {})
        status = resolve_previous_status(eq_meta.get('equipment_status'))
        if status == 'RETIRED':
            # Counted, so the reader can reconcile this figure with the
            # categories catalogue's, which still includes the asset.
            retired_count += 1
            continue

        if item.id in gone:
            gone_count += 1
            continue

        purchase_price = (
            Decimal(str(item.purchase_price))
            if item.purchase_price is not None
            else None
        )
        if not purchase_price:
            # In the register but not summable, so counted as excluded.
            unpriced_count += 1
            continue

        if org_currency and item.currency and item.currency != org_currency:
            foreign_currency_count += 1
            continue

        if not status:
            no_status_assets.append(
                ValuationAssetWithoutStatus(id=item.id, name=item.name)
            )

        purchase_date = eq_meta.get('purchase_date')
        cat_field_defs = (
            category_field_defs.get(item.category_id)
            if item.category_id is not None
            else None
        )
        useful_life = _resolve_useful_life_years(
            eq_meta, cat_field_defs, module_settings
        )
        val = compute_book_value(
            purchase_price, purchase_date, useful_life, as_of=today
        )

        # Every priced asset has a purchase value; book value and depreciation
        # exist only with a purchase date and a useful life. Without them the
        # asset adds its price alone, and ``depreciable_count`` tells the
        # interface whether the financial columns stand on anything.
        total_purchase += purchase_price
        valued_count += 1
        if val['is_depreciable']:
            depreciable_count += 1
            total_book += val['book_value']
            total_depreciation += purchase_price - val['book_value']

        # No name for no category: the interface words it.
        cat_name = getattr(item.category, 'name', None)
        cat_code = getattr(item.category, 'code', None)
        if cat_name not in by_category:
            by_category[cat_name] = {
                'category_name': cat_name,
                'category_code': cat_code,
                'purchase_value': ZERO,
                'book_value': ZERO,
                'depreciation': ZERO,
                'asset_count': 0,
                'depreciable_count': 0,
            }
        by_category[cat_name]['purchase_value'] += purchase_price
        by_category[cat_name]['asset_count'] += 1
        if val['is_depreciable']:
            by_category[cat_name]['book_value'] += val['book_value']
            by_category[cat_name]['depreciation'] += purchase_price - val['book_value']
            by_category[cat_name]['depreciable_count'] += 1

    return FleetValuation(
        total_purchase_value=quantise(total_purchase),
        total_book_value=quantise(total_book),
        total_depreciation=quantise(total_depreciation),
        by_category=[
            FleetValuationByCategory(
                category_name=row['category_name'],
                category_code=row['category_code'],
                purchase_value=row['purchase_value'],
                book_value=row['book_value'],
                depreciation=row['depreciation'],
                asset_count=row['asset_count'],
                depreciable_count=row['depreciable_count'],
            )
            for row in by_category.values()
        ],
        asset_count=valued_count,
        depreciable_count=depreciable_count,
        excluded_count=(
            retired_count + gone_count + unpriced_count + foreign_currency_count
        ),
        excluded_retired_count=retired_count,
        excluded_gone_count=gone_count,
        excluded_unpriced_count=unpriced_count,
        excluded_currency_count=foreign_currency_count,
        no_status_count=len(no_status_assets),
        no_status_assets=no_status_assets,
    )
