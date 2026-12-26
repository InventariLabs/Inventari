"""What is free when — the one answer every screen and every check reads.

Busy time of an asset is the window of every booking unit it is named in
(starting earlier when it was handed out early, and widened by its buffer),
plus its blocks and any hand-out the equipment module made outside a booking.
Availability of a model is its units that are not retired, minus the busy
ones, minus what other model bookings still hold as a count (a model line is a
promise of *some* unit until pickup resolves it).

Everything here is pure over one loaded ``World``: the write path loads it
inside the transaction that holds the locks, checks, and writes; the check
endpoint loads the same world and writes nothing.
"""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Container, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.module_sdk import ServiceRejectionError
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO, equipment_api

from .models import (
    RentalBlock,
    RentalBooking,
    RentalBookingLine,
    RentalBookingUnit,
    RentalBufferRule,
)
from .schemas import (
    BookingLineIn,
    CalendarAnyUnit,
    CalendarBar,
    CalendarGroup,
    CalendarResponse,
    CalendarUnit,
    ConflictDetail,
    LineCheck,
    WindowSuggestion,
)

ACTIVE_STATUSES = ('RESERVED', 'PICKED_UP')
#: Holds the register's own status puts on a unit: nobody has said when they end.
REGISTER_HOLDS = ('maintenance', 'out_of_use')
#: How far the sheet may look for a free window of the same length.
NEAREST_HORIZON_DAYS = 60


@dataclass
class Slot:
    """One busy stretch on one asset, and what put it there.

    ``open_ended`` marks a loan that should have come back and has not: it
    holds the asset until the return is recorded, so no future window can
    promise that unit, while the calendar draws the hold only up to now.
    """

    kind: str
    starts_at: datetime
    ends_at: datetime
    label: str = ''
    reason: str | None = None
    booking_id: UUID | None = None
    open_ended: bool = False
    #: When the hold this stretch belongs to really began, if it began before
    #: the stretch: a late loan's overdue part starts at the due date, while
    #: the unit has been out since the hand-out.
    held_from: datetime | None = None

    def covers(self, starts_at: datetime, ends_at: datetime) -> bool:
        """Whether this hold overlaps ``[starts_at, ends_at)``."""
        end = datetime.max.replace(tzinfo=UTC) if self.open_ended else self.ends_at
        return self.starts_at < ends_at and starts_at < end


@dataclass
class PoolResult:
    units: list[EquipmentAssetDTO]
    busy: list[tuple[EquipmentAssetDTO, list[Slot]]]
    waiting: list[tuple[RentalBooking, RentalBookingLine]]
    free: int


@dataclass
class StoredBooking:
    """The booking a request decides on, as it was stored before the request.

    A hand-out, a return or an extension writes the booking's new holds into
    the world before asking whether the promises still get their units. What
    was true before is the world with this booking's own slots and promise
    counts put back: every other booking's are the same in both pictures.
    """

    booking_id: UUID
    slots: dict[UUID, list[Slot]]
    unresolved: dict[UUID, int]


def keep_stored(world: World, booking: RentalBooking) -> None:
    """Record the booking as stored, before the request writes into the world."""
    if world.stored is not None and world.stored.booking_id == booking.id:
        return
    world.stored = StoredBooking(
        booking_id=booking.id,
        slots={
            item_id: [slot for slot in slots if slot.booking_id == booking.id]
            for item_id, slots in world.slots_by_item.items()
        },
        unresolved={line.id: line.unresolved_count for line in booking.lines},
    )


@dataclass
class World:
    organization_id: UUID
    starts_at: datetime
    ends_at: datetime
    now: datetime
    assets: list[EquipmentAssetDTO] = field(default_factory=list)
    assets_by_id: dict[UUID, EquipmentAssetDTO] = field(default_factory=dict)
    assets_by_model: dict[str | None, list[EquipmentAssetDTO]] = field(
        default_factory=dict
    )
    buffers: list[RentalBufferRule] = field(default_factory=list)
    bookings: list[RentalBooking] = field(default_factory=list)
    blocks: list[RentalBlock] = field(default_factory=list)
    slots_by_item: dict[UUID, list[Slot]] = field(default_factory=dict)
    stored: StoredBooking | None = None

    def buffer_for(self, asset: EquipmentAssetDTO) -> tuple[int, int]:
        """The buffer an asset gets: its model's rule, else its category's."""
        if asset.model:
            for rule in self.buffers:
                if rule.model == asset.model:
                    return rule.hours_before, rule.hours_after
        if asset.category_id:
            for rule in self.buffers:
                if rule.category_id == asset.category_id:
                    return rule.hours_before, rule.hours_after
        return 0, 0

    def buffer_for_model(self, model: str) -> tuple[int, int]:
        """The buffer a model booking gets: its model's rule, else its units' categories.

        A model line promises *some* unit of the model, so until pickup it can
        land on any of them. Where no model rule names the model, the widest
        category rule among its units answers for the whole promise; a rule
        read only for model rows would let a category buffer go unapplied.
        """
        for rule in self.buffers:
            if rule.model == model:
                return rule.hours_before, rule.hours_after
        category_ids = {
            unit.category_id
            for unit in self.assets_by_model.get(model, [])
            if unit.category_id is not None
        }
        before = after = 0
        matched = False
        for rule in self.buffers:
            if rule.category_id in category_ids:
                matched = True
                before = max(before, rule.hours_before)
                after = max(after, rule.hours_after)
        return (before, after) if matched else (0, 0)


def _overlaps(
    a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime
) -> bool:
    return a_start < b_end and b_start < a_end


@dataclass
class Fleet:
    """The organization's units, read once per request and indexed here only.

    ``assets``, ``by_id`` and ``by_model`` are the bookable units: what a
    booking may name, what a lock key is built from and what availability
    counts. A unit that is retired or has no stock left is out of them unless
    somebody still holds it, the register's own rule. ``named`` carries every
    unit, those included, for the names a stored booking or block still shows.
    """

    assets: list[EquipmentAssetDTO]
    by_id: dict[UUID, EquipmentAssetDTO]
    by_model: dict[str | None, list[EquipmentAssetDTO]]
    named: dict[UUID, EquipmentAssetDTO]

    @classmethod
    def of(
        cls,
        assets: list[EquipmentAssetDTO],
        named: dict[UUID, EquipmentAssetDTO] | None = None,
    ) -> Fleet:
        by_model: dict[str | None, list[EquipmentAssetDTO]] = {}
        for asset in assets:
            by_model.setdefault(asset.model, []).append(asset)
        for model_assets in by_model.values():
            model_assets.sort(key=lambda asset: asset.name)
        by_id = {asset.id: asset for asset in assets}
        return cls(
            assets=assets,
            by_id=by_id,
            by_model=by_model,
            named=named if named is not None else by_id,
        )


async def load_fleet(db: AsyncSession, org_id: UUID) -> Fleet:
    """Every unit of the organization, from one read of the register."""
    everything = await equipment_api.list_bookable_assets_async(
        db, org_id, include_retired=True
    )
    bookable = [
        asset
        for asset in everything
        if (asset.status != 'RETIRED' and asset.in_stock)
        or asset.assignment_id is not None
    ]
    return Fleet.of(bookable, {asset.id: asset for asset in everything})


def not_bookable(fleet: Fleet, item_id: UUID) -> ServiceRejectionError:
    """The refusal of a unit a booking may not name, with why it may not."""
    asset = fleet.named.get(item_id)
    if asset is not None and not asset.in_stock:
        return ServiceRejectionError('rental_asset_gone')
    return ServiceRejectionError('rental_asset_not_bookable')


async def load_world(
    db: AsyncSession,
    org_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    fleet: Fleet | None = None,
    include_returned: bool = True,
    cover_bookings: bool = False,
) -> World:
    """Load every busy interval that can touch ``[starts_at, ends_at)``.

    ``fleet`` is the register as the caller already read it; a write reads it
    once, before its locks, and judges with the same units it locked.
    ``cover_bookings`` widens what is loaded to the whole window of every
    active booking the asked window touches. A model line promises *some*
    unit for its whole window, so a stretch on one day can take the unit that
    booking needs on another; the pool must see the other busy stretches of
    that booking's window to answer it.
    """
    now = datetime.now(UTC)
    fleet = fleet if fleet is not None else await load_fleet(db, org_id)
    buffers = list(
        (
            await db.execute(
                select(RentalBufferRule).where(
                    RentalBufferRule.organization_id == org_id
                )
            )
        )
        .scalars()
        .all()
    )
    max_buffer = max(
        (max(rule.hours_before, rule.hours_after) for rule in buffers),
        default=0,
    )
    pad = timedelta(hours=max_buffer + 1)
    # ``RentalBooking.held_from`` in SQL: LEAST skips a hand-out not yet made.
    held_from = func.least(RentalBooking.starts_at, RentalBooking.picked_up_at)
    load_start, load_end = starts_at, ends_at
    if cover_bookings:
        span = (
            await db.execute(
                select(
                    func.min(held_from),
                    func.max(RentalBooking.ends_at),
                ).where(
                    RentalBooking.organization_id == org_id,
                    RentalBooking.status.in_(ACTIVE_STATUSES),
                    held_from < ends_at + pad,
                    RentalBooking.ends_at > starts_at - pad,
                )
            )
        ).one()
        if span[0] is not None:
            load_start = min(load_start, span[0])
            load_end = max(load_end, span[1])
        load_start, load_end = await _span_of_linked_promises(
            db, org_id, load_start, load_end, pad
        )

    world = World(
        organization_id=org_id,
        starts_at=starts_at,
        ends_at=ends_at,
        now=now,
        assets=fleet.assets,
        assets_by_id=fleet.by_id,
        assets_by_model=fleet.by_model,
        buffers=buffers,
    )

    statuses = list(ACTIVE_STATUSES)
    if include_returned:
        statuses.append('RETURNED')
    bookings = list(
        (
            await db.execute(
                select(RentalBooking)
                .options(
                    selectinload(RentalBooking.lines).selectinload(
                        RentalBookingLine.units
                    ),
                    selectinload(RentalBooking.units),
                )
                .where(
                    RentalBooking.organization_id == org_id,
                    RentalBooking.status.in_(statuses),
                    or_(
                        and_(
                            held_from < load_end + pad,
                            RentalBooking.ends_at > load_start - pad,
                        ),
                        # A loan past its due date is still out, so it holds
                        # its unit for a window that starts after that date.
                        and_(
                            RentalBooking.status == 'PICKED_UP',
                            RentalBooking.ends_at < now,
                        ),
                    ),
                )
                .order_by(RentalBooking.starts_at)
            )
        )
        .unique()
        .scalars()
        .all()
    )
    blocks = list(
        (
            await db.execute(
                select(RentalBlock).where(
                    RentalBlock.organization_id == org_id,
                    RentalBlock.starts_at < load_end + pad,
                    RentalBlock.ends_at > load_start - pad,
                )
            )
        )
        .scalars()
        .all()
    )
    world.bookings = bookings
    world.blocks = blocks

    _add_booking_slots(world, bookings, now)
    _add_block_slots(world, blocks)
    _add_manual_handouts(world, bookings, ends_at, now)
    await _add_maintenance_holds(db, world, now)
    _add_out_of_use_holds(world, now)

    for slots in world.slots_by_item.values():
        slots.sort(key=lambda slot: slot.starts_at)
    return world


#: How many times the loaded span may grow along a chain of promises.
_PROMISE_CHAIN_STEPS = 20


async def _span_of_linked_promises(
    db: AsyncSession,
    org_id: UUID,
    load_start: datetime,
    load_end: datetime,
    pad: timedelta,
) -> tuple[datetime, datetime]:
    """Widen the span until no promise reaching into it reaches out of it.

    Two promises of a model compete for its units whenever their windows
    meet, and a promise that meets one of them is part of the same contest,
    however far along the chain it sits. The schedule that answers a check
    (``model_pool``) has to see the whole chain, so the span grows promise by
    promise until it stops.
    """
    promises = select(RentalBookingLine.id).where(
        RentalBookingLine.booking_id == RentalBooking.id,
        RentalBookingLine.model.is_not(None),
    )
    for _step in range(_PROMISE_CHAIN_STEPS):
        span = (
            await db.execute(
                select(
                    func.min(RentalBooking.starts_at),
                    func.max(RentalBooking.ends_at),
                ).where(
                    RentalBooking.organization_id == org_id,
                    RentalBooking.status == 'RESERVED',
                    promises.exists(),
                    RentalBooking.starts_at < load_end + pad,
                    RentalBooking.ends_at > load_start - pad,
                )
            )
        ).one()
        if span[0] is None or (span[0] >= load_start and span[1] <= load_end):
            break
        load_start, load_end = min(load_start, span[0]), max(load_end, span[1])
    return load_start, load_end


def _booking_kind(booking: RentalBooking, now: datetime) -> str:
    if booking.status == 'RETURNED':
        return 'returned'
    if booking.status == 'PICKED_UP':
        return 'late' if booking.ends_at < now else 'out'
    return 'reserved'


def _add_buffer_slots(
    world: World, booking: RentalBooking, item_id: UUID, asset: EquipmentAssetDTO
) -> None:
    before, after = world.buffer_for(asset)
    if before:
        world.slots_by_item.setdefault(item_id, []).append(
            Slot(
                kind='buffer',
                starts_at=booking.held_from - timedelta(hours=before),
                ends_at=booking.held_from,
                label=booking.borrower_name,
                booking_id=booking.id,
            )
        )
    if after:
        world.slots_by_item.setdefault(item_id, []).append(
            Slot(
                kind='buffer',
                starts_at=booking.ends_at,
                ends_at=booking.ends_at + timedelta(hours=after),
                label=booking.borrower_name,
                booking_id=booking.id,
            )
        )


def _add_booking_slots(
    world: World, bookings: list[RentalBooking], now: datetime
) -> None:
    for booking in bookings:
        active = booking.status in ACTIVE_STATUSES
        kind = _booking_kind(booking, now)
        # A picked-up loan holds its unit until the return is recorded, and
        # the late state is what says so. A reservation holds only its window.
        open_ended = booking.status == 'PICKED_UP' and booking.ends_at < now
        for unit in booking.units:
            held_asset = world.assets_by_id.get(unit.item_id)
            if held_asset is None:
                continue
            if booking.status == 'PICKED_UP' and unit.returned_at is not None:
                # A partly returned booking keeps its status while the rest
                # is out; the unit that came back is free from that moment.
                world.slots_by_item.setdefault(unit.item_id, []).append(
                    Slot(
                        kind='returned',
                        starts_at=booking.held_from,
                        ends_at=unit.returned_at,
                        label=booking.borrower_name,
                        booking_id=booking.id,
                    )
                )
                continue
            if open_ended:
                # The loan up to its due date is drawn as handed out, and the
                # late stretch from there to now as a hold of its own.
                slots = [
                    Slot(
                        kind='out',
                        starts_at=booking.held_from,
                        ends_at=booking.ends_at,
                        label=booking.borrower_name,
                        booking_id=booking.id,
                    ),
                    Slot(
                        kind='late',
                        starts_at=booking.ends_at,
                        ends_at=now,
                        label=booking.borrower_name,
                        booking_id=booking.id,
                        open_ended=True,
                        held_from=booking.held_from,
                    ),
                ]
            else:
                slots = [
                    Slot(
                        kind=kind,
                        starts_at=booking.held_from,
                        ends_at=booking.ends_at,
                        label=booking.borrower_name,
                        booking_id=booking.id,
                    )
                ]
            for slot in slots:
                world.slots_by_item.setdefault(unit.item_id, []).append(slot)
            if active:
                _add_buffer_slots(world, booking, unit.item_id, held_asset)


def add_picked_up_booking(
    world: World, booking: RentalBooking, units: list[RentalBookingUnit]
) -> None:
    """Put a booking being handed out into the world as it will be stored.

    The world is read before the scans are pinned, so the booking still reads
    as a promise waiting for its count while the unit it resolves reads free,
    and an early hand-out still reads as starting with the window. Asking
    another promise about such a world would count one resolution twice and
    miss the time before the window. Here each scan resolves its line, and
    every unit is held from the hand-out on.
    """
    keep_stored(world, booking)
    lines = {line.id: line for line in booking.lines}
    for unit in units:
        line = lines.get(unit.line_id)
        if line is not None:
            line.units.append(unit)
        booking.units.append(unit)
    for item_id, slots in world.slots_by_item.items():
        world.slots_by_item[item_id] = [
            slot for slot in slots if slot.booking_id != booking.id
        ]
    _add_booking_slots(world, [booking], world.now)


def add_extended_booking(
    world: World, booking: RentalBooking, ends_at: datetime
) -> None:
    """Put a booking's longer stay into the world before its tail is judged.

    The world was read with the window the booking is stored with, so its
    units still read free on the days this extension wants. Judging the units
    one at a time would let a pair of them take the units a model promise
    needs for the whole of its own window.
    """
    keep_stored(world, booking)
    if ends_at > world.now:
        # An overdue loan given a later due date is on time again: it holds
        # its units up to that date, not until somebody records them back.
        for item_id, slots in world.slots_by_item.items():
            world.slots_by_item[item_id] = [
                replace(slot, open_ended=False)
                if slot.booking_id == booking.id and slot.open_ended
                else slot
                for slot in slots
            ]
    kind = _booking_kind(booking, world.now)
    for unit in booking.units:
        if unit.returned_at is not None:
            continue
        asset = world.assets_by_id.get(unit.item_id)
        if asset is None:
            continue
        world.slots_by_item.setdefault(unit.item_id, []).append(
            Slot(
                kind=kind,
                starts_at=booking.ends_at,
                ends_at=ends_at,
                label=booking.borrower_name,
                booking_id=booking.id,
            )
        )
        _before, after = world.buffer_for(asset)
        if after:
            world.slots_by_item[unit.item_id].append(
                Slot(
                    kind='buffer',
                    starts_at=ends_at,
                    ends_at=ends_at + timedelta(hours=after),
                    label=booking.borrower_name,
                    booking_id=booking.id,
                )
            )


def add_returned_units(
    world: World, booking: RentalBooking, item_ids: set[UUID]
) -> None:
    """Put the units a return takes back into the world as free from now.

    The world was read with the loan still out, and an overdue one holding
    its units until the return is recorded. What the return then puts on
    them (a service block, a repair) is judged on its own, as a booking
    partly returned reads once it is stored.
    """
    keep_stored(world, booking)
    for item_id in item_ids:
        world.slots_by_item[item_id] = [
            slot
            for slot in world.slots_by_item.get(item_id, [])
            if slot.booking_id != booking.id
        ] + [
            Slot(
                kind='returned',
                starts_at=booking.held_from,
                ends_at=world.now,
                label=booking.borrower_name,
                booking_id=booking.id,
            )
        ]


def _add_block_slots(world: World, blocks: list[RentalBlock]) -> None:
    for block in blocks:
        if block.item_id not in world.assets_by_id:
            continue
        world.slots_by_item.setdefault(block.item_id, []).append(
            Slot(
                kind='block',
                starts_at=block.starts_at,
                ends_at=block.ends_at,
                label=block.reason,
                reason=block.reason,
                booking_id=block.booking_id,
            )
        )


def _add_manual_handouts(
    world: World,
    bookings: list[RentalBooking],
    ends_at: datetime,
    now: datetime,
) -> None:
    """A hand-out the register made outside a booking still holds the asset."""
    # Only the assignment a booking opened *is* that booking's hold. Any
    # other open assignment on the asset — a hand-out made after an early
    # return, or beside a reservation — is a hold of its own and is drawn.
    rental_holds = {
        unit.assignment_id
        for booking in bookings
        if booking.status == 'PICKED_UP'
        for unit in booking.units
        if unit.assignment_id is not None
    }
    for asset in world.assets:
        if asset.assignment_id is None or asset.assignment_id in rental_holds:
            continue
        expected = asset.assignment_expected_return_at
        # An open hand-out past its expected return is still out; it holds
        # the asset until the register records the check-in.
        open_ended = expected is None or expected < now
        ends = expected or ends_at
        world.slots_by_item.setdefault(asset.id, []).append(
            Slot(
                kind='out',
                starts_at=min(asset.assignment_started_at or now, ends),
                ends_at=ends,
                label=asset.holder_name or '',
                reason='manual',
                open_ended=open_ended,
            )
        )


async def _add_maintenance_holds(db: AsyncSession, world: World, now: datetime) -> None:
    """A unit the register holds in maintenance is held from now until it leaves it.

    The register refuses to hand such a unit out, so no window can promise it
    until the repair is closed there. A service block running now is the
    promise of when it is back, and is already a slot of its own; once that
    block has run out with the repair still open, the hold has no end. It is
    a kind of its own, so no screen reads the end of the loaded span as a
    date the unit is back.
    """
    in_repair = [asset.id for asset in world.assets if asset.status == 'MAINTENANCE']
    if not in_repair:
        return
    serviced = set(
        (
            await db.execute(
                select(RentalBlock.item_id).where(
                    RentalBlock.organization_id == world.organization_id,
                    RentalBlock.item_id.in_(in_repair),
                    RentalBlock.starts_at <= now,
                    RentalBlock.ends_at > now,
                )
            )
        )
        .scalars()
        .all()
    )
    for item_id in in_repair:
        if item_id in serviced:
            continue
        world.slots_by_item.setdefault(item_id, []).append(
            Slot(
                kind='maintenance',
                starts_at=now,
                ends_at=max(now, world.ends_at),
                open_ended=True,
            )
        )


def _add_out_of_use_holds(world: World, now: datetime) -> None:
    """A unit that failed its inspection is held from now until it passes one.

    The register refuses to hand it out. A service block says when a repair is
    over, not that the unit passed, so it does not stand in for this hold.
    """
    for asset in world.assets:
        if asset.status != 'OUT_OF_USE':
            continue
        world.slots_by_item.setdefault(asset.id, []).append(
            Slot(
                kind='out_of_use',
                starts_at=now,
                ends_at=max(now, world.ends_at),
                open_ended=True,
            )
        )


def item_conflicts(
    world: World,
    item_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
) -> list[Slot]:
    return [
        slot
        for slot in world.slots_by_item.get(item_id, [])
        if slot.kind != 'returned'
        and not (
            exclude_booking_id is not None and slot.booking_id == exclude_booking_id
        )
        and slot.covers(starts_at, ends_at)
    ]


def item_busy_conflicts(
    world: World,
    item_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
) -> list[Slot]:
    """Conflicts for a booking that also needs its own buffer around the window."""
    asset = world.assets_by_id.get(item_id)
    before, after = world.buffer_for(asset) if asset is not None else (0, 0)
    return item_conflicts(
        world,
        item_id,
        starts_at - timedelta(hours=before),
        ends_at + timedelta(hours=after),
        exclude_booking_id=exclude_booking_id,
    )


#: The end of a hold that lasts until somebody records it over.
_NO_END = datetime.max.replace(tzinfo=UTC)
_NO_START = datetime.min.replace(tzinfo=UTC)

Interval = tuple[datetime, datetime]
#: A window owed one unit, and its rank: an older promise is placed first.
Window = tuple[datetime, datetime, int]


def _slot_holds(slots: list[Slot], left_out: set[UUID]) -> list[Interval]:
    """The stretches these slots keep a unit from carrying a promise in."""
    return [
        (slot.starts_at, _NO_END if slot.open_ended else slot.ends_at)
        for slot in slots
        if slot.kind != 'returned' and slot.booking_id not in left_out
    ]


def _unit_holds(world: World, unit_id: UUID, *excluded: UUID | None) -> list[Interval]:
    """Every stretch a unit cannot carry a promise in, open-ended ones to no end.

    The holds of the ``excluded`` bookings are left out.
    """
    left_out = {booking_id for booking_id in excluded if booking_id is not None}
    return _slot_holds(world.slots_by_item.get(unit_id, []), left_out)


def _stored_unit_holds(
    world: World, stored: StoredBooking, unit_id: UUID, excluded: UUID | None
) -> list[Interval]:
    """A unit's holds with the decided booking's own slots as they were stored.

    An overdue loan's own late stretch ends now here: the request decides
    when its unit comes back, so a promise short only because that loan has
    no end yet is not short for a decision on the same loan.
    """
    current = _unit_holds(world, unit_id, stored.booking_id, excluded)
    if excluded == stored.booking_id:
        return current
    return current + [
        (slot.starts_at, slot.ends_at)
        for slot in stored.slots.get(unit_id, [])
        if slot.kind != 'returned'
    ]


#: Which copy of which line of which booking a promised window is: the
#: booking's age first, so an older promise ranks before a younger one.
PromiseKey = tuple[datetime, str, str, int]


def _promised_windows(
    world: World,
    model: str | None,
    exclude_booking_id: UUID | None,
    stored: StoredBooking | None = None,
) -> list[tuple[datetime, datetime, PromiseKey]]:
    """One window per unit the model's bookings still wait for, buffer included.

    With ``stored``, the decided booking's lines wait for the count they
    waited for before the request.
    """
    before, after = world.buffer_for_model(model or '')
    windows: list[tuple[datetime, datetime, PromiseKey]] = []
    for booking in world.bookings:
        if booking.id == exclude_booking_id or booking.status not in ACTIVE_STATUSES:
            continue
        start = booking.starts_at - timedelta(hours=before)
        end = booking.ends_at + timedelta(hours=after)
        age = booking.created_at or _NO_START
        for line in booking.lines:
            if line.model != model:
                continue
            count = line.unresolved_count
            if stored is not None and booking.id == stored.booking_id:
                count = stored.unresolved.get(line.id, count)
            for copy in range(count):
                windows.append((start, end, (age, str(booking.id), str(line.id), copy)))
    return windows


@dataclass
class _Holds:
    """One unit's holds, merged into disjoint stretches sorted by start."""

    starts: list[datetime]
    ends: list[datetime]

    @classmethod
    def of(cls, holds: list[Interval]) -> _Holds:
        starts: list[datetime] = []
        ends: list[datetime] = []
        for start, end in sorted(holds):
            if ends and start <= ends[-1]:
                ends[-1] = max(ends[-1], end)
                continue
            starts.append(start)
            ends.append(end)
        return cls(starts, ends)

    def next_after(self, start: datetime) -> datetime:
        """Where the first hold still running at ``start`` or after it begins."""
        index = bisect_right(self.ends, start)
        return self.starts[index] if index < len(self.starts) else _NO_END


def _short_windows(
    unit_ids: list[UUID], holds: dict[UUID, _Holds], windows: list[Window]
) -> set[int]:
    """The ranks of the windows a schedule finds no unit for.

    Windows are placed earliest first, each on the free unit whose next hold
    comes soonest, so the units free for long stretches stay for the long
    windows. A window with no free unit is skipped and leaves the schedule
    as it was. A window always starts at or after the ones placed before it,
    so a unit is free of them once the last of them has ended.
    """
    busy_until = dict.fromkeys(unit_ids, _NO_START)
    short: set[int] = set()
    for start, end, rank in sorted(windows, key=lambda window: (window[0], window[2])):
        chosen: UUID | None = None
        chosen_next = _NO_END
        for unit_id in unit_ids:
            if busy_until[unit_id] > start:
                continue
            next_hold = holds[unit_id].next_after(start)
            if next_hold < end:
                continue
            if chosen is None or next_hold < chosen_next:
                chosen, chosen_next = unit_id, next_hold
        if chosen is None:
            short.add(rank)
        else:
            busy_until[chosen] = end
    return short


def _linked(promises: list[Window], seeds: list[Interval]) -> list[Window]:
    """The promises a chain of overlapping windows links to any of ``seeds``.

    Promises that never meet the new stretches, directly or through one
    another, keep whatever schedule they had: no unit they need is asked for
    at the same time. Sorted by start, a window joins the chain before it
    when it starts before the latest end seen so far.
    """
    entries: list[tuple[datetime, datetime, Window | None]] = [
        (promise[0], promise[1], promise) for promise in promises
    ] + [(start, end, None) for start, end in seeds]
    entries.sort(key=lambda entry: entry[0])
    linked: list[Window] = []
    chain: list[Window] = []
    chain_end = _NO_START
    seeded = False
    for start, end, promise in entries:
        if start >= chain_end:
            if seeded:
                linked.extend(chain)
            chain, seeded = [], False
        chain_end = max(chain_end, end)
        if promise is None:
            seeded = True
        else:
            chain.append(promise)
    if seeded:
        linked.extend(chain)
    return linked


def _owed_beyond_free_grows(
    base: dict[UUID, _Holds],
    holds: dict[UUID, _Holds],
    promised: tuple[list[Window], list[Window]],
    windows: Sequence[Interval],
) -> bool:
    """Whether some moment owes more units than are free, and more than before.

    A promise a schedule has no unit for still counts here for every moment
    of its window: a repair or a late loan left it short on one day, and the
    days it can still be served keep their unit for it. A moment already
    owing too much before the request only refuses it if the request adds to
    that moment. ``promised`` is what is owed with the request and without it.
    """
    # (moment, change to the shortage with the request, change without it)
    events: list[tuple[datetime, int, int]] = []
    promised_after, promised_before = promised
    for start, end, _rank in promised_after:
        events += [(start, 1, 0), (end, -1, 0)]
    for start, end, _rank in promised_before:
        events += [(start, 0, 1), (end, 0, -1)]
    for start, end in windows:
        events += [(start, 1, 0), (end, -1, 0)]
    for changed, column in ((holds, 1), (base, 2)):
        for unit_holds in changed.values():
            for start, end in zip(unit_holds.starts, unit_holds.ends, strict=True):
                if column == 1:
                    events += [(start, 1, 0), (end, -1, 0)]
                else:
                    events += [(start, 0, 1), (end, 0, -1)]
    events.sort(key=lambda event: event[0])
    shortage = before = -len(holds)
    for index, (moment, change, change_before) in enumerate(events):
        shortage += change
        before += change_before
        if index + 1 < len(events) and events[index + 1][0] == moment:
            continue
        if shortage > max(0, before):
            return True
    return False


class _Plan:
    """The model's promises scheduled once, to ask many requests against.

    The schedule as it stood before the request decides which promises
    already have a unit. A request is let through when every one of them
    keeps a unit and the request gets one too; a promise already left short
    (by a repair or a late loan) cannot be made shorter by it, and it still
    holds a unit on the days it can be served.

    ``judged`` is the booking a hand-out, an extension or a return is
    deciding on. Those write its new holds into the world before asking, and
    keep the booking as it was stored (``keep_stored``): the schedule before
    the request is read with that booking's stored holds and its promise
    ranked by age, so a promise that was short only behind it stays short.
    A check that names a booking without writing anything reads the schedule
    without any of that booking's holds.
    """

    def __init__(
        self,
        world: World,
        model: str | None,
        exclude_booking_id: UUID | None,
        judged: UUID | None = None,
    ) -> None:
        self.unit_ids = [unit.id for unit in world.assets_by_model.get(model, [])]
        self.raw = {
            unit_id: _unit_holds(world, unit_id, exclude_booking_id)
            for unit_id in self.unit_ids
        }
        self.holds = {
            unit_id: _Holds.of(self.raw[unit_id]) for unit_id in self.unit_ids
        }
        now_owed = _promised_windows(world, model, exclude_booking_id)
        stored = world.stored
        if judged is not None and stored is not None and stored.booking_id == judged:
            before_owed = _promised_windows(world, model, exclude_booking_id, stored)
            self.before = {
                unit_id: _Holds.of(
                    _stored_unit_holds(world, stored, unit_id, exclude_booking_id)
                )
                for unit_id in self.unit_ids
            }
        else:
            before_owed = now_owed
            self.before = (
                self.holds
                if judged is None
                else {
                    unit_id: _Holds.of(
                        _unit_holds(world, unit_id, exclude_booking_id, judged)
                    )
                    for unit_id in self.unit_ids
                }
            )
        # A request only takes promises away (a hand-out resolves its own),
        # so every promise owed now was owed before and keeps its rank.
        ranks = {
            key: rank
            for rank, key in enumerate(sorted(key for _s, _e, key in before_owed))
        }
        self.promised_before = [
            (start, end, ranks[key]) for start, end, key in before_owed
        ]
        self.promised = [(start, end, ranks[key]) for start, end, key in now_owed]
        self.first_new = len(ranks)
        short = _short_windows(self.unit_ids, self.before, self.promised_before)
        self.kept = [window for window in self.promised if window[2] not in short]
        self.any_short = bool(short)

    def fits(
        self,
        windows: Sequence[Interval] = (),
        unit_holds: dict[UUID, list[Interval]] | None = None,
    ) -> bool:
        """Whether ``windows`` of some unit and ``unit_holds`` on named units fit."""
        unit_holds = unit_holds or {}
        holds = dict(self.holds)
        for unit_id, stretches in unit_holds.items():
            if unit_id in holds:
                holds[unit_id] = _Holds.of(self.raw[unit_id] + stretches)
        seeds = list(windows) + [
            stretch for stretches in unit_holds.values() for stretch in stretches
        ]
        if not seeds:
            return True
        new = [
            (start, end, self.first_new + index)
            for index, (start, end) in enumerate(windows)
        ]
        if _short_windows(self.unit_ids, holds, _linked(self.kept, seeds) + new):
            return False
        if not self.any_short:
            return True
        return not _owed_beyond_free_grows(
            self.before, holds, (self.promised, self.promised_before), windows
        )


def promises_hold(
    world: World,
    model: str | None,
    *,
    windows: Sequence[Interval] = (),
    unit_holds: dict[UUID, list[Interval]] | None = None,
    exclude_booking_id: UUID | None = None,
    judged: UUID | None = None,
) -> bool:
    """Whether every promise of the model keeps its unit, with these added.

    ``windows`` are new promises of some unit; ``unit_holds`` new stretches
    on named units. See ``_Plan`` for what a promise already short keeps.
    """
    return _Plan(world, model, exclude_booking_id, judged).fits(windows, unit_holds)


def model_pool(
    world: World,
    model: str | None,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    busy_before: int | None = None,
    busy_after: int | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> PoolResult:
    """What a window of this model can promise, buffers included.

    ``busy_before``/``busy_after`` widen the window for the caller's own
    buffer when it differs from the model's (a specific unit's category).
    ``taken`` counts units already promised by the caller's own request (a
    sibling model line), and ``pinned_beside`` names the units its sibling
    lines pin. No pool query can see either before the booking exists.

    ``free`` is how many more units a schedule can still give this window
    (``promises_hold``); ``busy`` and ``waiting`` are what the screen names
    as standing in the way.
    """
    model_before, model_after = world.buffer_for_model(model or '')
    before = model_before if busy_before is None else busy_before
    after = model_after if busy_after is None else busy_after
    window_start = starts_at - timedelta(hours=before)
    window_end = ends_at + timedelta(hours=after)
    window = (window_start, window_end)
    units = world.assets_by_model.get(model, [])
    busy: list[tuple[EquipmentAssetDTO, list[Slot]]] = []
    for unit in units:
        conflicts = item_conflicts(
            world,
            unit.id,
            window_start,
            window_end,
            exclude_booking_id=exclude_booking_id,
        )
        if conflicts:
            busy.append((unit, conflicts))
    waiting: list[tuple[RentalBooking, RentalBookingLine]] = []
    for booking in world.bookings:
        if booking.id == exclude_booking_id:
            continue
        if booking.status not in ACTIVE_STATUSES:
            continue
        for line in booking.lines:
            if line.model != model or line.unresolved_count <= 0:
                continue
            if _overlaps(
                booking.starts_at - timedelta(hours=model_before),
                booking.ends_at + timedelta(hours=model_after),
                window_start,
                window_end,
            ):
                waiting.append((booking, line))
    # The units the request pins beside this line, and the ones the excluded
    # booking pins on its other lines, are committed for the whole window.
    committed = set(pinned_beside)
    if exclude_booking_id is not None:
        excluded = next(
            (booking for booking in world.bookings if booking.id == exclude_booking_id),
            None,
        )
        if excluded is not None:
            committed.update(
                unit.item_id for unit in excluded.units if unit.returned_at is None
            )
    unit_holds = {unit.id: [window] for unit in units if unit.id in committed}
    plan = _Plan(world, model, exclude_booking_id)
    free = 0
    for count in range(1, len(units) + 1):
        if not plan.fits([window] * (taken + count), unit_holds):
            break
        free = count
    return PoolResult(
        units=units,
        busy=busy,
        waiting=waiting,
        free=free,
    )


@dataclass
class DisplacedBooking:
    """A booking a new busy stretch would take the asset from.

    ``unit`` is the specific unit the booking pinned; ``None`` means the
    booking is a model-line promise that would be left one unit short.
    """

    booking: RentalBooking
    unit: RentalBookingUnit | None
    line: RentalBookingLine | None


def displaced_bookings(
    world: World,
    item_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> list[DisplacedBooking]:
    """Bookings that this busy stretch on one asset would break.

    ``taken`` and ``pinned_beside`` are what the same request takes beside this
    unit (see ``model_pool``). A booking that names the unit is broken when the
    stretch meets its hold: its window, its buffers, the time since an early
    hand-out, and everything from the due date on while it is overdue.
    """
    asset = world.assets_by_id.get(item_id)
    if asset is None:
        return []
    model_before, model_after = world.buffer_for_model(asset.model or '')
    displaced: list[DisplacedBooking] = []
    reached: list[DisplacedBooking] = []
    for booking in world.bookings:
        if booking.id == exclude_booking_id:
            continue
        if booking.status not in ACTIVE_STATUSES:
            continue
        pinned = next((unit for unit in booking.units if unit.item_id == item_id), None)
        if pinned is not None:
            if any(
                slot.booking_id == booking.id
                for slot in item_conflicts(world, item_id, starts_at, ends_at)
            ):
                line = next(
                    (line for line in booking.lines if line.id == pinned.line_id),
                    None,
                )
                displaced.append(DisplacedBooking(booking, pinned, line))
            continue
        if asset.model is None:
            continue
        lines = [
            line
            for line in booking.lines
            if line.model == asset.model and line.unresolved_count > 0
        ]
        if lines and _overlaps(
            booking.starts_at - timedelta(hours=model_before),
            booking.ends_at + timedelta(hours=model_after),
            starts_at,
            ends_at,
        ):
            reached.append(DisplacedBooking(booking, None, lines[0]))
    if reached and not _promises_survive(
        world,
        asset,
        (starts_at, ends_at),
        taken=taken,
        pinned_beside=pinned_beside,
        judged=exclude_booking_id,
    ):
        displaced.extend(reached)
    return displaced


def _promises_survive(
    world: World,
    asset: EquipmentAssetDTO,
    stretch: Interval,
    *,
    taken: int,
    pinned_beside: frozenset[UUID],
    judged: UUID | None,
) -> bool:
    """Whether the model's promises still get their units with ``stretch`` taken.

    The world as it stands counts in full, the caller's own booking included:
    an extension or a hand-out already put its new holds into it, and the
    stretch is judged on top of them. ``judged`` is that booking (see
    ``_Plan``).
    """
    unit_holds = {asset.id: [stretch]}
    for unit_id in pinned_beside:
        unit_holds.setdefault(unit_id, []).append(stretch)
    return promises_hold(
        world,
        asset.model,
        windows=[stretch] * taken,
        unit_holds=unit_holds,
        judged=judged,
    )


def promise_conflicts(
    world: World,
    item_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> list[DisplacedBooking]:
    """Model-line promises this busy stretch on one asset would leave short.

    A promise is judged over its own window, not over the stretch: taking a
    unit for one day breaks a week's booking if it was the last unit free for
    the whole week.
    """
    return [
        displaced
        for displaced in displaced_bookings(
            world,
            item_id,
            starts_at,
            ends_at,
            exclude_booking_id=exclude_booking_id,
            taken=taken,
            pinned_beside=pinned_beside,
        )
        if displaced.unit is None
    ]


def item_promise_conflicts(
    world: World,
    item_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> list[DisplacedBooking]:
    """Promises a booking of this unit for this window would leave short.

    The unit is held for its buffer on both sides of the window as well as the
    window itself, so a stretch that reaches a promised unit only through that
    buffer still takes it. Blocks carry no buffer and the extension adds its
    after-buffer itself, which is why the widening lives here rather than in
    ``displaced_bookings``.
    """
    asset = world.assets_by_id.get(item_id)
    before, after = world.buffer_for(asset) if asset is not None else (0, 0)
    return promise_conflicts(
        world,
        item_id,
        starts_at - timedelta(hours=before),
        ends_at + timedelta(hours=after),
        exclude_booking_id=exclude_booking_id,
        taken=taken,
        pinned_beside=pinned_beside,
    )


def slot_detail(slot: Slot, asset: EquipmentAssetDTO | None = None) -> ConflictDetail:
    """A busy stretch as a conflict; a repair with no end carries no end."""
    return ConflictDetail(
        item_id=asset.id if asset is not None else None,
        item_name=asset.name if asset is not None else None,
        item_serial_number=asset.serial_number if asset is not None else None,
        kind=slot.kind,
        label=slot.label,
        starts_at=slot.starts_at,
        ends_at=None if slot.kind in REGISTER_HOLDS else slot.ends_at,
        booking_id=slot.booking_id,
        reason=slot.reason,
        # A slot starts when the unit really left: the booked window when
        # nobody came early, the hand-out when they did. A late loan's
        # overdue stretch starts at the due date, but the hold began at the
        # hand-out. An open-ended loan has no end until the return is
        # recorded.
        held_from=slot.held_from or slot.starts_at,
        held_until=None if slot.open_ended else slot.ends_at,
    )


def check_line(
    world: World,
    line: BookingLineIn,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> LineCheck:
    """Whether one line fits the window, what is in the way, and the way out.

    ``taken`` and ``pinned_beside`` are what the request's sibling lines take
    of the same model, which only the caller that sees all lines knows (see
    ``model_pool``). A unit line needs them too: the unit it pins may be the
    one a promise has no room left for once the siblings are pinned beside
    it.
    """
    conflicts: list[ConflictDetail] = []
    if line.item_id is not None:
        asset = world.assets_by_id.get(line.item_id)
        label = asset.name if asset is not None else ''
        if asset is None:
            conflicts.append(
                ConflictDetail(kind='missing', label=label or str(line.item_id))
            )
            return LineCheck(
                index=0,
                ok=False,
                label=label,
                requested=1,
                available=0,
                conflicts=conflicts,
            )
        own = item_busy_conflicts(
            world,
            asset.id,
            starts_at,
            ends_at,
            exclude_booking_id=exclude_booking_id,
        )
        conflicts.extend(slot_detail(slot, asset) for slot in own)
        # The unit may be idle and still be the one a model line is counting
        # on for a window that reaches past this booking, buffer included.
        for displaced in item_promise_conflicts(
            world,
            asset.id,
            starts_at,
            ends_at,
            exclude_booking_id=exclude_booking_id,
            taken=taken,
            pinned_beside=pinned_beside,
        ):
            promised = displaced.booking
            conflicts.append(
                ConflictDetail(
                    item_id=asset.id,
                    item_name=asset.name,
                    item_serial_number=asset.serial_number,
                    kind='model_booking',
                    label=promised.borrower_name,
                    starts_at=promised.starts_at,
                    ends_at=promised.ends_at,
                    booking_id=promised.id,
                    reason=(
                        str(displaced.line.unresolved_count)
                        if displaced.line is not None
                        else None
                    ),
                )
            )
        ok = not conflicts
        return LineCheck(
            index=0,
            ok=ok,
            label=label,
            requested=1,
            available=1 if ok else 0,
            conflicts=conflicts,
            max_quantity=1 if ok else 0,
        )

    model = line.model
    label = f'{model} ×{line.quantity}'
    pool = model_pool(
        world,
        model,
        starts_at,
        ends_at,
        exclude_booking_id=exclude_booking_id,
        taken=taken,
        pinned_beside=pinned_beside,
    )
    for unit, slots in pool.busy:
        for slot in slots:
            conflicts.append(slot_detail(slot, unit))
    for booking, waiting_line in pool.waiting:
        conflicts.append(
            ConflictDetail(
                kind='model_booking',
                label=booking.borrower_name,
                starts_at=booking.starts_at,
                ends_at=booking.ends_at,
                booking_id=booking.id,
                reason=str(waiting_line.unresolved_count),
            )
        )
    if not pool.units:
        conflicts.append(ConflictDetail(kind='no_units', label=model or ''))
    ok = pool.free >= line.quantity
    return LineCheck(
        index=0,
        ok=ok,
        label=label,
        requested=line.quantity,
        available=pool.free,
        conflicts=conflicts if not ok else [],
        max_quantity=pool.free,
    )


def attach_way_out(
    world: World,
    check: LineCheck,
    line: BookingLineIn,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> LineCheck:
    """Fill the two ways out of a line that does not fit."""
    if check.ok:
        return check
    check.nearest_window = nearest_window(
        world,
        line,
        starts_at,
        ends_at,
        exclude_booking_id=exclude_booking_id,
        taken=taken,
        pinned_beside=pinned_beside,
    )
    return check


def nearest_window(
    world: World,
    line: BookingLineIn,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    taken: int = 0,
    pinned_beside: frozenset[UUID] = frozenset(),
) -> WindowSuggestion | None:
    """The nearest window of the same length in which the line fits.

    Windows start on the hour after the asked start. Sliding later, a window
    can only start to fit where something it overlaps has ended, so only
    those starts are tried, each first against the schedule alone and then
    as the line check itself.
    """
    duration = ends_at - starts_at
    horizon = min(
        world.ends_at - duration,
        starts_at + timedelta(days=NEAREST_HORIZON_DAYS),
    )
    probe = _LineProbe(world, line, exclude_booking_id, taken, pinned_beside)
    for cursor in probe.starts(starts_at, horizon - duration):
        candidate_end = cursor + duration
        if not probe.may_fit(cursor, candidate_end):
            continue
        check = check_line(
            world,
            line,
            cursor,
            candidate_end,
            exclude_booking_id=exclude_booking_id,
            taken=taken,
            pinned_beside=pinned_beside,
        )
        if check.ok:
            return WindowSuggestion(starts_at=cursor, ends_at=candidate_end)
    return None


class _LineProbe:
    """One line asked about many windows, with the model's schedule made once."""

    def __init__(
        self,
        world: World,
        line: BookingLineIn,
        exclude_booking_id: UUID | None,
        taken: int,
        pinned_beside: frozenset[UUID],
    ) -> None:
        self.world = world
        self.line = line
        self.exclude_booking_id = exclude_booking_id
        self.taken = taken
        self.pinned_beside = pinned_beside
        self.asset = (
            world.assets_by_id.get(line.item_id) if line.item_id is not None else None
        )
        self.model = self.asset.model if self.asset is not None else line.model
        if self.asset is not None:
            self.before, self.after = world.buffer_for(self.asset)
            # A unit line is judged against every promise, its own booking's
            # too, as ``displaced_bookings`` judges it.
            self.plan = _Plan(world, self.model, None, exclude_booking_id)
        else:
            self.before, self.after = world.buffer_for_model(self.model or '')
            self.plan = _Plan(world, self.model, exclude_booking_id)
            self.committed = set(pinned_beside)
            excluded = next(
                (
                    booking
                    for booking in world.bookings
                    if booking.id == exclude_booking_id
                ),
                None,
            )
            if excluded is not None:
                self.committed.update(
                    unit.item_id for unit in excluded.units if unit.returned_at is None
                )

    def starts(self, first: datetime, last: datetime) -> list[datetime]:
        """The hourly starts from ``first`` to ``last`` where a hold has just ended."""
        units = list(self.world.assets_by_model.get(self.model, []))
        if self.asset is not None:
            units.append(self.asset)
        ends = {
            slot.ends_at
            for unit in units
            for slot in self.world.slots_by_item.get(unit.id, [])
            if not slot.open_ended
        }
        ends.update(window[1] for window in self.plan.promised)
        hour = timedelta(hours=1)
        starts = {first}
        for end in ends:
            for edge in (end, end + timedelta(hours=self.before)):
                steps = -((first - edge) // hour)
                starts.add(first + max(0, steps) * hour)
        return sorted(start for start in starts if start <= last)[: 24 * 30]

    def may_fit(self, starts_at: datetime, ends_at: datetime) -> bool:
        """What the schedule says of this window, before the full line check."""
        window = (
            starts_at - timedelta(hours=self.before),
            ends_at + timedelta(hours=self.after),
        )
        if self.asset is not None:
            if item_conflicts(
                self.world,
                self.asset.id,
                *window,
                exclude_booking_id=self.exclude_booking_id,
            ):
                return False
            holds = {self.asset.id: [window]}
            for unit_id in self.pinned_beside:
                holds.setdefault(unit_id, []).append(window)
            return self.plan.fits([window] * self.taken, holds)
        unit_ids = set(self.plan.unit_ids)
        holds = {unit_id: [window] for unit_id in self.committed & unit_ids}
        return bool(unit_ids) and self.plan.fits(
            [window] * (self.taken + self.line.quantity), holds
        )


def nearest_window_for_lines(
    world: World,
    lines: list[BookingLineIn],
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
) -> WindowSuggestion | None:
    """The nearest window of the same length in which every line fits.

    A kit is handed out as one set, so its way out is a window where all its
    members are free together, not the first member's own nearest window.
    """
    duration = ends_at - starts_at
    horizon = min(
        world.ends_at - duration,
        starts_at + timedelta(days=NEAREST_HORIZON_DAYS),
    )
    cursor = starts_at
    checks = 0
    while cursor + duration <= horizon and checks < 24 * 30:
        candidate_end = cursor + duration
        world_checks = checks_for_lines(
            world,
            lines,
            cursor,
            candidate_end,
            exclude_booking_id=exclude_booking_id,
            without_way_out=range(len(lines)),
        )
        if all(check.ok for check in world_checks):
            return WindowSuggestion(starts_at=cursor, ends_at=candidate_end)
        cursor += timedelta(hours=1)
        checks += 1
    return None


def checks_for_lines(
    world: World,
    lines: list[BookingLineIn],
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: UUID | None = None,
    without_way_out: Container[int] = (),
) -> list[LineCheck]:
    """One check per line, with the way out of each line that does not fit.

    A line in ``without_way_out`` is only judged: searching for its nearest
    window costs hundreds of checks, and nobody reads the answer.
    """
    # A request's own lines compete for the same units: an asset line pins
    # one, a model line promises its count. Each line is judged against what
    # its siblings leave, not against the whole fleet — a pinned unit line
    # included, since two of them can take both units a promise counts on.
    promised: dict[str, int] = {}
    pinned: dict[str, set[UUID]] = {}
    for line in lines:
        if line.model is not None:
            promised[line.model] = promised.get(line.model, 0) + line.quantity
            continue
        asset = world.assets_by_id.get(line.item_id) if line.item_id else None
        if asset is not None and asset.model:
            pinned.setdefault(asset.model, set()).add(asset.id)
    seen_units: dict[UUID, int] = {}
    for line in lines:
        if line.item_id is not None:
            seen_units[line.item_id] = seen_units.get(line.item_id, 0) + 1
    results: list[LineCheck] = []
    for index, line in enumerate(lines):
        if line.model is not None:
            model = line.model
            taken = promised[model] - line.quantity
        else:
            asset = world.assets_by_id.get(line.item_id) if line.item_id else None
            model = asset.model or '' if asset is not None else ''
            taken = promised.get(model, 0)
        beside = frozenset(pinned.get(model, set()) - {line.item_id})
        check = check_line(
            world,
            line,
            starts_at,
            ends_at,
            exclude_booking_id=exclude_booking_id,
            taken=taken,
            pinned_beside=beside,
        )
        check.index = index
        unit_id = line.item_id
        duplicate = unit_id is not None and seen_units[unit_id] > 1
        if unit_id is not None and duplicate:
            asset = world.assets_by_id.get(unit_id)
            check.ok = False
            check.available = 0
            check.max_quantity = 0
            check.conflicts.append(
                ConflictDetail(
                    item_id=line.item_id,
                    item_name=asset.name if asset is not None else None,
                    item_serial_number=(
                        asset.serial_number if asset is not None else None
                    ),
                    kind='duplicate_unit',
                    label=asset.name if asset is not None else '',
                )
            )
        # No other window helps a unit that stands on two lines.
        if not duplicate and index not in without_way_out:
            attach_way_out(
                world,
                check,
                line,
                starts_at,
                ends_at,
                exclude_booking_id=exclude_booking_id,
                taken=taken,
                pinned_beside=beside,
            )
        results.append(check)
    return results


def _clip(
    starts_at: datetime, ends_at: datetime, world: World
) -> tuple[datetime, datetime] | None:
    start = max(starts_at, world.starts_at)
    end = min(ends_at, world.ends_at)
    if end <= start:
        return None
    return start, end


def _unit_rows(world: World, units: list[EquipmentAssetDTO]) -> list[CalendarUnit]:
    rows: list[CalendarUnit] = []
    for asset in units:
        bars: list[CalendarBar] = []
        for slot in world.slots_by_item.get(asset.id, []):
            # A late loan holds the unit for every future window, but the
            # timeline draws the stretch from its due date to now. A repair
            # with no end in sight is drawn across the whole timeline ahead.
            displayed_end = (
                world.now
                if slot.open_ended and slot.kind not in REGISTER_HOLDS
                else slot.ends_at
            )
            clipped = _clip(slot.starts_at, displayed_end, world)
            if clipped is None or slot.kind == 'buffer':
                continue
            bars.append(
                CalendarBar(
                    kind=slot.kind,
                    label=slot.label,
                    starts_at=clipped[0],
                    ends_at=clipped[1],
                    booking_id=slot.booking_id,
                )
            )
        rows.append(
            CalendarUnit(
                item_id=asset.id,
                name=asset.name,
                serial_number=asset.serial_number,
                asset_tag=asset.asset_tag,
                status=asset.status,
                bars=bars,
            )
        )
    return rows


def _add_any_unit_rows(world: World, groups: dict[str | None, CalendarGroup]) -> None:
    for booking in world.bookings:
        if booking.status not in ACTIVE_STATUSES:
            continue
        clipped = _clip(booking.starts_at, booking.ends_at, world)
        if clipped is None:
            continue
        for line in booking.lines:
            if line.model is None or line.unresolved_count <= 0:
                continue
            group = groups.get(line.model)
            if group is None:
                continue
            group.any_unit.append(
                CalendarAnyUnit(
                    booking_id=booking.id,
                    borrower_name=booking.borrower_name,
                    quantity=line.unresolved_count,
                    starts_at=clipped[0],
                    ends_at=clipped[1],
                    status=booking.status,
                )
            )


def _add_buffer_bars(world: World, groups: dict[str | None, CalendarGroup]) -> None:
    """Buffers are drawn in the row of the booking they belong to."""
    for group in groups.values():
        for unit in group.units:
            for slot in world.slots_by_item.get(unit.item_id, []):
                if slot.kind != 'buffer':
                    continue
                clipped = _clip(slot.starts_at, slot.ends_at, world)
                if clipped is None:
                    continue
                unit.bars.append(
                    CalendarBar(
                        kind='buffer',
                        label='',
                        starts_at=clipped[0],
                        ends_at=clipped[1],
                        booking_id=slot.booking_id,
                    )
                )
            unit.bars.sort(key=lambda bar: bar.starts_at)


def build_calendar(world: World) -> CalendarResponse:
    """Rows grouped by model, with the unresolved model bookings in their own row."""
    moment = (
        world.now if world.starts_at <= world.now < world.ends_at else world.starts_at
    )
    service_ids = {
        item_id
        for item_id, slots in world.slots_by_item.items()
        if any(
            slot.kind in ('block', 'maintenance')
            and slot.covers(moment, moment + timedelta(seconds=1))
            for slot in slots
        )
    }
    groups: dict[str | None, CalendarGroup] = {}
    ordered_models = sorted(
        world.assets_by_model, key=lambda model: (model is None, model or '')
    )
    for model in ordered_models:
        units = world.assets_by_model[model]
        unit_rows = _unit_rows(world, units)
        groups[model] = CalendarGroup(
            model=model,
            total_units=len(units),
            service_units=sum(1 for unit in unit_rows if unit.item_id in service_ids),
            units=unit_rows,
            any_unit=[],
        )

    _add_any_unit_rows(world, groups)
    _add_buffer_bars(world, groups)

    return CalendarResponse(
        starts_at=world.starts_at,
        ends_at=world.ends_at,
        groups=list(groups.values()),
    )


async def organization_today(
    db: AsyncSession, org_id: UUID, now: datetime | None = None
) -> tuple[datetime, datetime]:
    """The organization's current local day, as the two instants that bound it."""
    tz = await core_api.organizations.timezone_async(db, org_id)
    local_now = (now or datetime.now(UTC)).astimezone(tz)
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    return day_start, day_start + timedelta(days=1)


def late_minutes(ends_at: datetime, now: datetime) -> int:
    """How many whole minutes past the promised return the loan is.

    A loan reads at least one minute late from the first second past its
    window, so a short delay is never shown as nothing. The screens and the
    reminder mail turn the count into minutes, hours or days by its size.
    """
    if now <= ends_at:
        return 0
    return max(1, int((now - ends_at).total_seconds() // 60))
