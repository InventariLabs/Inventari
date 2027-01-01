"""Bookings: create, check, hand out, take back, extend, cancel.

Every write that decides on free time takes an advisory lock first, loads the world
inside that lock, checks, and writes in the same transaction: the booking, its lines and
units, and the equipment hand-outs it opens. So two requests for one asset and one
window cannot both pass the check.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta, tzinfo
from typing import get_args
from uuid import UUID

from sqlalchemy import and_, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    PartnerCreateDTO,
    SystemPermission,
    UserContextDTO,
)
from app.core.db_utils import acquire_advisory_lock, paginate_async
from app.core.module_sdk import (
    NotFoundException,
    ServiceRejectionError,
    get_current_lang,
)
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import (
    EquipmentAssetDTO,
    EquipmentReturnDTO,
    equipment_api,
)

from ._availability import (
    ACTIVE_STATUSES,
    DisplacedBooking,
    Fleet,
    Slot,
    World,
    add_extended_booking,
    add_picked_up_booking,
    add_returned_units,
    build_calendar,
    checks_for_lines,
    displaced_bookings,
    item_busy_conflicts,
    item_promise_conflicts,
    late_minutes,
    load_fleet,
    load_world,
    model_pool,
    nearest_window_for_lines,
    not_bookable,
    organization_today,
    slot_detail,
)
from ._blocks import block_schema
from ._charges import (
    charges_schema,
    figures,
    keep_prices,
    load_charge,
    load_charges,
    preview_prices,
    settle_booking,
)
from ._kits import kits_by_ids
from .events import RentalEvent, announce, unit_fields
from .exceptions import RentalConflictError, payload
from .models import (
    RentalBlock,
    RentalBooking,
    RentalBookingLine,
    RentalBookingUnit,
    RentalCharge,
)
from .schemas import (
    BlockedUnit,
    BookingCheckRequest,
    BookingCheckResponse,
    BookingCreate,
    BookingExtension,
    BookingLineIn,
    BookingListRow,
    BookingMoneyEvent,
    BookingReturn,
    BookingReturnUnit,
    BookingSchema,
    BookingsWhen,
    CalendarResponse,
    ConflictDetail,
    ExtendRequest,
    FreeUnit,
    InRepairItem,
    LineCheck,
    LineSchema,
    MoveIn,
    PickupRequest,
    ReturnRequest,
    ServiceConflict,
    TodayItem,
    TodayMoney,
    TodayResponse,
    UnitSchema,
)

JOURNAL_TARGET = AuditTargetType.RENTAL_BOOKING
MONEY_EVENTS = frozenset(get_args(BookingMoneyEvent.model_fields['kind'].annotation))


def _now() -> datetime:
    return datetime.now(UTC)


def _borrower_kind(booking: RentalBooking) -> str:
    if booking.borrower_partner_id is not None:
        return 'partner'
    if booking.borrower_user_id is not None:
        return 'user'
    return 'external'


async def _load_booking(
    db: AsyncSession, org_id: UUID, booking_id: UUID, *, for_update: bool = False
) -> RentalBooking | None:
    stmt = (
        select(RentalBooking)
        .options(
            selectinload(RentalBooking.lines).selectinload(RentalBookingLine.units),
            selectinload(RentalBooking.units),
        )
        .where(
            RentalBooking.id == booking_id,
            RentalBooking.organization_id == org_id,
        )
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update(of=RentalBooking)
    result = await db.execute(stmt)
    return result.unique().scalars().first()


async def find_booking(
    db: AsyncSession, org_id: UUID, booking_id: UUID, *, for_update: bool = False
) -> RentalBooking | None:
    """The booking with its lines and units, for a caller that words its own refusal."""
    return await _load_booking(db, org_id, booking_id, for_update=for_update)


async def require_booking(
    db: AsyncSession, org_id: UUID, booking_id: UUID, *, for_update: bool = False
) -> RentalBooking:
    """The booking, or a 404; ``for_update`` takes its row lock first.

    A write that decides on the status asks for the lock, so it waits for a transition
    in flight and reads the status it left. Every write takes the row lock before any
    advisory lock: the other way round could deadlock.
    """
    booking = await _load_booking(db, org_id, booking_id, for_update=for_update)
    if booking is None:
        raise NotFoundException('rental_booking', get_current_lang())
    return booking


def _asset_name(assets: dict[UUID, EquipmentAssetDTO], item_id: UUID) -> str:
    asset = assets.get(item_id)
    return asset.name if asset is not None else ''


def _booking_summary(
    booking: RentalBooking, assets: dict[UUID, EquipmentAssetDTO]
) -> str:
    parts: list[str] = []
    seen_kits: set[UUID] = set()
    for line in booking.lines:
        if line.kit_id is not None:
            if line.kit_id in seen_kits:
                continue
            seen_kits.add(line.kit_id)
            parts.append(line.kit_name or '—')
            continue
        if line.item_id is not None:
            name = _asset_name(assets, line.item_id)
            parts.append(name or '—')
        else:
            model = line.model or ''
            parts.append(f'{model} ×{line.quantity}' if line.quantity > 1 else model)
    return ', '.join(part for part in parts if part)


def _unit_schema(
    unit: RentalBookingUnit, assets: dict[UUID, EquipmentAssetDTO]
) -> UnitSchema:
    asset = assets.get(unit.item_id)
    return UnitSchema(
        id=unit.id,
        item_id=unit.item_id,
        item_name=asset.name if asset is not None else '',
        model=asset.model if asset is not None else None,
        serial_number=asset.serial_number if asset is not None else None,
        asset_tag=asset.asset_tag if asset is not None else None,
        assignment_id=unit.assignment_id,
        condition=unit.condition,  # type: ignore[arg-type]
        note=unit.return_note,
        returned_at=unit.returned_at,
        is_out=unit.returned_at is None,
    )


def _line_image(
    line: RentalBookingLine, assets: dict[UUID, EquipmentAssetDTO]
) -> str | None:
    """The photo of what the line names: its unit's, or one of the model's."""
    if line.item_id is not None or line.units:
        ids = [line.item_id] if line.item_id else [u.item_id for u in line.units]
        units = [assets[item_id] for item_id in ids if item_id in assets]
    else:
        units = sorted(
            (asset for asset in assets.values() if asset.model == line.model),
            key=lambda asset: asset.name,
        )
    return next((unit.image_url for unit in units if unit.image_url), None)


def _line_schema(
    line: RentalBookingLine, assets: dict[UUID, EquipmentAssetDTO]
) -> LineSchema:
    booked = assets.get(line.item_id) if line.item_id is not None else None
    return LineSchema(
        id=line.id,
        item_id=line.item_id,
        item_name=booked.name if booked is not None else None,
        item_serial_number=booked.serial_number if booked is not None else None,
        item_asset_tag=booked.asset_tag if booked is not None else None,
        item_label_code=booked.label_code if booked is not None else None,
        model=line.model,
        quantity=line.quantity,
        resolved_count=len(line.units),
        kit_id=line.kit_id,
        kit_name=line.kit_name,
        image_url=_line_image(line, assets),
        units=[_unit_schema(unit, assets) for unit in line.units],
    )


async def booking_schema(
    db: AsyncSession,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO] | None = None,
) -> BookingSchema:
    assets = (
        assets
        if assets is not None
        else (await load_fleet(db, booking.organization_id)).named
    )
    now = _now()
    created_by_name = None
    if booking.created_by is not None:
        user = await core_api.users.get_async(
            db, booking.organization_id, booking.created_by
        )
        if user is not None:
            created_by_name = user.full_name or user.email
    partner = None
    if booking.borrower_partner_id is not None:
        partner = await core_api.partners.get_async(
            db, booking.organization_id, booking.borrower_partner_id
        )
    is_late = booking.status == 'PICKED_UP' and booking.ends_at < now
    outstanding = [unit for unit in booking.units if unit.returned_at is None]
    returned_count = len(booking.units) - len(outstanding)
    partial_returns, extensions, money_events = await _history_events(
        db, booking, assets
    )
    charge = await load_charge(db, booking.organization_id, booking.id)
    charges = (
        None if charge is None else await charges_schema(db, booking, charge, assets)
    )
    return BookingSchema(
        id=booking.id,
        status=booking.status,  # type: ignore[arg-type]
        is_late=is_late,
        late_minutes=late_minutes(booking.ends_at, now),
        borrower_kind=_borrower_kind(booking),  # type: ignore[arg-type]
        borrower_partner_id=booking.borrower_partner_id,
        borrower_user_id=booking.borrower_user_id,
        borrower_name=booking.borrower_name,
        borrower_email=booking.borrower_email,
        borrower_phone=partner.phone or None if partner is not None else None,
        starts_at=booking.starts_at,
        ends_at=booking.ends_at,
        note=booking.note,
        lines=[_line_schema(line, assets) for line in booking.lines],
        created_at=booking.created_at,
        created_by_name=created_by_name,
        # A window that has passed cannot be handed out: the loan would be late from its
        # first minute. Extending it first asks whether the units are free for the time
        # it will really be out.
        can_pickup=booking.status == 'RESERVED' and booking.ends_at > now,
        can_return=booking.status == 'PICKED_UP' and bool(outstanding),
        can_cancel=booking.status == 'RESERVED',
        can_extend=booking.status in ACTIVE_STATUSES,
        returned_count=returned_count,
        outstanding_count=len(outstanding),
        handed_out_at=booking.picked_up_at,
        returned_at=booking.returned_at,
        partial_returns=partial_returns,
        extensions=extensions,
        charges=charges,
        money_events=money_events,
    )


async def journal_booking(
    db: AsyncSession,
    booking: RentalBooking,
    action: AuditAction,
    user_id: UUID | None,
    *,
    extra: dict | None = None,
    meta_data: dict | None = None,
    assets: dict[UUID, EquipmentAssetDTO] | None = None,
) -> None:
    """Write one journal row with the booking readable on its own.

    The target is named by the borrower and what went out, and the lines carry the
    equipment's name beside its count. ``extra`` adds what the act itself recorded (the
    units a return brought back, the end an extension moved from).
    """
    assets = (
        assets
        if assets is not None
        else (await load_fleet(db, booking.organization_id)).named
    )
    summary = _booking_summary(booking, assets)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=booking.organization_id,
        user_id=user_id,
        action=action,
        target_type=JOURNAL_TARGET,
        target_id=booking.id,
        snapshot={
            'name': (
                f'{booking.borrower_name} · {summary}'
                if summary
                else booking.borrower_name
            ),
            'status': booking.status,
            'borrower_name': booking.borrower_name,
            'starts_at': booking.starts_at.isoformat(),
            'ends_at': booking.ends_at.isoformat(),
            'lines': [
                {
                    'name': (
                        (
                            _asset_name(assets, line.item_id)
                            if line.item_id is not None
                            else ''
                        )
                        or line.model
                        or line.kit_name
                        or '—'
                    ),
                    'quantity': line.quantity,
                    'item_id': str(line.item_id) if line.item_id else None,
                    'model': line.model,
                }
                for line in booking.lines
            ],
            **(extra or {}),
        },
        meta_data=meta_data,
    )


def _instant(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _returned_units(
    snapshot: dict,
    units_by_id: dict[UUID, RentalBookingUnit],
    assets: dict[UUID, EquipmentAssetDTO],
) -> list[BookingReturnUnit]:
    """What a return brought back, from the shape its row carries.

    Some stored rows carry a ``conditions`` map keyed by unit id instead of ``units``;
    those units are named from the booking itself.
    """
    units: list[BookingReturnUnit] = []
    recorded = snapshot.get('units')
    if isinstance(recorded, list):
        for item in recorded:
            if not isinstance(item, dict):
                continue
            condition = item.get('condition')
            units.append(
                BookingReturnUnit(
                    item_id=item.get('item_id'),
                    item_name=str(item.get('name') or '—'),
                    condition=(
                        condition
                        if condition in ('GOOD', 'DAMAGED', 'NEEDS_REPAIR')
                        else None
                    ),
                    note=(
                        item.get('note') if isinstance(item.get('note'), str) else None
                    ),
                )
            )
        return units
    conditions = snapshot.get('conditions')
    if isinstance(conditions, dict):
        for unit_id, condition in conditions.items():
            try:
                unit = units_by_id.get(UUID(str(unit_id)))
            except ValueError:
                continue
            units.append(
                BookingReturnUnit(
                    item_id=unit.item_id if unit else None,
                    item_name=(_asset_name(assets, unit.item_id) if unit else '—'),
                    condition=(
                        condition
                        if condition in ('GOOD', 'DAMAGED', 'NEEDS_REPAIR')
                        else None
                    ),
                    note=unit.return_note if unit else None,
                )
            )
    return units


async def _history_events(
    db: AsyncSession,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
) -> tuple[list[BookingReturn], list[BookingExtension], list[BookingMoneyEvent]]:
    """The partial returns, extensions and money acts the journal holds for a booking.

    The booking's final state cannot tell them: a partial return leaves the booking out
    with no field of its own, an extension overwrites the end it moved from, and a
    price or a paid mark keeps only its latest value.
    """
    entries = await core_api.audit_log.list_for_target_async(
        db,
        booking.organization_id,
        JOURNAL_TARGET,
        booking.id,
    )
    if not entries:
        return [], [], []
    user_ids = {entry.user_id for entry in entries if entry.user_id is not None}
    user_names: dict[UUID, str] = {}
    if user_ids:
        profiles = await core_api.users.get_by_ids_async(
            db, booking.organization_id, list(user_ids)
        )
        user_names = {
            profile.id: profile.full_name or profile.email for profile in profiles
        }
    units_by_id = {unit.id: unit for unit in booking.units}
    partial_returns: list[BookingReturn] = []
    extensions: list[BookingExtension] = []
    money_events: list[BookingMoneyEvent] = []
    for entry in reversed(entries):
        snapshot = entry.snapshot or {}
        meta_data = entry.meta_data or {}
        verb = snapshot.get('action') or meta_data.get('action')
        who = user_names.get(entry.user_id) if entry.user_id else None
        if verb == 'RETURN':
            partial = meta_data.get('partial')
            if partial is None:
                partial = snapshot.get('partial')
            if not partial:
                continue
            partial_returns.append(
                BookingReturn(
                    at=entry.created_at,
                    user_name=who,
                    units=_returned_units(snapshot, units_by_id, assets),
                )
            )
        elif verb in MONEY_EVENTS:
            money_events.append(
                BookingMoneyEvent(
                    at=entry.created_at,
                    user_name=who,
                    kind=verb,
                    amount=snapshot.get('amount'),
                    previous=snapshot.get('previous'),
                    kept=snapshot.get('kept'),
                    reason=snapshot.get('reason'),
                )
            )
        elif verb == 'EXTEND':
            after = snapshot.get('after')
            before = snapshot.get('before')
            after = after if isinstance(after, dict) else {}
            before = before if isinstance(before, dict) else {}
            ends_at = _instant(after.get('ends_at') or snapshot.get('ends_at'))
            if ends_at is None:
                continue
            extensions.append(
                BookingExtension(
                    at=entry.created_at,
                    user_name=who,
                    previous_ends_at=_instant(
                        before.get('ends_at') or snapshot.get('previous_ends_at')
                    ),
                    ends_at=ends_at,
                )
            )
    return partial_returns, extensions, money_events


async def _resolve_borrower(
    db: AsyncSession, org_id: UUID, data: BookingCreate
) -> tuple[str, str | None]:
    if data.borrower_partner_id is not None:
        partner = await core_api.partners.get_async(
            db, org_id, data.borrower_partner_id
        )
        if partner is None:
            raise ServiceRejectionError('partner_not_found')
        return partner.name, partner.email
    if data.borrower_user_id is not None:
        user = await core_api.users.get_async(db, org_id, data.borrower_user_id)
        if user is None or user.organization_id != org_id:
            raise ServiceRejectionError('user_not_found')
        return user.full_name or user.email, user.email
    name = (data.borrower_name or '').strip()
    if not name:
        raise ServiceRejectionError('rental_borrower_needs_name')
    return name, (data.borrower_email or '').strip().lower() or None


async def _borrower_profile(
    db: AsyncSession, org_id: UUID, name: str, email: str, user: UserContextDTO
) -> UUID | None:
    """The partner a name and an e-mail stand for, created when none carries it.

    The address names the person, in any casing, so their next booking lands on the same
    profile. Without the right to add partners an unknown borrower stays on the booking
    alone.
    """
    await acquire_advisory_lock(db, f'rentals:borrower:{org_id}:{email}')
    matches = await core_api.partners.list_by_email_async(db, org_id, email)
    if matches:
        namesakes = (p for p in matches if p.name.casefold() == name.casefold())
        return next(namesakes, matches[0]).id
    if not user.has_permission(SystemPermission.PARTNERS_WRITE):
        return None
    data = PartnerCreateDTO(name=name, type='CUSTOMER', email=email)
    try:
        partner = await core_api.partners.create_async(db, org_id, data, user)
    except ServiceRejectionError as exc:
        if exc.key != 'partner_name_exists':
            raise
        # Somebody else of this name is in the book: the address tells the two apart.
        data.name = f'{name} ({email})'[:255]
        partner = await core_api.partners.create_async(db, org_id, data, user)
    return partner.id


@dataclass
class LockLine:
    """The part of a line a lock key is built from."""

    item_id: UUID | None = None
    model: str | None = None


def _line_lock_keys(org_id: UUID, lines: list[LockLine], fleet: Fleet) -> list[str]:
    """Lock every asset and model a line can decide about.

    A unit line decides about its model too: taking the last unit free for a model
    line's whole window breaks that promise.
    """
    keys: set[str] = set()
    for line in lines:
        if line.item_id is not None:
            keys.add(f'rentals:item:{org_id}:{line.item_id}')
            asset = fleet.by_id.get(line.item_id)
            if asset is not None and asset.model:
                keys.add(f'rentals:model:{org_id}:{asset.model}')
            continue
        keys.add(f'rentals:model:{org_id}:{line.model}')
        for asset in fleet.by_model.get(line.model, []):
            keys.add(f'rentals:item:{org_id}:{asset.id}')
    return sorted(keys)


async def _lock(
    db: AsyncSession, org_id: UUID, lines: list[LockLine], fleet: Fleet
) -> None:
    for key in _line_lock_keys(org_id, lines, fleet):
        await acquire_advisory_lock(db, key)


def _conflict_payload(checks: list) -> dict:
    return {
        'lines': [check.model_dump(mode='json') for check in checks if not check.ok]
    }


@dataclass
class ResolvedLine:
    """A line as it will be stored: a kit line becomes one per member."""

    line: BookingLineIn
    kit_id: UUID | None = None
    kit_name: str | None = None


async def _expand_lines(
    db: AsyncSession, org_id: UUID, lines: list[BookingLineIn]
) -> tuple[list[ResolvedLine], list[tuple[int, int]]]:
    """Turn kit lines into member lines, and say which checks belong to which.

    Availability and the write work on units, so a kit becomes one ordinary line per
    member. ``spans`` gives each submitted line the slice of expanded lines it owns, so
    a refusal answers the line the user can see.
    """
    kit_ids = {line.kit_id for line in lines if line.kit_id is not None}
    kits = await kits_by_ids(db, org_id, kit_ids)
    for kit_id in kit_ids:
        if kit_id not in kits:
            raise ServiceRejectionError('rental_kit_not_found')
    expanded: list[ResolvedLine] = []
    spans: list[tuple[int, int]] = []
    for line in lines:
        start = len(expanded)
        if line.kit_id is None:
            expanded.append(ResolvedLine(line))
        else:
            kit = kits[line.kit_id]
            if not kit.members:
                raise ServiceRejectionError('rental_kit_empty')
            for member in kit.members:
                expanded.append(
                    ResolvedLine(
                        BookingLineIn(
                            item_id=member.item_id,
                            model=member.model,
                            quantity=member.quantity,
                        ),
                        kit_id=kit.id,
                        kit_name=kit.name,
                    )
                )
        spans.append((start, len(expanded)))
    return expanded, spans


def _kit_members(resolved: list[ResolvedLine]) -> set[int]:
    """The expanded lines that are a kit's members: their way out is the kit's."""
    return {index for index, item in enumerate(resolved) if item.kit_id is not None}


def _aggregate_checks(
    checks: list[LineCheck],
    spans: list[tuple[int, int]],
    resolved: list[ResolvedLine],
    lines: list[BookingLineIn],
) -> list[LineCheck]:
    """Answer one check per submitted line, a kit's members summed as one."""
    result: list[LineCheck] = []
    for index, (start, end) in enumerate(spans):
        parts = checks[start:end]
        submitted = lines[index]
        if submitted.kit_id is None:
            check = parts[0]
            check.index = index
            result.append(check)
            continue
        ok = all(part.ok for part in parts)
        kit_name = resolved[start].kit_name or ''
        result.append(
            LineCheck(
                index=index,
                ok=ok,
                label=kit_name,
                requested=1,
                available=1 if ok else 0,
                conflicts=[conflict for part in parts for conflict in part.conflicts]
                if not ok
                else [],
                max_quantity=1 if ok else 0,
                # The caller that holds the world fills a kit's way out.
                nearest_window=None,
            )
        )
    return result


async def create_booking(
    db: AsyncSession,
    org_id: UUID,
    data: BookingCreate,
    user: UserContextDTO,
) -> BookingSchema:
    starts_at = data.starts_at
    ends_at = data.ends_at
    name, email = await _resolve_borrower(db, org_id, data)
    resolved, spans = await _expand_lines(db, org_id, data.lines)
    expanded_lines = [item.line for item in resolved]

    fleet = await load_fleet(db, org_id)
    for line in expanded_lines:
        if line.item_id is not None and line.item_id not in fleet.by_id:
            raise not_bookable(fleet, line.item_id)

    # The lock keys come from the request's own lines, before any row exists.
    await _lock(
        db,
        org_id,
        [LockLine(item_id=line.item_id, model=line.model) for line in expanded_lines],
        fleet,
    )

    world = await load_world(
        db, org_id, starts_at, ends_at, fleet=fleet, cover_bookings=True
    )
    checks = checks_for_lines(
        world,
        expanded_lines,
        starts_at,
        ends_at,
        without_way_out=_kit_members(resolved),
    )
    checks = _aggregate_checks(checks, spans, resolved, data.lines)
    if any(not check.ok for check in checks):
        raise RentalConflictError(
            'rental_booking_conflict',
            code='RENTAL_BOOKING_CONFLICT',
            details=_conflict_payload(checks),
        )

    partner_id = data.borrower_partner_id
    if data.borrower_name is not None and email:
        partner_id = await _borrower_profile(db, org_id, name, email, user)

    booking = RentalBooking(
        organization_id=org_id,
        status='RESERVED',
        borrower_partner_id=partner_id,
        borrower_user_id=data.borrower_user_id,
        borrower_name=name,
        borrower_email=email,
        starts_at=starts_at,
        ends_at=ends_at,
        note=data.note,
        created_by=user.id,
    )
    db.add(booking)
    await db.flush()

    for item in resolved:
        line_in = item.line
        booking_line = RentalBookingLine(
            organization_id=org_id,
            booking_id=booking.id,
            item_id=line_in.item_id,
            model=line_in.model,
            quantity=line_in.quantity,
            kit_id=item.kit_id,
            kit_name=item.kit_name,
        )
        db.add(booking_line)
        await db.flush()
        if line_in.item_id is not None:
            db.add(
                RentalBookingUnit(
                    organization_id=org_id,
                    booking_id=booking.id,
                    line_id=booking_line.id,
                    item_id=line_in.item_id,
                )
            )
    await db.flush()
    fresh = await require_booking(db, org_id, booking.id)
    await _price_new_booking(db, fresh, fleet, data)
    await journal_booking(db, fresh, AuditAction.CREATE, user.id, assets=fleet.named)
    await announce(db, RentalEvent.BOOKING_CREATED, fresh, user.id)
    return await booking_schema(db, fresh, fleet.named)


async def _price_new_booking(
    db: AsyncSession, booking: RentalBooking, fleet: Fleet, data: BookingCreate
) -> None:
    charge = await keep_prices(db, booking, booking.lines, fleet)
    if data.manual_total is None:
        return
    if charge is None:
        raise ServiceRejectionError('rental_not_priced')
    charge.manual_total = data.manual_total
    charge.manual_reason = data.manual_reason
    await db.flush()


async def check_booking(
    db: AsyncSession,
    org_id: UUID,
    data: BookingCheckRequest,
) -> BookingCheckResponse:
    fleet = await load_fleet(db, org_id)
    resolved, spans = await _expand_lines(db, org_id, data.lines)
    expanded_lines = [item.line for item in resolved]
    for line in expanded_lines:
        if line.item_id is not None and line.item_id not in fleet.by_id:
            raise not_bookable(fleet, line.item_id)
    # The way-out search looks further than the window asked about, and a unit line is
    # judged against the whole window of every promise it could take a unit from.
    world = await load_world(
        db,
        org_id,
        data.starts_at,
        data.ends_at + timedelta(days=60),
        fleet=fleet,
        cover_bookings=True,
    )
    expanded_checks = checks_for_lines(
        world,
        expanded_lines,
        data.starts_at,
        data.ends_at,
        exclude_booking_id=data.booking_id,
        without_way_out=_kit_members(resolved),
    )
    checks = _aggregate_checks(expanded_checks, spans, resolved, data.lines)
    for index, (start, end) in enumerate(spans):
        if checks[index].ok or data.lines[index].kit_id is None:
            continue
        checks[index].nearest_window = nearest_window_for_lines(
            world,
            expanded_lines[start:end],
            data.starts_at,
            data.ends_at,
            exclude_booking_id=data.booking_id,
        )
    prices = await preview_prices(
        db, org_id, fleet, expanded_lines, spans, data.starts_at, data.ends_at
    )
    return BookingCheckResponse(
        ok=all(check.ok for check in checks), lines=checks, prices=prices
    )


async def list_bookings(
    db: AsyncSession,
    org_id: UUID,
    *,
    status: str | None = None,
    search: str | None = None,
    partner_id: UUID | None = None,
    item_id: UUID | None = None,
    when: BookingsWhen | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[RentalBooking], int]:
    """Bookings newest first; ``when='upcoming'`` the active ones, soonest first.

    A reservation whose window ended unhanded cannot be handed out: it counts as past,
    so it never stands before the next pickup.
    """
    missed = and_(RentalBooking.status == 'RESERVED', RentalBooking.ends_at <= _now())
    stmt = (
        select(RentalBooking)
        .options(
            selectinload(RentalBooking.lines).selectinload(RentalBookingLine.units),
            selectinload(RentalBooking.units),
        )
        .where(RentalBooking.organization_id == org_id)
    )
    if when == 'upcoming':
        stmt = stmt.where(
            RentalBooking.status.in_(ACTIVE_STATUSES), not_(missed)
        ).order_by(RentalBooking.starts_at, RentalBooking.id)
    else:
        if when == 'past':
            stmt = stmt.where(or_(RentalBooking.status.not_in(ACTIVE_STATUSES), missed))
        stmt = stmt.order_by(RentalBooking.starts_at.desc(), RentalBooking.id)
    if status:
        stmt = stmt.where(RentalBooking.status == status)
    if partner_id is not None:
        stmt = stmt.where(RentalBooking.borrower_partner_id == partner_id)
    if item_id is not None:
        # Lines that name the asset, and promises resolved to it. A model line that
        # never pinned this unit is not its history.
        stmt = stmt.where(
            or_(
                RentalBooking.lines.any(RentalBookingLine.item_id == item_id),
                RentalBooking.units.any(RentalBookingUnit.item_id == item_id),
            )
        )
    if search:
        pattern = f'%{search.strip()}%'
        stmt = stmt.where(
            or_(
                RentalBooking.borrower_name.ilike(pattern),
                RentalBooking.borrower_email.ilike(pattern),
                RentalBooking.note.ilike(pattern),
            )
        )
    return await paginate_async(db, stmt, limit=limit, offset=offset)


async def booking_rows(
    db: AsyncSession,
    org_id: UUID,
    bookings: list[RentalBooking],
) -> list[BookingListRow]:
    assets = (await load_fleet(db, org_id)).named
    now = _now()
    rows: list[BookingListRow] = []
    for booking in bookings:
        is_late = booking.status == 'PICKED_UP' and booking.ends_at < now
        rows.append(
            BookingListRow(
                id=booking.id,
                status=booking.status,  # type: ignore[arg-type]
                is_late=is_late,
                late_minutes=late_minutes(booking.ends_at, now),
                borrower_name=booking.borrower_name,
                borrower_kind=_borrower_kind(booking),  # type: ignore[arg-type]
                borrower_partner_id=booking.borrower_partner_id,
                starts_at=booking.starts_at,
                ends_at=booking.ends_at,
                units_count=len(booking.units),
                summary=_booking_summary(booking, assets),
            )
        )
    return rows


async def cancel_booking(
    db: AsyncSession, org_id: UUID, booking_id: UUID, user_id: UUID
) -> BookingSchema:
    booking = await require_booking(db, org_id, booking_id, for_update=True)
    if booking.status != 'RESERVED':
        raise ServiceRejectionError('rental_cancel_not_reserved')
    booking.status = 'CANCELLED'
    await db.flush()
    await journal_booking(
        db, booking, AuditAction.UPDATE, user_id, extra={'action': 'CANCEL'}
    )
    await announce(db, RentalEvent.BOOKING_CANCELLED, booking, user_id)
    return await booking_schema(db, booking)


async def pickup_booking(
    db: AsyncSession,
    org_id: UUID,
    booking_id: UUID,
    data: PickupRequest,
    user_id: UUID,
) -> BookingSchema:
    booking = await require_booking(db, org_id, booking_id, for_update=True)
    if booking.status != 'RESERVED':
        raise ServiceRejectionError('rental_pickup_not_reserved')
    now = _now()
    # A loan handed out past its own end is overdue from the first minute and holds its
    # units against every later booking. Extending it first asks whether they are free.
    if booking.ends_at <= now:
        raise ServiceRejectionError('rental_pickup_window_passed')

    fleet = await load_fleet(db, org_id)
    by_id = fleet.by_id
    await _lock(
        db,
        org_id,
        [LockLine(item_id=line.item_id, model=line.model) for line in booking.lines],
        fleet,
    )

    scanned = list(data.item_ids)
    if len(set(scanned)) != len(scanned):
        raise ServiceRejectionError('rental_pickup_duplicate_scan')
    for item_id in scanned:
        if item_id not in by_id:
            raise not_bookable(fleet, item_id)

    # Read before the scans are pinned: after the write this pickup's own units would
    # count as busy elsewhere. A unit it resolves must be free for the booking's hold
    # *and* not be the last one another model line counts on. The hold starts now when
    # the hand-out comes before the window.
    world = await load_world(
        db,
        org_id,
        min(now, booking.starts_at),
        booking.ends_at,
        fleet=fleet,
        cover_bookings=True,
    )

    remaining = list(scanned)
    new_units, missing_count = _assign_scans(db, booking, remaining, by_id)
    if remaining or missing_count:
        raise RentalConflictError(
            'rental_pickup_incomplete',
            code='RENTAL_PICKUP_INCOMPLETE',
            details={
                'missing': missing_count,
                'unexpected': [str(item_id) for item_id in remaining],
            },
        )

    booking.picked_up_at = now
    await db.flush()
    # The scans are rows now: put the booking into the world as it will be stored, its
    # units resolved and held from this moment.
    add_picked_up_booking(world, booking, new_units)
    units_by_id = {unit.id: unit for line in booking.lines for unit in line.units}
    for unit in new_units:
        units_by_id[unit.id] = unit
    units = list(units_by_id.values())
    blocked = _blocked_units(
        world, booking, units, by_id, {unit.id for unit in new_units}
    )
    if blocked:
        raise RentalConflictError(
            'rental_pickup_asset_taken',
            code='RENTAL_PICKUP_ASSET_TAKEN',
            details={'units': payload(blocked)},
        )

    for unit in units:
        reference = await equipment_api.checkout_async(
            db,
            org_id,
            item_id=unit.item_id,
            assigned_to_name=booking.borrower_name,
            assigned_to_email=booking.borrower_email,
            assignee_partner_id=booking.borrower_partner_id,
            expected_return_at=booking.ends_at,
            notes=f'Booking {booking.id}',
            user_id=user_id,
        )
        if reference is None:
            raise ServiceRejectionError('equipment_module_unavailable')
        unit.assignment_id = reference.assignment_id

    booking.status = 'PICKED_UP'
    await db.flush()
    await _keep_document_number(db, booking, data.document_number)
    await journal_booking(
        db,
        booking,
        AuditAction.UPDATE,
        user_id,
        extra={'action': 'PICKUP'},
        assets=fleet.named,
    )
    fresh = await require_booking(db, org_id, booking.id)
    await announce(
        db,
        RentalEvent.PICKED_UP,
        fresh,
        user_id,
        units=unit_fields([(unit.item_id, None) for unit in fresh.units]),
    )
    return await booking_schema(db, fresh, fleet.named)


async def _keep_document_number(
    db: AsyncSession, booking: RentalBooking, document_number: str | None
) -> None:
    """Store it with the booking's prices, and nowhere the history would keep it."""
    number = (document_number or '').strip()
    if not number:
        return
    charge = await load_charge(db, booking.organization_id, booking.id)
    if charge is None:
        raise ServiceRejectionError('rental_not_priced')
    charge.document_number = number
    await db.flush()


def _assign_scans(
    db: AsyncSession,
    booking: RentalBooking,
    remaining: list[UUID],
    by_id: dict[UUID, EquipmentAssetDTO],
) -> tuple[list[RentalBookingUnit], int]:
    """Match scanned units to lines: an asset line needs its own, a model any.

    ``remaining`` is consumed in place; whatever is left over was not asked
    for. The count returned is how many slots no scan filled.
    """
    missing_count = 0
    for line in booking.lines:
        if line.item_id is None:
            continue
        if line.item_id in remaining:
            remaining.remove(line.item_id)
        else:
            missing_count += 1

    new_units: list[RentalBookingUnit] = []
    for line in booking.lines:
        if line.model is None:
            continue
        need = line.quantity - len(line.units)
        candidates = [
            item_id for item_id in remaining if by_id[item_id].model == line.model
        ][:need]
        for item_id in candidates:
            remaining.remove(item_id)
            unit = RentalBookingUnit(
                organization_id=booking.organization_id,
                booking_id=booking.id,
                line_id=line.id,
                item_id=item_id,
            )
            db.add(unit)
            new_units.append(unit)
        if len(candidates) < need:
            missing_count += need - len(candidates)
    return new_units, missing_count


def _blocked_units(
    world: World,
    booking: RentalBooking,
    units: list[RentalBookingUnit],
    by_id: dict[UUID, EquipmentAssetDTO],
    resolved: set[UUID],
) -> list[BlockedUnit]:
    blocked: list[BlockedUnit] = []
    for unit in units:
        conflicts = item_busy_conflicts(
            world,
            unit.item_id,
            booking.held_from,
            booking.ends_at,
            exclude_booking_id=booking.id,
        )
        reasons = [slot_detail(slot) for slot in conflicts]
        # A scanned unit is new to this booking for the whole hold. A booked unit's
        # window was judged when it was booked, so only the time an early hand-out adds
        # is asked about.
        judged_to = booking.ends_at if unit.id in resolved else booking.starts_at
        if booking.held_from < judged_to:
            # Taking it must leave every model line enough units for its own
            # whole window, this booking's buffer included.
            reasons.extend(
                ConflictDetail(
                    kind='model_booking',
                    label=displaced.booking.borrower_name,
                    starts_at=displaced.booking.starts_at,
                    ends_at=displaced.booking.ends_at,
                    booking_id=displaced.booking.id,
                )
                for displaced in item_promise_conflicts(
                    world,
                    unit.item_id,
                    booking.held_from,
                    judged_to,
                    exclude_booking_id=booking.id,
                )
            )
        if not reasons:
            continue
        asset = by_id.get(unit.item_id)
        blocked.append(
            BlockedUnit(
                item_id=unit.item_id,
                item_name=_asset_name(by_id, unit.item_id),
                item_serial_number=asset.serial_number if asset is not None else None,
                reasons=reasons,
            )
        )
    return blocked


def _free_units_for_booking(
    world: World, booking: RentalBooking, model: str | None, leaving: UUID
) -> list[EquipmentAssetDTO]:
    """Units the booking could move to without starving another promise.

    ``leaving`` is the unit it moves off; its hold there is taken out of the world
    first, so the booking is not judged on both units at once. Units with no model are
    unrelated things, so none stands in for another.
    """
    if model is None:
        return []
    world = replace(
        world,
        slots_by_item={
            **world.slots_by_item,
            leaving: [
                slot
                for slot in world.slots_by_item.get(leaving, [])
                if slot.booking_id != booking.id
            ],
        },
    )
    pool = model_pool(
        world,
        model,
        booking.starts_at,
        booking.ends_at,
        exclude_booking_id=booking.id,
    )
    if pool.free < 1:
        return []
    taken = {unit.item_id for unit in booking.units}
    free: list[EquipmentAssetDTO] = []
    for asset in pool.units:
        if asset.id in taken:
            continue
        if item_busy_conflicts(
            world,
            asset.id,
            booking.starts_at,
            booking.ends_at,
            exclude_booking_id=booking.id,
        ):
            continue
        if item_promise_conflicts(
            world,
            asset.id,
            booking.starts_at,
            booking.ends_at,
            exclude_booking_id=booking.id,
        ):
            continue
        free.append(asset)
    return free


async def return_booking(
    db: AsyncSession,
    org_id: UUID,
    booking_id: UUID,
    data: ReturnRequest,
    user_id: UUID,
) -> BookingSchema:
    booking = await require_booking(db, org_id, booking_id, for_update=True)
    if booking.status != 'PICKED_UP':
        raise ServiceRejectionError('rental_return_not_picked_up')
    units_by_id = {unit.id: unit for unit in booking.units if unit.returned_at is None}
    requested = {unit.unit_id for unit in data.units}
    if not requested or not requested <= set(units_by_id):
        raise ServiceRejectionError('rental_return_unknown_unit')

    await _lock_moved_bookings(db, org_id, data.moves)
    now = _now()
    fleet = await load_fleet(db, org_id)
    by_id = fleet.by_id
    # Lock the returned units, the units their models can promise, and every
    # unit a move may touch.
    lock_lines = [
        LockLine(item_id=unit.item_id)
        for unit in booking.units
        if unit.returned_at is None
    ]
    for planned_move in data.moves:
        lock_lines.append(LockLine(item_id=planned_move.to_item_id))
    await _lock(db, org_id, lock_lines, fleet)

    planning = {unit.unit_id: unit for unit in data.units}
    world = await load_world(
        db,
        org_id,
        now - timedelta(days=1),
        now + timedelta(days=365),
        fleet=fleet,
    )

    # A block that reaches a later booking must either move that booking or end before
    # it. The blocks join the world before the moves are planned, so a move cannot land
    # on the unit this same return sends to service.
    planned_blocks = _planned_service_blocks(planning, units_by_id, now)
    # The register holds a unit returned damaged for repair from now, with no date it is
    # back: its later bookings are moved, or left on it only when the operator says so.
    # Never stored as a block.
    planned_repairs = [
        (units_by_id[unit_id], now, world.ends_at, '')
        for unit_id, plan in planning.items()
        if plan.condition == 'DAMAGED'
    ]
    add_returned_units(
        world, booking, {units_by_id[unit_id].item_id for unit_id in requested}
    )
    _add_planned_service_blocks(world, booking.id, planned_blocks)
    _add_planned_service_blocks(world, booking.id, planned_repairs, kind='maintenance')
    conflicts, applied_moves = _plan_service_moves(
        booking, world, by_id, planned_blocks + planned_repairs, data.moves
    )
    repaired = {unit.item_id for unit, *_rest in planned_repairs}
    # The repair has no end that could be pulled back before a booking.
    conflicts = [
        c.model_copy(update={'suggested_until': None}) if c.item_id in repaired else c
        for c in conflicts
    ]
    if data.leave_later_bookings:
        conflicts = [c for c in conflicts if c.item_id not in repaired]

    if conflicts:
        raise RentalConflictError(
            'rental_service_block_conflict',
            code='RENTAL_SERVICE_BLOCK_CONFLICT',
            details={'conflicts': payload(conflicts)},
        )

    for unit, _start, block_end, reason in planned_blocks:
        db.add(
            RentalBlock(
                organization_id=org_id,
                item_id=unit.item_id,
                starts_at=now,
                ends_at=block_end,
                reason=reason,
                source='SERVICE',
                booking_id=booking.id,
                created_by=user_id,
            )
        )

    await _check_in_units(db, org_id, planning, units_by_id, user_id, now)

    returned_units = list(
        {plan.unit_id: units_by_id[plan.unit_id] for plan in data.units}.values()
    )
    fresh = await _record_return(
        db, booking, returned_units, user_id, fleet.named, moves=len(applied_moves)
    )
    return await booking_schema(db, fresh, fleet.named)


async def record_register_return(
    db: AsyncSession, org_id: UUID, returned: EquipmentReturnDTO, user_id: UUID
) -> None:
    """Take a unit back on its booking when the register takes it back.

    A return through this module marks its unit back before it closes the
    assignment, so it finds nothing out here and is recorded once.
    """
    out = select(RentalBookingUnit.booking_id).where(
        RentalBookingUnit.organization_id == org_id,
        RentalBookingUnit.item_id == returned.item_id,
        RentalBookingUnit.assignment_id == returned.assignment_id,
        RentalBookingUnit.returned_at.is_(None),
    )
    booking_id = (await db.execute(out)).scalars().first()
    if booking_id is None:
        return
    booking = await require_booking(db, org_id, booking_id, for_update=True)
    # Read again under the row lock: a return may have just recorded it.
    unit = next(
        (
            unit
            for unit in booking.units
            if unit.assignment_id == returned.assignment_id and unit.returned_at is None
        ),
        None,
    )
    if unit is None:
        return
    unit.condition = returned.condition
    unit.return_note = returned.note
    unit.returned_at = returned.returned_at
    fleet = await load_fleet(db, org_id)
    await _record_return(db, booking, [unit], user_id, fleet.named)


async def _record_return(
    db: AsyncSession,
    booking: RentalBooking,
    returned_units: list[RentalBookingUnit],
    user_id: UUID,
    assets: dict[UUID, EquipmentAssetDTO],
    *,
    moves: int = 0,
) -> RentalBooking:
    """Journal and announce units taken back; close the booking with its last.

    After a partial return the booking stays out, and on the late list, with the units
    still in the borrower's hands; the others are free from the moment they came back.
    """
    back = [unit.returned_at for unit in booking.units if unit.returned_at is not None]
    still_out = len(back) < len(booking.units)
    if not still_out:
        booking.status = 'RETURNED'
        booking.returned_at = max(back)
    await db.flush()
    await settle_booking(db, booking, assets)
    await journal_booking(
        db,
        booking,
        AuditAction.UPDATE,
        user_id,
        extra={
            'action': 'RETURN',
            # A partial return leaves no field on the booking to say what came back and
            # in what condition.
            'units': [
                {
                    'item_id': str(unit.item_id),
                    'name': _asset_name(assets, unit.item_id) or '—',
                    'condition': unit.condition,
                    'note': unit.return_note,
                }
                for unit in returned_units
            ],
        },
        meta_data={'partial': still_out, 'moves': moves},
        assets=assets,
    )
    fresh = await require_booking(db, booking.organization_id, booking.id)
    await announce(
        db,
        RentalEvent.RETURNED,
        fresh,
        user_id,
        units=unit_fields([(unit.item_id, unit.condition) for unit in returned_units]),
    )
    return fresh


async def _lock_moved_bookings(
    db: AsyncSession, org_id: UUID, moves: list[MoveIn]
) -> None:
    """Take the row locks of the later bookings a return moves to another unit.

    A hand-out of one of them then waits for the return and checks out the unit it was
    moved to. Taken in id order and before any advisory lock, like the returned
    booking's own.
    """
    line_ids = {move.line_id for move in moves}
    if not line_ids:
        return
    moved = select(RentalBookingLine.booking_id).where(
        RentalBookingLine.id.in_(line_ids),
        RentalBookingLine.organization_id == org_id,
    )
    await db.execute(
        select(RentalBooking.id)
        .where(RentalBooking.id.in_(moved), RentalBooking.organization_id == org_id)
        .order_by(RentalBooking.id)
        .with_for_update()
    )


def _planned_service_blocks(
    planning: dict,
    units_by_id: dict[UUID, RentalBookingUnit],
    now: datetime,
) -> list[tuple[RentalBookingUnit, datetime, datetime, str]]:
    planned: list[tuple[RentalBookingUnit, datetime, datetime, str]] = []
    for unit_id, plan in planning.items():
        if plan.condition != 'NEEDS_REPAIR':
            continue
        planned.append(
            (
                units_by_id[unit_id],
                now,
                plan.service_until or now,
                (plan.service_reason or '').strip(),
            )
        )
    return planned


def _add_planned_service_blocks(
    world: World,
    booking_id: UUID,
    planned_blocks: list[tuple[RentalBookingUnit, datetime, datetime, str]],
    *,
    kind: str = 'block',
) -> None:
    """Put the holds this return would open into the world before moving.

    Without them the request could move a later booking onto the unit it is about to
    take out of service. Each is the returned booking's, as the stored block will be. A
    ``maintenance`` hold is the register's repair: it has no end.
    """
    for unit, block_start, block_end, reason in planned_blocks:
        world.slots_by_item.setdefault(unit.item_id, []).append(
            Slot(
                kind=kind,
                starts_at=block_start,
                ends_at=block_end,
                label=reason,
                reason=reason,
                booking_id=booking_id,
                open_ended=kind == 'maintenance',
            )
        )


def _plan_service_moves(
    booking: RentalBooking,
    world: World,
    by_id: dict[UUID, EquipmentAssetDTO],
    planned_blocks: list[tuple[RentalBookingUnit, datetime, datetime, str]],
    moves: list[MoveIn],
) -> tuple[
    list[ServiceConflict],
    list[tuple[RentalBooking, RentalBookingUnit, EquipmentAssetDTO]],
]:
    """Move the later bookings a service block would take, or name them."""
    conflicts: list[ServiceConflict] = []
    moves_by_line = {(move.line_id, move.from_item_id): move for move in moves}
    applied: list[tuple[RentalBooking, RentalBookingUnit, EquipmentAssetDTO]] = []
    for unit, block_start, block_end, _reason in planned_blocks:
        for displaced in displaced_bookings(
            world,
            unit.item_id,
            block_start,
            block_end,
            exclude_booking_id=booking.id,
        ):
            later_booking = displaced.booking
            if displaced.unit is None:
                # A model-line promise: the block leaves it one unit short, and no move
                # can change which unit it takes.
                conflicts.append(
                    _service_pool_conflict(
                        world, later_booking, displaced, unit, by_id, block_start
                    )
                )
                continue
            later_unit = displaced.unit
            line = displaced.line or next(
                line for line in later_booking.lines if line.id == later_unit.line_id
            )
            before, _after = world.buffer_for(by_id[unit.item_id])
            busy_start = later_booking.starts_at - timedelta(hours=before)
            move: MoveIn | None = moves_by_line.get((line.id, unit.item_id))
            if move is None or later_booking.status != 'RESERVED':
                conflicts.append(
                    _service_conflict(
                        world, later_booking, line, unit, by_id, busy_start
                    )
                )
                continue
            moved = _apply_move(world, by_id, later_booking, later_unit, line, move)
            if moved is None:
                # The chosen unit is not free once this return's own blocks are in the
                # world; the sheet is offered the same conflict again, with no free unit
                # to pick.
                conflicts.append(
                    _service_conflict(
                        world, later_booking, line, unit, by_id, busy_start
                    )
                )
                continue
            applied.append(moved)
    return conflicts, applied


def _service_conflict(
    world: World,
    later_booking: RentalBooking,
    line: RentalBookingLine,
    unit: RentalBookingUnit,
    by_id: dict[UUID, EquipmentAssetDTO],
    busy_start: datetime,
) -> ServiceConflict:
    free_units = _free_units_for_booking(
        world, later_booking, by_id[unit.item_id].model, unit.item_id
    )
    return ServiceConflict(
        booking_id=later_booking.id,
        line_id=line.id,
        borrower_name=later_booking.borrower_name,
        starts_at=later_booking.starts_at,
        ends_at=later_booking.ends_at,
        item_id=unit.item_id,
        item_name=_asset_name(by_id, unit.item_id),
        suggested_until=busy_start,
        free_units=[
            FreeUnit(
                item_id=asset.id, name=asset.name, serial_number=asset.serial_number
            )
            for asset in free_units
        ],
    )


def _service_pool_conflict(
    world: World,
    later_booking: RentalBooking,
    displaced: DisplacedBooking,
    unit: RentalBookingUnit,
    by_id: dict[UUID, EquipmentAssetDTO],
    block_start: datetime,
) -> ServiceConflict:
    """Name a model-line booking a service block would leave one unit short."""
    line = displaced.line
    return ServiceConflict(
        booking_id=later_booking.id,
        line_id=line.id if line is not None else None,
        borrower_name=later_booking.borrower_name,
        starts_at=later_booking.starts_at,
        ends_at=later_booking.ends_at,
        item_id=unit.item_id,
        item_name=_asset_name(by_id, unit.item_id),
        suggested_until=block_start,
    )


def _apply_move(
    world: World,
    by_id: dict[UUID, EquipmentAssetDTO],
    later_booking: RentalBooking,
    later_unit: RentalBookingUnit,
    line: RentalBookingLine,
    move: MoveIn,
) -> tuple[RentalBooking, RentalBookingUnit, EquipmentAssetDTO] | None:
    """Move one pinned unit; ``None`` when the target is not free."""
    target = by_id.get(move.to_item_id)
    model = by_id[later_unit.item_id].model
    if target is None or model is None or target.model != model:
        raise ServiceRejectionError('rental_move_needs_same_model')
    if target.id in {unit.item_id for unit in later_booking.units}:
        raise ServiceRejectionError('rental_move_target_taken')
    if target.id not in {
        asset.id
        for asset in _free_units_for_booking(
            world, later_booking, model, later_unit.item_id
        )
    }:
        return None
    _move_booking_slots(world, later_booking.id, later_unit.item_id, target.id)
    later_unit.item_id = target.id
    if line.item_id is not None:
        line.item_id = target.id
    return later_booking, later_unit, target


def _move_booking_slots(
    world: World,
    booking_id: UUID,
    from_item_id: UUID,
    to_item_id: UUID,
) -> None:
    """Carry a moved booking's holds across in the planner's world.

    A later block is planned against the world the earlier move changed.
    """
    moving = [
        slot
        for slot in world.slots_by_item.get(from_item_id, [])
        if slot.booking_id == booking_id
    ]
    if not moving:
        return
    world.slots_by_item[from_item_id] = [
        slot
        for slot in world.slots_by_item.get(from_item_id, [])
        if slot.booking_id != booking_id
    ]
    world.slots_by_item.setdefault(to_item_id, []).extend(moving)
    world.slots_by_item[to_item_id].sort(key=lambda slot: slot.starts_at)


async def _check_in_units(
    db: AsyncSession,
    org_id: UUID,
    planning: dict,
    units_by_id: dict[UUID, RentalBookingUnit],
    user_id: UUID,
    now: datetime,
) -> None:
    for unit_id, plan in planning.items():
        unit = units_by_id[unit_id]
        note = plan.note
        if plan.condition == 'NEEDS_REPAIR':
            note = (
                f'{(note or "").strip()} {(plan.service_reason or "").strip()}'.strip()
            )
        unit.condition = plan.condition
        unit.return_note = note or None
        unit.returned_at = now
        await _close_hand_out(db, org_id, unit, user_id)


async def _close_hand_out(
    db: AsyncSession, org_id: UUID, unit: RentalBookingUnit, user_id: UUID
) -> None:
    """Close the unit's assignment, or keep the return the register recorded.

    An assignment the register already closed is not closed a second time: the unit
    takes the time it came back, and any damage or note recorded with it.
    """
    if unit.assignment_id is None:
        return
    returned = await equipment_api.get_return_async(db, org_id, unit.assignment_id)
    if returned is not None:
        unit.returned_at = returned.returned_at
        if returned.condition not in (None, 'GOOD'):
            unit.condition = returned.condition
        unit.return_note = unit.return_note or returned.note
        return
    reference = await equipment_api.checkin_async(
        db,
        org_id,
        assignment_id=unit.assignment_id,
        condition=unit.condition,
        notes=unit.return_note,
        user_id=user_id,
    )
    if reference is None:
        raise ServiceRejectionError('equipment_module_unavailable')


def _extension_unit_conflicts(
    world: World,
    booking: RentalBooking,
    ends_at: datetime,
    assets_by_id: dict[UUID, EquipmentAssetDTO],
) -> list[ConflictDetail]:
    """What a pinned unit's longer stay runs into, and whose promise it takes."""
    conflicts: list[ConflictDetail] = []
    for unit in booking.units:
        if unit.returned_at is not None:
            continue
        asset = assets_by_id.get(unit.item_id)
        _before, after = world.buffer_for(asset) if asset is not None else (0, 0)
        for slot in item_busy_conflicts(
            world,
            unit.item_id,
            booking.ends_at,
            ends_at,
            exclude_booking_id=booking.id,
        ):
            conflicts.append(
                ConflictDetail(
                    kind=slot.kind,
                    label=slot.label,
                    starts_at=slot.starts_at,
                    ends_at=slot.ends_at,
                    booking_id=slot.booking_id,
                    item_id=unit.item_id,
                    item_name=_asset_name(assets_by_id, unit.item_id),
                )
            )
        # The tail can leave an unresolved model booking short; the pinned bookings are
        # already named by their own slots.
        for displaced in displaced_bookings(
            world,
            unit.item_id,
            booking.ends_at,
            ends_at + timedelta(hours=after),
            exclude_booking_id=booking.id,
        ):
            if displaced.unit is not None:
                continue
            later = displaced.booking
            conflicts.append(
                ConflictDetail(
                    kind='model_booking',
                    label=later.borrower_name,
                    starts_at=later.starts_at,
                    ends_at=later.ends_at,
                    booking_id=later.id,
                    item_id=unit.item_id,
                    item_name=_asset_name(assets_by_id, unit.item_id),
                    reason=(
                        str(displaced.line.unresolved_count)
                        if displaced.line is not None
                        else None
                    ),
                )
            )
    return conflicts


def _extension_model_conflicts(
    world: World, booking: RentalBooking, ends_at: datetime
) -> list[ConflictDetail]:
    """What a model line's longer promise runs into.

    The line promises a unit for the whole enlarged window, not only for the tail: a
    unit free next week is no use if it is taken next month.
    """
    conflicts: list[ConflictDetail] = []
    for line in booking.lines:
        if line.model is None or line.unresolved_count <= 0:
            continue
        pool = model_pool(
            world,
            line.model,
            booking.starts_at,
            ends_at,
            exclude_booking_id=booking.id,
        )
        if pool.free >= line.unresolved_count:
            continue
        for booking_row, waiting in pool.waiting:
            conflicts.append(
                ConflictDetail(
                    kind='model_booking',
                    label=booking_row.borrower_name,
                    starts_at=booking_row.starts_at,
                    ends_at=booking_row.ends_at,
                    booking_id=booking_row.id,
                    reason=str(waiting.unresolved_count),
                )
            )
        for busy_asset, slots in pool.busy:
            for slot in slots:
                conflicts.append(
                    ConflictDetail(
                        kind=slot.kind,
                        label=slot.label,
                        starts_at=slot.starts_at,
                        ends_at=slot.ends_at,
                        item_id=busy_asset.id,
                        item_name=busy_asset.name,
                    )
                )
    return conflicts


async def extend_booking(
    db: AsyncSession,
    org_id: UUID,
    booking_id: UUID,
    data: ExtendRequest,
    user_id: UUID,
) -> BookingSchema:
    booking = await require_booking(db, org_id, booking_id, for_update=True)
    if booking.status not in ACTIVE_STATUSES:
        raise ServiceRejectionError('rental_extend_not_active')
    if data.ends_at <= booking.ends_at:
        raise ServiceRejectionError('rental_extend_not_later')

    fleet = await load_fleet(db, org_id)
    await _lock(
        db,
        org_id,
        [LockLine(item_id=line.item_id, model=line.model) for line in booking.lines],
        fleet,
    )

    world = await load_world(
        db, org_id, booking.starts_at, data.ends_at, fleet=fleet, cover_bookings=True
    )
    # Put the longer stay into the world first: judged one by one, each unit of the
    # booking reads free on the days its siblings are taking.
    add_extended_booking(world, booking, data.ends_at)
    conflicts = _extension_unit_conflicts(
        world, booking, data.ends_at, fleet.by_id
    ) + _extension_model_conflicts(world, booking, data.ends_at)
    if conflicts:
        raise RentalConflictError(
            'rental_extension_blocked',
            code='RENTAL_EXTENSION_BLOCKED',
            details={'conflicts': payload(conflicts)},
        )

    previous_ends_at = booking.ends_at
    booking.ends_at = data.ends_at
    charge = await load_charge(db, org_id, booking.id)
    hand_price = None
    if charge is not None:
        # A price agreed for the old window says nothing about the longer one.
        hand_price = charge.manual_total
        charge.manual_total = None
        charge.manual_reason = None
    # The borrower is owed a reminder before the new end too.
    booking.end_reminder_sent_at = None
    for unit in booking.units:
        if unit.assignment_id is not None:
            await equipment_api.set_expected_return_async(
                db,
                org_id,
                assignment_id=unit.assignment_id,
                expected_return_at=data.ends_at,
                user_id=user_id,
            )
    await db.flush()
    await journal_booking(
        db,
        booking,
        AuditAction.UPDATE,
        user_id,
        extra={
            'action': 'EXTEND',
            # With both ends here the reader drops the flat ends_at above, the same
            # fact.
            'before': {'ends_at': previous_ends_at.isoformat()},
            'after': {'ends_at': data.ends_at.isoformat()},
        },
        assets=fleet.named,
    )
    if charge is not None and hand_price is not None:
        tz = await core_api.organizations.timezone_async(db, org_id)
        await journal_booking(
            db,
            booking,
            AuditAction.UPDATE,
            user_id,
            extra={
                'action': 'PRICE',
                'previous': str(hand_price),
                'amount': str(figures(charge, booking, fleet.named, tz).total),
            },
            assets=fleet.named,
        )
    fresh = await require_booking(db, org_id, booking.id)
    await announce(
        db,
        RentalEvent.BOOKING_EXTENDED,
        fresh,
        user_id,
        previous_ends_at=previous_ends_at.isoformat(),
    )
    return await booking_schema(db, fresh, fleet.named)


async def calendar_view(
    db: AsyncSession,
    org_id: UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    model: str | None = None,
    category_id: UUID | None = None,
) -> CalendarResponse:
    fleet = await load_fleet(db, org_id)
    shown = [
        asset
        for asset in fleet.assets
        if (not model or asset.model == model)
        and (category_id is None or asset.category_id == category_id)
    ]
    world = await load_world(db, org_id, starts_at, ends_at, fleet=Fleet.of(shown))
    return build_calendar(world)


#: The photos a card on Today has room for; the rest of the things are counted.
TODAY_PICTURES = 3


def _today_money(
    charge: RentalCharge,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    now: datetime,
    tz: tzinfo,
) -> TodayMoney:
    sums = figures(charge, booking, assets, tz, now)
    taken = charge.deposit_held is not None
    held = taken and charge.deposit_returned_at is None
    late = sums.late if charge.late_cancelled_at is None else None
    return TodayMoney(
        currency=charge.currency,
        due=sums.due,
        paid=sums.paid,
        late_fee=late.amount if late is not None else None,
        deposit_to_take=None if taken else sums.deposit or None,
        deposit_held=charge.deposit_held if held else None,
        agreement_confirmed=charge.confirmed_at is not None,
    )


def _today_item(
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    charges: dict[UUID, RentalCharge],
    phones: dict[UUID, str | None],
    now: datetime,
    tz: tzinfo,
) -> TodayItem:
    pictures = [
        image
        for line in booking.lines
        for image in [_line_image(line, assets)] * line.quantity
    ]
    charge = charges.get(booking.id)
    partner_id = booking.borrower_partner_id
    return TodayItem(
        booking_id=booking.id,
        borrower_name=booking.borrower_name,
        what=_booking_summary(booking, assets),
        at=booking.starts_at,
        until=booking.ends_at,
        late_minutes=late_minutes(booking.ends_at, now),
        phone=phones.get(partner_id) if partner_id is not None else None,
        pictures=pictures[:TODAY_PICTURES],
        units_count=len(pictures),
        money=(
            None if charge is None else _today_money(charge, booking, assets, now, tz)
        ),
    )


async def today_view(db: AsyncSession, org_id: UUID) -> TodayResponse:
    day_start, day_end = await organization_today(db, org_id)
    tz = await core_api.organizations.timezone_async(db, org_id)
    now = _now()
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
                    RentalBooking.status.in_(ACTIVE_STATUSES),
                )
            )
        )
        .unique()
        .scalars()
        .all()
    )
    fleet = await load_fleet(db, org_id)
    assets = fleet.named
    late = sorted(
        [b for b in bookings if b.status == 'PICKED_UP' and b.ends_at < now],
        key=lambda b: b.ends_at,
    )
    pickups = sorted(
        [
            b
            for b in bookings
            if b.status == 'RESERVED'
            and day_start <= b.starts_at < day_end
            and b.ends_at > now
        ],
        key=lambda b: b.starts_at,
    )
    # A loan whose due moment has passed is listed only as late, or the same row would
    # show and count twice.
    returns = sorted(
        [
            b
            for b in bookings
            if b.status == 'PICKED_UP'
            and day_start <= b.ends_at < day_end
            and b.ends_at >= now
        ],
        key=lambda b: b.ends_at,
    )
    # A reservation whose window has closed cannot be handed out any more; the module
    # offers to extend it instead.
    expired = sorted(
        [b for b in bookings if b.status == 'RESERVED' and b.ends_at <= now],
        key=lambda b: b.ends_at,
    )
    blocks = (
        (
            await db.execute(
                select(RentalBlock)
                .where(
                    RentalBlock.organization_id == org_id,
                    RentalBlock.starts_at <= now,
                    RentalBlock.ends_at > now,
                )
                .order_by(RentalBlock.ends_at)
            )
        )
        .scalars()
        .all()
    )
    # A repair the register opened is in service too, with no block and no date it is
    # back. A unit already covered by a running block is listed by that block, with the
    # date it promises.
    blocked_items = {block.item_id for block in blocks}
    in_repair = sorted(
        (
            asset
            for asset in fleet.assets
            if asset.status == 'MAINTENANCE' and asset.id not in blocked_items
        ),
        key=lambda asset: asset.name,
    )
    charges = await load_charges(
        db, org_id, [b.id for b in (*late, *pickups, *returns, *expired)]
    )
    partners = await core_api.partners.get_by_ids_async(
        db,
        org_id,
        [b.borrower_partner_id for b in late if b.borrower_partner_id is not None],
    )
    phones = {partner.id: partner.phone or None for partner in partners}

    def cards(listed: list[RentalBooking]) -> list[TodayItem]:
        return [_today_item(b, assets, charges, phones, now, tz) for b in listed]

    return TodayResponse(
        date=day_start,
        pickups_count=len(pickups),
        returns_count=len(returns),
        late_count=len(late),
        late=cards(late),
        pickups=cards(pickups),
        returns=cards(returns),
        expired_count=len(expired),
        expired=cards(expired),
        in_service=[block_schema(block, assets) for block in blocks],
        in_repair=[
            InRepairItem(
                item_id=asset.id,
                item_name=asset.name,
                item_serial_number=asset.serial_number,
            )
            for asset in in_repair
        ],
    )
