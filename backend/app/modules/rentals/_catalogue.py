"""The customer page: what the organization shows on it, and what a stranger reads.

A row is a model, or a unit without one, as a booking would name it. The page answers
with its own schemas only: never who has a thing, what it cost, its serial number or
its tag.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import (
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    ServiceRejectionError,
    get_current_lang,
    unknown_public_link,
)
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO

from ._agreement import get_terms
from ._availability import (
    NEAREST_HORIZON_DAYS,
    Fleet,
    World,
    item_busy_conflicts,
    load_fleet,
    load_world,
    model_pool,
    organization_today,
)
from ._charges import PriceList, currency_of, load_price_list, preview_prices
from ._pricing import Prices
from .models import RentalCatalogue, RentalCatalogueEntry
from .schemas import BookingLineIn
from .schemas_catalogue import (
    MAX_DAYS_AHEAD,
    CatalogueRow,
    CatalogueRowsUpdate,
    CatalogueSettings,
    CatalogueThings,
    Estimate,
    EstimateLine,
    PublicCatalogue,
    PublicPrices,
    PublicThing,
    PublicThingDetail,
    Selection,
)

#: One link for the organization, kept under its own id.
CATALOGUE_LINKS = PublicLinks('rentals', page='/public/rentals/catalogue')


def fleet_rows(fleet: Fleet) -> dict[str, list[EquipmentAssetDTO]]:
    """The bookable units grouped as the page lists them, in the order of their names.

    A model of a product card is keyed by the card, so renaming the card keeps the
    row; a model written on the units alone has only its name.
    """
    rows: list[tuple[str, list[EquipmentAssetDTO]]] = []
    for model, units in fleet.by_model.items():
        if model is None:
            rows.extend((f'u:{unit.id}', [unit]) for unit in units)
            continue
        cards = sorted(str(unit.template_id) for unit in units if unit.template_id)
        rows.append((f'p:{cards[0]}' if cards else f'm:{model}', units))
    rows.sort(key=lambda row: (row_name(row[1]).casefold(), row[0]))
    return dict(rows)


def row_name(units: list[EquipmentAssetDTO]) -> str:
    return units[0].model or units[0].name


def booking_line(units: list[EquipmentAssetDTO], quantity: int) -> BookingLineIn:
    """The line a booking of this row would carry."""
    if units[0].model is None:
        return BookingLineIn(item_id=units[0].id)
    return BookingLineIn(model=units[0].model, quantity=quantity)


def day_window(tz: tzinfo, first: date, last: date) -> tuple[datetime, datetime]:
    """The whole of the organization's days from *first* to *last*."""
    return (
        datetime.combine(first, time(), tz),
        datetime.combine(last + timedelta(days=1), time(), tz),
    )


def free_units(
    world: World,
    units: list[EquipmentAssetDTO],
    starts_at: datetime,
    ends_at: datetime,
) -> int:
    model = units[0].model
    if model is None:
        busy = item_busy_conflicts(world, units[0].id, starts_at, ends_at)
        return 0 if busy else 1
    return model_pool(world, model, starts_at, ends_at).free


async def today_of(db: AsyncSession, org_id: UUID) -> date:
    return (await organization_today(db, org_id))[0].date()


async def settings_of(db: AsyncSession, org_id: UUID) -> CatalogueSettings:
    stored = await db.get(RentalCatalogue, org_id, populate_existing=True)
    if stored is None:
        return CatalogueSettings()
    return CatalogueSettings(
        show_prices=stored.show_prices,
        delivery_offered=stored.delivery_offered,
        phone=stored.phone,
        opening_hours=stored.opening_hours,
    )


async def set_settings(
    db: AsyncSession, org_id: UUID, data: CatalogueSettings, user_id: UUID
) -> CatalogueSettings:
    await acquire_advisory_lock(db, f'rentals:catalogue:{org_id}')
    before = await settings_of(db, org_id)
    stored = await db.get(RentalCatalogue, org_id)
    if stored is None:
        stored = RentalCatalogue(organization_id=org_id)
        db.add(stored)
    for name, value in data.model_dump().items():
        setattr(stored, name, value)
    await db.flush()
    if before != data:
        await _journal(
            db,
            org_id,
            user_id,
            {'before': before.model_dump(), 'after': data.model_dump()},
        )
    return data


async def _journal(
    db: AsyncSession, org_id: UUID, user_id: UUID, snapshot: dict[str, object]
) -> None:
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.RENTAL_CATALOGUE,
        target_id=org_id,
        snapshot={'name': None, **snapshot},
    )


async def _entries(db: AsyncSession, org_id: UUID) -> dict[str, RentalCatalogueEntry]:
    rows = await db.scalars(
        select(RentalCatalogueEntry)
        .where(RentalCatalogueEntry.organization_id == org_id)
        .execution_options(populate_existing=True)
    )
    return {entry.key: entry for entry in rows}


async def _pictures(
    db: AsyncSession, org_id: UUID, rows: dict[str, list[EquipmentAssetDTO]]
) -> dict[str, str | None]:
    """Each row's picture: the product card's, else the first a unit has."""
    cards = {key: UUID(key[2:]) for key in rows if key.startswith('p:')}
    templates = await core_api.product_templates.get_many_async(
        db, org_id, list(cards.values())
    )
    found: dict[str, str | None] = {}
    for key, units in rows.items():
        card = templates.get(cards[key]) if key in cards else None
        found[key] = (card.image_url if card is not None else None) or next(
            (unit.image_url for unit in units if unit.image_url), None
        )
    return found


def _prices_of(
    price_list: PriceList, fleet: Fleet, units: list[EquipmentAssetDTO]
) -> Prices | None:
    line = booking_line(units, 1)
    return price_list.for_line(fleet, line.item_id, line.model)


def _price_from(prices: Prices | None) -> Decimal | None:
    if prices is None:
        return None
    per_day = [price for price in (prices.day, prices.extra_day) if price is not None]
    return min(per_day, default=None)


async def things(db: AsyncSession, org_id: UUID) -> CatalogueThings:
    fleet = await load_fleet(db, org_id)
    rows = fleet_rows(fleet)
    entries = await _entries(db, org_id)
    pictures = await _pictures(db, org_id, rows)
    price_list = await load_price_list(db, org_id)
    listed = []
    for key, units in rows.items():
        entry = entries.get(key)
        listed.append(
            CatalogueRow(
                key=key,
                name=row_name(units),
                category_code=units[0].category_code,
                category_name=units[0].category_name,
                units=len(units),
                price_from=_price_from(_prices_of(price_list, fleet, units)),
                image_url=pictures[key],
                shown=entry.shown if entry else False,
                description=entry.description if entry else None,
            )
        )
    return CatalogueThings(currency=await currency_of(db, org_id), things=listed)


async def update_things(
    db: AsyncSession, org_id: UUID, data: CatalogueRowsUpdate, user_id: UUID
) -> CatalogueThings:
    await acquire_advisory_lock(db, f'rentals:catalogue:{org_id}')
    rows = fleet_rows(await load_fleet(db, org_id))
    if any(key not in rows for key in data.keys):
        raise ServiceRejectionError('rental_catalogue_thing_gone')
    entries = await _entries(db, org_id)
    changed: list[str] = []
    for key in dict.fromkeys(data.keys):
        entry = entries.get(key)
        if entry is None:
            entry = RentalCatalogueEntry(organization_id=org_id, key=key, shown=False)
            db.add(entry)
        before = (entry.shown, entry.description)
        if data.shown is not None:
            entry.shown = data.shown
        if 'description' in data.model_fields_set:
            entry.description = (data.description or '').strip() or None
        if (entry.shown, entry.description) != before:
            changed.append(row_name(rows[key]))
    await db.flush()
    if changed:
        await _journal(db, org_id, user_id, {'things': changed, 'shown': data.shown})
    return await things(db, org_id)


async def link_state(db: AsyncSession, org_id: UUID) -> PublicLinkState:
    return await CATALOGUE_LINKS.read_async(db, org_id, org_id)


# --- the page a stranger opens ---


@dataclass(frozen=True)
class Shelf:
    """What one public answer is computed from."""

    org_id: UUID
    fleet: Fleet
    #: The shown rows: entry and units.
    shown: dict[UUID, tuple[RentalCatalogueEntry, list[EquipmentAssetDTO]]]
    price_list: PriceList
    pictures: dict[str, str | None]
    settings: CatalogueSettings
    tz: tzinfo
    today: date


async def shelf_of(db: AsyncSession, visit: PublicLinkVisit) -> Shelf:
    """The shown rows of the organization a catalogue link names."""
    org_id = visit.organization_id
    if visit.record_id != org_id:
        raise unknown_public_link()
    fleet = await load_fleet(db, org_id)
    rows = fleet_rows(fleet)
    entries = await _entries(db, org_id)
    shown = {
        entries[key].id: (entries[key], units)
        for key, units in rows.items()
        if key in entries and entries[key].shown
    }
    keys = {entry.key for entry, _ in shown.values()}
    return Shelf(
        org_id=org_id,
        fleet=fleet,
        shown=shown,
        price_list=await load_price_list(db, org_id),
        pictures=await _pictures(
            db, org_id, {key: units for key, units in rows.items() if key in keys}
        ),
        settings=await settings_of(db, org_id),
        tz=await core_api.organizations.timezone_async(db, org_id),
        today=await today_of(db, org_id),
    )


async def world_for(db: AsyncSession, shelf: Shelf, first: date, last: date) -> World:
    starts_at, ends_at = day_window(shelf.tz, first, last)
    return await load_world(
        db,
        shelf.org_id,
        starts_at,
        ends_at,
        fleet=shelf.fleet,
        cover_bookings=True,
    )


def _public_thing(
    visit: PublicLinkVisit,
    shelf: Shelf,
    world: World,
    thing_id: UUID,
) -> PublicThing:
    entry, units = shelf.shown[thing_id]
    free = free_units(world, units, *day_window(shelf.tz, shelf.today, shelf.today))
    back_on = None
    if not free:
        later = (
            shelf.today + timedelta(days=offset)
            for offset in range(1, NEAREST_HORIZON_DAYS + 1)
        )
        back_on = next(
            (
                day
                for day in later
                if free_units(world, units, *day_window(shelf.tz, day, day))
            ),
            None,
        )
    prices = _prices_of(shelf.price_list, shelf.fleet, units)
    return PublicThing(
        id=thing_id,
        name=row_name(units),
        category_code=units[0].category_code,
        category_name=units[0].category_name,
        units=len(units),
        free_today=free,
        back_on=back_on,
        price_from=_price_from(prices) if shelf.settings.show_prices else None,
        priced=prices is not None,
        picture_url=visit.picture_url(shelf.pictures[entry.key]),
    )


async def catalogue_page(db: AsyncSession, visit: PublicLinkVisit) -> PublicCatalogue:
    shelf = await shelf_of(db, visit)
    horizon = shelf.today + timedelta(days=NEAREST_HORIZON_DAYS)
    world = await world_for(db, shelf, shelf.today, horizon)
    terms = await get_terms(db, shelf.org_id, get_current_lang())
    return PublicCatalogue(
        owner=await visit.page_owner(db),
        phone=shelf.settings.phone,
        opening_hours=shelf.settings.opening_hours,
        show_prices=shelf.settings.show_prices,
        delivery_offered=shelf.settings.delivery_offered,
        currency=await currency_of(db, shelf.org_id),
        today=shelf.today,
        terms=terms.body,
        things=[
            _public_thing(visit, shelf, world, thing_id) for thing_id in shelf.shown
        ],
    )


async def thing_page(
    db: AsyncSession, visit: PublicLinkVisit, thing_id: UUID, month: date
) -> PublicThingDetail:
    """One thing with its price list and the taken days of *month*."""
    shelf = await shelf_of(db, visit)
    if thing_id not in shelf.shown:
        raise unknown_public_link()
    first = max(month.replace(day=1), shelf.today)
    last = (month.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(1)
    if (first - shelf.today).days > MAX_DAYS_AHEAD:
        raise ServiceRejectionError('rental_request_days_out_of_range')
    horizon = shelf.today + timedelta(days=NEAREST_HORIZON_DAYS)
    near = await world_for(db, shelf, shelf.today, horizon)
    entry, units = shelf.shown[thing_id]
    taken: list[date] = []
    if first <= last:
        world = await world_for(db, shelf, first, last)
        taken = [
            day
            for day in (
                first + timedelta(days=offset)
                for offset in range((last - first).days + 1)
            )
            if not free_units(world, units, *day_window(shelf.tz, day, day))
        ]
    prices = _prices_of(shelf.price_list, shelf.fleet, units)
    listed = None
    if prices is not None and shelf.settings.show_prices:
        listed = PublicPrices(
            hour=prices.hour,
            day=prices.day,
            extra_day=prices.extra_day,
            week=prices.week,
            month=prices.month,
            deposit_amount=prices.deposit_amount,
            deposit_percent=prices.deposit_percent,
        )
    return PublicThingDetail(
        **_public_thing(visit, shelf, near, thing_id).model_dump(),
        description=entry.description,
        prices=listed,
        taken=taken,
    )


@dataclass(frozen=True)
class Asked:
    """A selection as judged: what each line is, how many are free, what it costs."""

    #: thing id, entry key, name, quantity, free.
    lines: list[tuple[UUID, str, str, int, int]]
    estimate: Estimate


async def judge(db: AsyncSession, shelf: Shelf, data: Selection) -> Asked:
    """Price and check a selection by the rules a booking is made under.

    The count of days is the calendar's: picked up and returned at the same hour,
    and one day at the least.
    """
    if (
        data.start_date < shelf.today
        or (data.start_date - shelf.today).days > MAX_DAYS_AHEAD
    ):
        raise ServiceRejectionError('rental_request_days_out_of_range')
    quantities: dict[UUID, int] = {}
    for line in data.lines:
        if line.thing_id not in shelf.shown:
            raise ServiceRejectionError('rental_catalogue_thing_gone')
        quantities[line.thing_id] = quantities.get(line.thing_id, 0) + line.quantity
    world = await world_for(db, shelf, data.start_date, data.end_date)
    window = day_window(shelf.tz, data.start_date, data.end_date)
    lines = []
    booked: list[BookingLineIn] = []
    for thing_id, quantity in quantities.items():
        entry, units = shelf.shown[thing_id]
        if quantity > len(units):
            raise ServiceRejectionError('rental_request_not_free', name=row_name(units))
        lines.append(
            (
                thing_id,
                entry.key,
                row_name(units),
                quantity,
                free_units(world, units, *window),
            )
        )
        booked.append(booking_line(units, quantity))
    starts_at = datetime.combine(data.start_date, time(12), UTC)
    days = max(1, (data.end_date - data.start_date).days)
    priced = await preview_prices(
        db,
        shelf.org_id,
        shelf.fleet,
        booked,
        [(index, index + 1) for index in range(len(booked))],
        starts_at,
        starts_at + timedelta(days=days),
    )
    amounts = [line.amount for line in priced.lines] if priced else [None] * len(lines)
    estimate = Estimate(
        days=days,
        currency=await currency_of(db, shelf.org_id),
        total=priced.total if priced else None,
        deposit=priced.deposit if priced else None,
        partly_priced=priced is not None and None in amounts,
        lines=[
            EstimateLine(thing_id=line[0], free=line[4], amount=amount)
            for line, amount in zip(lines, amounts, strict=True)
        ],
    )
    return Asked(lines, estimate)


def without_prices(estimate: Estimate) -> Estimate:
    return estimate.model_copy(
        update={
            'total': None,
            'deposit': None,
            'partly_priced': False,
            'lines': [
                line.model_copy(update={'amount': None}) for line in estimate.lines
            ],
        }
    )


async def estimate(
    db: AsyncSession, visit: PublicLinkVisit, data: Selection
) -> Estimate:
    shelf = await shelf_of(db, visit)
    asked = await judge(db, shelf, data)
    if shelf.settings.show_prices:
        return asked.estimate
    return without_prices(asked.estimate)
