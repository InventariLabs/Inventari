"""Everything there is to book for one window: how much is free and what it costs.

The fleet, the bookings and the price list are read once; each model, unit and kit is
then judged by the same functions the availability check and the prices use.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import ServiceRejectionError
from app.modules.equipment.equipment_api import EquipmentAssetDTO

from . import _kits
from ._availability import (
    NEAREST_HORIZON_DAYS,
    Fleet,
    World,
    check_line,
    checks_for_lines,
    item_busy_conflicts,
    load_fleet,
    load_world,
    model_pool,
    nearest_window,
    nearest_window_for_lines,
)
from ._charges import (
    PriceList,
    currency_of,
    load_price_list,
    quoted_amount,
    sum_of_priced,
)
from .models import RentalBooking, RentalKit
from .schemas import BookingLineIn, CategoryOption
from .schemas_catalogue import CatalogueEntry, CatalogueResponse, CatalogueUnit


def _line(
    *, item_id: UUID | None = None, model: str | None = None, quantity: int = 1
) -> BookingLineIn:
    """A line made from what the register and the kits hold, not from a request.

    Unvalidated, so one odd name in the register cannot refuse the whole list.
    """
    return BookingLineIn.model_construct(
        item_id=item_id, model=model, kit_id=None, quantity=quantity
    )


@dataclass
class _Shelf:
    """The window being asked about, and what was read to answer it."""

    world: World
    fleet: Fleet
    prices: PriceList
    starts_at: datetime
    ends_at: datetime
    _free: dict[str, int] = field(default_factory=dict)
    _bookings: dict[str, list[RentalBooking]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        by_id = self.fleet.by_id
        for booking in self.world.bookings:
            models = {line.model for line in booking.lines} | {
                by_id[unit.item_id].model
                for unit in booking.units
                if unit.item_id in by_id
            }
            for model in models:
                if model:
                    self._bookings.setdefault(model, []).append(booking)

    def _world_of(self, lines: list[BookingLineIn]) -> World:
        """The world with only the bookings that can bear on these lines.

        A model is judged against the bookings that name it or hold its units; read
        over all of them again for each model, a large fleet would take seconds.
        """
        models = {asset.model for line in lines for asset in self._assets_of(line)}
        bookings = {
            booking.id: booking
            for model in models
            if model
            for booking in self._bookings.get(model, [])
        }
        return replace(self.world, bookings=list(bookings.values()))

    @property
    def _last_start(self) -> datetime:
        return self.starts_at + timedelta(days=NEAREST_HORIZON_DAYS)

    def _free_of(self, model: str) -> int:
        if model not in self._free:
            self._free[model] = model_pool(
                self._world_of([_line(model=model)]),
                model,
                self.starts_at,
                self.ends_at,
            ).free
        return self._free[model]

    def _free_from(self, line: BookingLineIn) -> datetime | None:
        window = nearest_window(
            self._world_of([line]),
            line,
            self.starts_at,
            self.ends_at,
            last_start=self._last_start,
        )
        return window.starts_at if window is not None else None

    def _amount(
        self, item_id: UUID | None, model: str | None, quantity: int = 1
    ) -> Decimal | None:
        prices = self.prices.for_line(self.fleet, item_id, model)
        return quoted_amount(prices, quantity, self.starts_at, self.ends_at)[1]

    def _unit(
        self,
        asset: EquipmentAssetDTO,
        pool_free: int = 1,
        pool_free_from: datetime | None = None,
    ) -> CatalogueUnit:
        """``pool_free`` and ``pool_free_from`` are its model's.

        A unit nothing holds is taken only when the model's bookings need all of them,
        and is free again when the model is.
        """
        held = item_busy_conflicts(self.world, asset.id, self.starts_at, self.ends_at)
        free = pool_free > 0 and not held
        free_from = None if free else pool_free_from
        if held:
            free_from = self._free_from(_line(item_id=asset.id))
        return CatalogueUnit(
            id=asset.id,
            name=asset.name,
            serial_number=asset.serial_number,
            asset_tag=asset.asset_tag,
            barcode=asset.barcode,
            label_code=asset.label_code,
            image_url=asset.image_url,
            free=free,
            free_from=free_from,
            price=self._amount(asset.id, None),
        )

    def model(self, model: str, units: list[EquipmentAssetDTO]) -> CatalogueEntry:
        free = self._free_of(model)
        free_from = None if free else self._free_from(_line(model=model))
        return CatalogueEntry(
            kind='model',
            name=model,
            model=model,
            category_ids=_categories_of(units),
            image_url=_picture(units),
            total=len(units),
            free=free,
            free_from=free_from,
            price=self._amount(None, model),
            units=[self._unit(unit, free, free_from) for unit in units],
        )

    def single(self, asset: EquipmentAssetDTO) -> CatalogueEntry:
        """A unit without a model: nothing stands in for it."""
        line = _line(item_id=asset.id)
        free = check_line(self._world_of([line]), line, self.starts_at, self.ends_at).ok
        free_from = None if free else self._free_from(line)
        unit = self._unit(asset, int(free), free_from)
        return CatalogueEntry(
            kind='unit',
            name=asset.name,
            category_ids=_categories_of([asset]),
            image_url=asset.image_url,
            total=1,
            free=int(free),
            free_from=unit.free_from,
            price=unit.price,
            units=[unit],
        )

    def kit(self, kit: RentalKit) -> CatalogueEntry:
        lines = [
            _line(item_id=member.item_id, model=member.model, quantity=member.quantity)
            for member in kit.members
        ]
        total, free = self._kits_free(lines)
        window = None
        if total and not free:
            window = nearest_window_for_lines(
                self._world_of(lines),
                lines,
                self.starts_at,
                self.ends_at,
                last_start=self._last_start,
            )
        return CatalogueEntry(
            kind='kit',
            name=kit.name,
            kit_id=kit.id,
            code=kit.code,
            summary=_kits.summary_of(kit, self.fleet.named),
            category_ids=[],
            image_url=_picture(
                [asset for line in lines for asset in self._assets_of(line)]
            ),
            total=total,
            free=free,
            free_from=window.starts_at if window is not None else None,
            price=sum_of_priced(
                [
                    self._amount(line.item_id, line.model, line.quantity)
                    for line in lines
                ]
            ),
            units=[],
        )

    def _assets_of(self, line: BookingLineIn) -> list[EquipmentAssetDTO]:
        if line.item_id is None:
            return self.fleet.by_model.get(line.model, [])
        asset = self.fleet.by_id.get(line.item_id)
        return [asset] if asset is not None else []

    def _kits_free(self, lines: list[BookingLineIn]) -> tuple[int, int]:
        """How many whole kits the fleet can form, and how many of them are free."""
        if not lines or not all(self._assets_of(line) for line in lines):
            return 0, 0
        if any(line.item_id is not None for line in lines):
            checks = checks_for_lines(
                self._world_of(lines),
                lines,
                self.starts_at,
                self.ends_at,
                without_way_out=range(len(lines)),
            )
            return 1, int(all(check.ok for check in checks))
        needs: Counter[str] = Counter()
        for line in lines:
            needs[line.model or ''] += line.quantity
        total = min(len(self.fleet.by_model[model]) // n for model, n in needs.items())
        free = min(self._free_of(model) // n for model, n in needs.items())
        return total, free


def _categories_of(units: list[EquipmentAssetDTO]) -> list[UUID]:
    return sorted({unit.category_id for unit in units if unit.category_id is not None})


def _picture(units: list[EquipmentAssetDTO]) -> str | None:
    return next((unit.image_url for unit in units if unit.image_url), None)


async def build_catalogue(
    db: AsyncSession, org_id: UUID, starts_at: datetime, ends_at: datetime
) -> CatalogueResponse:
    if ends_at <= starts_at:
        raise ServiceRejectionError('rental_window_order')
    fleet = await load_fleet(db, org_id)
    # As far as the search for the next free time reaches.
    world = await load_world(
        db,
        org_id,
        starts_at,
        ends_at + timedelta(days=NEAREST_HORIZON_DAYS),
        fleet=fleet,
        cover_bookings=True,
    )
    prices = await load_price_list(db, org_id)
    shelf = _Shelf(world, fleet, prices, starts_at, ends_at)
    entries: list[CatalogueEntry] = []
    for model, units in fleet.by_model.items():
        if model:
            entries.append(shelf.model(model, units))
        else:
            entries.extend(shelf.single(unit) for unit in units)
    entries.extend(shelf.kit(kit) for kit in await _kits.all_kits(db, org_id))
    categories = {
        asset.category_id: CategoryOption(
            id=asset.category_id,
            code=asset.category_code,
            name=asset.category_name or '',
        )
        for asset in fleet.assets
        if asset.category_id is not None
    }
    return CatalogueResponse(
        currency=await currency_of(db, org_id) if prices else None,
        categories=sorted(categories.values(), key=lambda category: category.name),
        entries=entries,
    )
