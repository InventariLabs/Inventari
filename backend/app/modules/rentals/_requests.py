"""Requests sent through the customer page: sent, answered, and in time deleted.

A request holds no unit. It becomes a booking only when a person saves one from it.
Nothing about who asked is written to the journal, so deleting a request deletes it.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, tzinfo
from itertools import groupby, pairwise
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import (
    NotFoundException,
    PaginatedResponse,
    PublicLinks,
    PublicLinkVisit,
    ServiceRejectionError,
    get_current_lang,
    public_page_owner,
    unknown_public_link,
)
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO

from . import _catalogue, service
from ._answers import days_text, message_text, send_answer
from ._availability import Fleet, World, load_fleet, load_world
from ._charges import figures, line_name, load_charge
from .models import RentalRequest, RentalRequestLine
from .schemas_catalogue import (
    PublicRequest,
    PublicRequestLine,
    RentalRequestAnswer,
    RentalRequestDetail,
    RentalRequestSchema,
    RequestClash,
    RequestIn,
    RequestLineSchema,
    RequestSent,
)

Rows = dict[str, list[EquipmentAssetDTO]]

#: The page of one request, for the customer who sent it.
REQUEST_LINKS = PublicLinks('rentals', page='/public/rentals/request')
#: How many requests may wait for an answer: from one contact, and in all.
MAX_WAITING_PER_CONTACT = 3
MAX_WAITING = 100
#: How long a closed request is kept.
KEPT_AFTER_CLOSING = timedelta(days=30)
#: The fewest digits two phone numbers must end alike in to be taken for one.
_PHONE_DIGITS = 7


def _digits(phone: str | None) -> str:
    return ''.join(char for char in phone or '' if char.isdigit())


def _same_phone(one: str | None, other: str | None) -> bool:
    """Whether two numbers are one, with or without a country code."""
    left, right = _digits(one), _digits(other)
    if min(len(left), len(right)) < _PHONE_DIGITS:
        return bool(left) and left == right
    return left.endswith(right) or right.endswith(left)


def _same_email(one: str | None, other: str | None) -> bool:
    return bool(one) and bool(other) and str(one).casefold() == str(other).casefold()


async def _load(
    db: AsyncSession, org_id: UUID, request_id: UUID, *, for_update: bool = False
) -> RentalRequest | None:
    statement = (
        select(RentalRequest)
        .where(
            RentalRequest.id == request_id,
            RentalRequest.organization_id == org_id,
        )
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    found: RentalRequest | None = await db.scalar(statement)
    return found


async def _require(
    db: AsyncSession, org_id: UUID, request_id: UUID, *, for_update: bool = False
) -> RentalRequest:
    request = await _load(db, org_id, request_id, for_update=for_update)
    if request is None:
        raise NotFoundException('rental_request', get_current_lang())
    return request


def _journal_days(request: RentalRequest) -> str:
    return f'{request.start_date.isoformat()} – {request.end_date.isoformat()}'


async def _journal(
    db: AsyncSession,
    request: RentalRequest,
    user_id: UUID | None,
    action: AuditAction,
) -> None:
    await core_api.audit_log.log_action_async(
        db,
        organization_id=request.organization_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.RENTAL_REQUEST,
        target_id=request.id,
        snapshot={
            'name': _journal_days(request),
            'status': request.status,
            'things': [f'{line.name} × {line.quantity}' for line in request.lines],
        },
    )


async def _page_token(db: AsyncSession, request: RentalRequest) -> str:
    state = await REQUEST_LINKS.issue_async(
        db,
        request.organization_id,
        request.id,
        user_id=None,
        name=_journal_days(request),
    )
    if state.url is None:
        raise ServiceRejectionError('rental_request_link_unreadable')
    return state.url.partition('#')[2]


# --- the customer ---


async def _refuse_a_flood(
    db: AsyncSession,
    org_id: UUID,
    data: RequestIn,
    wanted: set[tuple[str, int]],
) -> None:
    waiting = (
        await db.scalars(
            select(RentalRequest).where(
                RentalRequest.organization_id == org_id,
                RentalRequest.status == 'WAITING',
            )
        )
    ).all()
    mine = [
        request
        for request in waiting
        if _same_phone(request.phone, data.phone)
        or _same_email(request.email, data.email)
    ]
    for request in mine:
        if (request.start_date, request.end_date) == (
            data.start_date,
            data.end_date,
        ) and {(line.key, line.quantity) for line in request.lines} == wanted:
            raise ServiceRejectionError('rental_request_already_sent')
    if len(mine) >= MAX_WAITING_PER_CONTACT or len(waiting) >= MAX_WAITING:
        raise ServiceRejectionError('rental_request_too_many')


async def submit(
    db: AsyncSession, visit: PublicLinkVisit, data: RequestIn
) -> RequestSent:
    shelf = await _catalogue.shelf_of(db, visit)
    org_id = shelf.org_id
    await acquire_advisory_lock(db, f'rentals:requests:{org_id}')
    sent_before = await db.scalar(
        select(RentalRequest).where(
            RentalRequest.organization_id == org_id,
            RentalRequest.submission_id == data.submission_id,
        )
    )
    if sent_before is not None:
        return RequestSent(token=await _page_token(db, sent_before))
    if data.delivery and not shelf.settings.delivery_offered:
        raise ServiceRejectionError('rental_request_no_delivery')
    asked = await _catalogue.judge(db, shelf, data)
    for _thing_id, _key, name, quantity, free in asked.lines:
        if quantity > free:
            raise ServiceRejectionError('rental_request_not_free', name=name)
    await _refuse_a_flood(
        db, org_id, data, {(line[1], line[3]) for line in asked.lines}
    )

    request = RentalRequest(
        organization_id=org_id,
        submission_id=data.submission_id,
        status='WAITING',
        is_company=data.company,
        name=data.name,
        tax_id=data.tax_id,
        phone=data.phone,
        email=data.email,
        delivery=data.delivery,
        delivery_address=data.delivery_address,
        note=data.note,
        language=get_current_lang(),
        start_date=data.start_date,
        end_date=data.end_date,
        currency=asked.estimate.currency,
        total=asked.estimate.total,
        deposit=asked.estimate.deposit,
        partly_priced=asked.estimate.partly_priced,
        lines=[
            RentalRequestLine(
                organization_id=org_id,
                position=position,
                key=key,
                name=name,
                quantity=quantity,
            )
            for position, (_, key, name, quantity, _) in enumerate(asked.lines)
        ],
    )
    db.add(request)
    await db.flush()
    return RequestSent(token=await _page_token(db, request))


async def _visited(
    db: AsyncSession, visit: PublicLinkVisit, *, for_update: bool = False
) -> RentalRequest:
    request = await _load(
        db, visit.organization_id, visit.record_id, for_update=for_update
    )
    if request is None:
        raise unknown_public_link()
    return request


async def public_request(db: AsyncSession, visit: PublicLinkVisit) -> PublicRequest:
    request = await _visited(db, visit)
    org_id = visit.organization_id
    settings = await _catalogue.settings_of(db, org_id)
    by_email = request.email and await core_api.email.can_send_async(db, org_id)
    page = PublicRequest(
        owner=await visit.page_owner(db),
        phone=settings.phone,
        status=request.status,
        name=request.name,
        start_date=request.start_date,
        end_date=request.end_date,
        delivery=request.delivery,
        delivery_address=request.delivery_address,
        lines=[
            PublicRequestLine(name=line.name, quantity=line.quantity)
            for line in request.lines
        ],
        currency=request.currency,
        answer_to=request.email if by_email else None,
    )
    if settings.show_prices:
        page.total, page.deposit = request.total, request.deposit
        page.partly_priced = request.partly_priced
    if request.status == 'WAITING':
        if request.start_date < await _catalogue.today_of(db, org_id):
            page.status = 'EXPIRED'
    if request.status == 'ACCEPTED':
        return await _describe_booking(db, request, page)
    return page


async def _describe_booking(
    db: AsyncSession, request: RentalRequest, page: PublicRequest
) -> PublicRequest:
    """The accepted request as its booking now stands.

    An address the agreement went to is shown only when the request gave it: the
    client the organization booked it for may be matched by a phone number, which
    anyone can type.
    """
    org_id = request.organization_id
    page.partly_priced = False
    booking = (
        await service.find_booking(db, org_id, request.booking_id)
        if request.booking_id is not None
        else None
    )
    if booking is None or booking.status == 'CANCELLED':
        page.status, page.total, page.deposit = 'CANCELLED', None, None
        return page
    fleet = await load_fleet(db, org_id)
    tz = await core_api.organizations.timezone_async(db, org_id)
    page.start_date = booking.starts_at.astimezone(tz).date()
    page.end_date = booking.ends_at.astimezone(tz).date()
    page.lines = [
        PublicRequestLine(name=line_name(line, fleet.named), quantity=line.quantity)
        for line in booking.lines
    ]
    charge = await load_charge(db, org_id, booking.id)
    if charge is None:
        page.total = page.deposit = None
        return page
    now = figures(charge, booking, fleet.named, tz)
    page.currency, page.total, page.deposit = charge.currency, now.total, now.deposit
    if not _same_email(charge.link_sent_to, request.email):
        return page
    return page.model_copy(update={'agreement_sent_to': charge.link_sent_to})


async def withdraw(db: AsyncSession, visit: PublicLinkVisit) -> PublicRequest:
    """Call the request off and forget who sent it; a second press changes nothing."""
    request = await _visited(db, visit, for_update=True)
    if request.status != 'WITHDRAWN':
        if request.status != 'WAITING':
            raise ServiceRejectionError('rental_request_closed')
        request.status = 'WITHDRAWN'
        request.closed_at = datetime.now(UTC)
        request.name = request.tax_id = request.phone = request.email = None
        request.delivery_address = request.note = None
        await db.flush()
        await _journal(db, request, None, AuditAction.UPDATE)
    return await public_request(db, visit)


# --- the organization ---


def _schema(
    request: RentalRequest,
    rows: Rows,
    clashes: list[RequestClash],
) -> RentalRequestSchema:
    lines = []
    for line in request.lines:
        units = rows.get(line.key)
        booked = _catalogue.booking_line(units, line.quantity) if units else None
        lines.append(
            RequestLineSchema(
                name=line.name,
                quantity=line.quantity,
                model=booked.model if booked else None,
                item_id=booked.item_id if booked else None,
            )
        )
    return RentalRequestSchema(
        **{
            name: getattr(request, name)
            for name in RentalRequestSchema.model_fields
            if name not in ('lines', 'clashes')
        },
        lines=lines,
        clashes=clashes,
    )


async def _clashes(
    db: AsyncSession,
    org_id: UUID,
    fleet: Fleet,
    rows: Rows,
    waiting: list[RentalRequest],
) -> dict[UUID, list[RequestClash]]:
    """Where the waiting requests together ask for more than is free."""
    today = await _catalogue.today_of(db, org_id)
    open_ones = [request for request in waiting if request.end_date >= today]
    if not open_ones:
        return {}
    tz = await core_api.organizations.timezone_async(db, org_id)
    starts_at, ends_at = _catalogue.day_window(
        tz,
        min(request.start_date for request in open_ones),
        max(request.end_date for request in open_ones),
    )
    world = await load_world(
        db, org_id, starts_at, ends_at, fleet=fleet, cover_bookings=True
    )
    short: dict[str, list[RequestClash]] = {}
    found: dict[UUID, list[RequestClash]] = {}
    for request in open_ones:
        for line in request.lines:
            units = rows.get(line.key)
            if units is None:
                continue
            if line.key not in short:
                short[line.key] = _short_stretches(world, tz, units, line, open_ones)
            clash = _clash_of(world, tz, units, request, line, short[line.key])
            if clash is not None:
                found.setdefault(request.id, []).append(clash)
    return found


def _short_stretches(
    world: World,
    tz: tzinfo,
    units: list[EquipmentAssetDTO],
    thing: RentalRequestLine,
    open_ones: list[RentalRequest],
) -> list[RequestClash]:
    """The days on which the requests for one thing ask for more than is free.

    The days are cut wherever a request begins or ends, so each stretch has one set
    of requests asking on every day of it.
    """
    asking = [
        (request, line.quantity)
        for request in open_ones
        for line in request.lines
        if line.key == thing.key
    ]
    one_day = timedelta(days=1)
    cuts = sorted(
        {request.start_date for request, _ in asking}
        | {request.end_date + one_day for request, _ in asking}
    )
    short = []
    for first, after in pairwise(cuts):
        last = after - one_day
        here = [
            quantity
            for request, quantity in asking
            if request.start_date <= first and last <= request.end_date
        ]
        free = _least_free_days(world, tz, units, first, last, sum(here))
        if free is not None:
            short.append(
                RequestClash(
                    name=thing.name,
                    start_date=free[0],
                    end_date=free[1],
                    requests=len(here),
                    asked=sum(here),
                    free=free[2],
                )
            )
    return short


def _least_free_days(
    world: World,
    tz: tzinfo,
    units: list[EquipmentAssetDTO],
    first: date,
    last: date,
    asked: int,
) -> tuple[date, date, int] | None:
    """The first days in a row with the fewest free, where that is under *asked*."""

    def free_on(start: date, end: date) -> int:
        return _catalogue.free_units(
            world, units, *_catalogue.day_window(tz, start, end)
        )

    # What is free for the whole stretch is free on each day of it.
    if asked <= free_on(first, last):
        return None
    days = [first + timedelta(days=ahead) for ahead in range((last - first).days + 1)]
    free = [free_on(day, day) for day in days]
    least = min(free)
    if asked <= least:
        return None
    start = free.index(least)
    run = next(iter(groupby(free[start:])))[1]
    return days[start], days[start + len(list(run)) - 1], least


def _clash_of(
    world: World,
    tz: tzinfo,
    units: list[EquipmentAssetDTO],
    request: RentalRequest,
    line: RentalRequestLine,
    short: list[RequestClash],
) -> RequestClash | None:
    """The request's worst days, or its own days when no booking fits all of them."""
    within = [
        clash
        for clash in short
        if request.start_date <= clash.start_date and clash.end_date <= request.end_date
    ]
    if within:
        return max(within, key=lambda clash: clash.asked - clash.free)
    window = _catalogue.day_window(tz, request.start_date, request.end_date)
    free = _catalogue.free_units(world, units, *window)
    if line.quantity <= free:
        return None
    return RequestClash(
        name=line.name,
        start_date=request.start_date,
        end_date=request.end_date,
        requests=1,
        asked=line.quantity,
        free=free,
    )


async def list_requests(
    db: AsyncSession, org_id: UUID, *, closed: bool, limit: int, offset: int
) -> PaginatedResponse[RentalRequestSchema]:
    """The waiting requests by pick-up day, or the closed ones, latest first."""
    wanted = (
        RentalRequest.status != 'WAITING'
        if closed
        else RentalRequest.status == 'WAITING'
    )
    scope = (RentalRequest.organization_id == org_id, wanted)
    total = await db.scalar(
        select(func.count()).select_from(RentalRequest).where(*scope)
    )
    order = (
        (RentalRequest.closed_at.desc(), RentalRequest.id)
        if closed
        else (RentalRequest.start_date, RentalRequest.created_at, RentalRequest.id)
    )
    page = list(
        await db.scalars(
            select(RentalRequest)
            .where(*scope)
            .order_by(*order)
            .limit(limit)
            .offset(offset)
        )
    )
    fleet = await load_fleet(db, org_id)
    rows = _catalogue.fleet_rows(fleet)
    clashes: dict[UUID, list[RequestClash]] = {}
    if page and not closed:
        everyone = list(await db.scalars(select(RentalRequest).where(*scope)))
        clashes = await _clashes(db, org_id, fleet, rows, everyone)
    return PaginatedResponse.from_slice(
        [_schema(request, rows, clashes.get(request.id, [])) for request in page],
        offset,
        limit,
        total or 0,
    )


async def _client_of(db: AsyncSession, request: RentalRequest) -> UUID | None:
    """The client the request's tax number, else e-mail, else phone belongs to."""
    partners = await core_api.partners.list_async(
        db, request.organization_id, limit=10_000
    )

    def number(value: str | None) -> str:
        return ''.join(char for char in value or '' if char.isalnum()).casefold()

    tests = (
        lambda p: number(request.tax_id) and number(p.tax_id) == number(request.tax_id),
        lambda p: _same_email(p.email, request.email),
        lambda p: _same_phone(p.phone, request.phone),
    )
    for matches in tests:
        for partner in partners:
            if matches(partner):
                return partner.id
    return None


async def get_request(
    db: AsyncSession, org_id: UUID, request_id: UUID
) -> RentalRequestDetail:
    request = await _require(db, org_id, request_id)
    fleet = await load_fleet(db, org_id)
    rows = _catalogue.fleet_rows(fleet)
    clashes: list[RequestClash] = []
    if request.status == 'WAITING':
        waiting = list(
            await db.scalars(
                select(RentalRequest).where(
                    RentalRequest.organization_id == org_id,
                    RentalRequest.status == 'WAITING',
                )
            )
        )
        clashes = (await _clashes(db, org_id, fleet, rows, waiting)).get(request.id, [])
    return RentalRequestDetail(
        **_schema(request, rows, clashes).model_dump(),
        client_id=await _client_of(db, request),
    )


async def _answer_parts(
    db: AsyncSession, request: RentalRequest
) -> tuple[str, str, str | None]:
    """The shop's name, the days answered and the address of the request's page."""
    org_id = request.organization_id
    first, last = request.start_date, request.end_date
    if request.status == 'ACCEPTED' and request.booking_id is not None:
        booking = await service.find_booking(db, org_id, request.booking_id)
        if booking is not None:
            tz = await core_api.organizations.timezone_async(db, org_id)
            first = booking.starts_at.astimezone(tz).date()
            last = booking.ends_at.astimezone(tz).date()
    shop = (await public_page_owner(db, org_id)).name
    state = await REQUEST_LINKS.read_async(db, org_id, request.id)
    return shop, days_text(first, last, request.language), state.url


async def answer(
    db: AsyncSession, org_id: UUID, request_id: UUID
) -> RentalRequestAnswer:
    request = await _require(db, org_id, request_id)
    if request.status not in ('ACCEPTED', 'DECLINED'):
        raise ServiceRejectionError('rental_request_not_answered')
    shop, days, url = await _answer_parts(db, request)
    return RentalRequestAnswer(
        emailed=request.emailed_at is not None,
        name=request.name,
        email=request.email,
        phone=request.phone,
        message=message_text(
            accepted=request.status == 'ACCEPTED',
            shop=shop,
            days=days,
            url=url,
            lang=request.language,
        ),
    )


async def _email_answer(db: AsyncSession, request: RentalRequest) -> None:
    if not request.email:
        return
    shop, days, url = await _answer_parts(db, request)
    sent = await send_answer(
        db,
        request.organization_id,
        request.email,
        accepted=request.status == 'ACCEPTED',
        shop=shop,
        days=days,
        url=url,
        lang=request.language,
    )
    if sent:
        request.emailed_at = datetime.now(UTC)
        await db.flush()


async def claim(db: AsyncSession, org_id: UUID, request_id: UUID) -> RentalRequest:
    """The waiting request, locked, for the booking about to be saved from it."""
    request = await _require(db, org_id, request_id, for_update=True)
    if request.status != 'WAITING':
        raise ServiceRejectionError('rental_request_closed')
    return request


async def _close(
    db: AsyncSession, request: RentalRequest, status: str, user: UserContextDTO
) -> None:
    request.status = status
    request.closed_at = datetime.now(UTC)
    await db.flush()
    await _journal(db, request, user.id, AuditAction.UPDATE)
    await _email_answer(db, request)


async def accept(
    db: AsyncSession,
    request: RentalRequest,
    booking_id: UUID,
    user: UserContextDTO,
) -> None:
    request.booking_id = booking_id
    await _close(db, request, 'ACCEPTED', user)


async def decline(
    db: AsyncSession, org_id: UUID, request_id: UUID, user: UserContextDTO
) -> RentalRequestAnswer:
    request = await claim(db, org_id, request_id)
    await _close(db, request, 'DECLINED', user)
    return await answer(db, org_id, request_id)


async def remove(
    db: AsyncSession, org_id: UUID, request_id: UUID, user: UserContextDTO
) -> None:
    request = await _require(db, org_id, request_id, for_update=True)
    await _journal(db, request, user.id, AuditAction.HARD_DELETE)
    await db.delete(request)
    await db.flush()


# --- the scheduled pass ---


async def close_and_delete_async(db: AsyncSession, now: datetime | None = None) -> None:
    """Expire what nobody answered by its pick-up day; delete what closed long ago.

    Every organization's, the module switched on or not: the time a customer was
    told their request is kept does not wait for that.
    """
    now = now or datetime.now(UTC)
    for organization in await core_api.organizations.list_all_async(db):
        today = await _catalogue.today_of(db, organization.id)
        await db.execute(
            update(RentalRequest)
            .where(
                RentalRequest.organization_id == organization.id,
                RentalRequest.status == 'WAITING',
                RentalRequest.start_date < today,
            )
            .values(status='EXPIRED', closed_at=now)
        )
        await db.execute(
            delete(RentalRequest).where(
                RentalRequest.organization_id == organization.id,
                RentalRequest.closed_at < now - KEPT_AFTER_CLOSING,
            )
        )
    await db.flush()
