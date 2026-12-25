"""Standing orders: the same goods for a customer every so many days.

Each due day writes one order of the customer at that day's prices, confirmed or left as
an offer as the customer's terms say. A scheduled pass writes them; days missed while it
was not running are not made up one by one, only the latest of them. The days still to
come are the demand production plans ahead for.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DemandDTO, PartnerDTO
from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    get_current_lang,
    get_error_message,
    get_logger,
)
from app.core.public_api import core_api

from . import _workflow
from ._journal import journal_order
from ._orders import create_order, customer_terms, load_order
from ._pricing import (
    customer_currency,
    customer_order_currency,
    resolve_price,
)
from .models import SalesStandingLine, SalesStandingOrder
from .schemas import (
    OrderCreate,
    OrderLineInput,
    StandingIn,
    StandingLineOut,
    StandingOut,
    StandingProblem,
)

logger = get_logger(__name__)

ZERO = Decimal('0')


async def load_standing(
    db: AsyncSession, org_id: UUID, standing_id: UUID, *, for_update: bool = False
) -> SalesStandingOrder:
    statement = (
        select(SalesStandingOrder)
        .where(
            SalesStandingOrder.organization_id == org_id,
            SalesStandingOrder.id == standing_id,
        )
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    row = await db.scalar(statement)
    if row is None:
        raise EntityNotFoundError('sales_standing_order')
    return row


async def list_standing(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None = None
) -> list[SalesStandingOrder]:
    statement = select(SalesStandingOrder).where(
        SalesStandingOrder.organization_id == org_id
    )
    if partner_id is not None:
        statement = statement.where(SalesStandingOrder.partner_id == partner_id)
    rows = await db.scalars(
        statement.order_by(SalesStandingOrder.next_date, SalesStandingOrder.created_at)
    )
    return list(rows.all())


async def _lines(
    db: AsyncSession, org_id: UUID, partner_id: UUID, data: StandingIn
) -> list[SalesStandingLine]:
    """The lines as they will be written; each must be priceable today."""

    currency = await customer_currency(db, org_id, partner_id)
    lines: list[SalesStandingLine] = []
    for number, line in enumerate(data.lines, start=1):
        name, price = line.name, line.unit_price
        if line.product_template_id is not None:
            product = await core_api.product_templates.get_async(
                db, org_id, line.product_template_id
            )
            if product is None:
                raise EntityNotFoundError('product_template')
            name, price = product.name, None
            resolved = await resolve_price(
                db,
                org_id,
                partner_id=partner_id,
                product_template_id=product.id,
                quantity=line.quantity,
                currency=currency,
            )
            if resolved is None:
                raise ServiceRejectionError('sales_price_missing', line=product.name)
        elif not name:
            raise ServiceRejectionError('sales_line_needs_name')
        elif price is None:
            raise ServiceRejectionError('sales_price_missing', line=name)
        lines.append(
            SalesStandingLine(
                organization_id=org_id,
                line_number=number,
                product_template_id=line.product_template_id,
                name=name,
                quantity=line.quantity,
                unit_price=price,
            )
        )
    return lines


async def save_standing(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    data: StandingIn,
    user_id: UUID,
    standing: SalesStandingOrder | None = None,
) -> SalesStandingOrder:
    """Write a new standing order, or replace *standing* with what is sent."""

    if await core_api.partners.get_async(db, org_id, partner_id) is None:
        raise EntityNotFoundError('partner')
    if data.next_date < await core_api.organizations.today_async(db, org_id):
        raise ServiceRejectionError('sales_standing_starts_in_past')
    lines = await _lines(db, org_id, partner_id, data)
    if standing is None:
        standing = SalesStandingOrder(
            organization_id=org_id, partner_id=partner_id, lines=[]
        )
        db.add(standing)
    else:
        standing.version += 1
    standing.every_days = data.every_days
    standing.next_date = data.next_date
    standing.end_date = data.end_date
    standing.problem = None
    standing.created_by = user_id
    standing.lines = lines
    await db.flush()
    return standing


def _ended(standing: SalesStandingOrder) -> bool:
    return standing.end_date is not None and standing.next_date > standing.end_date


def _sentence(problem: str | None) -> str | None:
    if problem is None:
        return None
    stored = json.loads(problem)
    return get_error_message(stored['key'], get_current_lang(), **stored['params'])


def _problem(exc: ServiceRejectionError | EntityNotFoundError) -> str:
    """What went wrong, kept as a key so each reader gets it in their language."""

    if isinstance(exc, ServiceRejectionError):
        params = {name: str(value) for name, value in exc.kwargs.items()}
        return json.dumps({'key': exc.key, 'params': params})
    return json.dumps({'key': f'{exc.resource}_not_found', 'params': {}})


def _inactive(partner: PartnerDTO | None) -> bool:
    return partner is not None and not partner.is_active


def _reason(
    standing: SalesStandingOrder, partner: PartnerDTO | None, today: date
) -> str | None:
    """Why *standing* needs a person, or None.

    An inactive customer is read off the partner, not stored: the reason goes the
    moment the customer is active again.
    """

    if _inactive(partner) and standing.next_date <= today and not _ended(standing):
        return get_error_message('sales_standing_customer_inactive', get_current_lang())
    return _sentence(standing.problem)


async def standing_out(
    db: AsyncSession, org_id: UUID, partner_id: UUID, rows: list[SalesStandingOrder]
) -> list[StandingOut]:
    """The standing orders of one customer as the client reads them."""

    partner = await core_api.partners.get_async(db, org_id, partner_id)
    today = await core_api.organizations.today_async(db, org_id)
    return [
        StandingOut(
            id=row.id,
            partner_id=row.partner_id,
            every_days=row.every_days,
            next_date=row.next_date,
            end_date=row.end_date,
            ended=_ended(row),
            problem=_reason(row, partner, today),
            version=row.version,
            lines=[StandingLineOut.model_validate(line) for line in row.lines],
        )
        for row in rows
    ]


async def standing_problems(db: AsyncSession, org_id: UUID) -> list[StandingProblem]:
    """The standing orders whose last due order needs a person."""

    today = await core_api.organizations.today_async(db, org_id)
    rows = await db.scalars(
        select(SalesStandingOrder)
        .where(
            SalesStandingOrder.organization_id == org_id,
            or_(
                SalesStandingOrder.problem.is_not(None),
                SalesStandingOrder.next_date <= today,
            ),
        )
        .order_by(SalesStandingOrder.next_date)
    )
    found: list[StandingProblem] = []
    for row in rows.all():
        partner = await core_api.partners.get_async(db, org_id, row.partner_id)
        problem = _reason(row, partner, today)
        if problem is None:
            continue
        found.append(
            StandingProblem(
                partner_id=row.partner_id,
                partner_name=partner.name if partner else None,
                problem=problem,
            )
        )
    return found


async def write_due_order(db: AsyncSession, org_id: UUID, standing_id: UUID) -> None:
    """Write the order *standing_id* owes today, when it owes one.

    A day the order cannot be written on (a product with no price any more, an inactive
    customer) stays due and says why; an order that cannot be confirmed is left as an
    offer and says why. The caller commits.
    """

    standing = await load_standing(db, org_id, standing_id, for_update=True)
    today = await core_api.organizations.today_async(db, org_id)
    step = timedelta(days=standing.every_days)
    if standing.next_date > today:
        return
    while standing.next_date + step <= today:
        standing.next_date += step
    due, user_id = standing.next_date, standing.created_by
    if _ended(standing):
        return
    partner = await core_api.partners.get_async(db, org_id, standing.partner_id)
    if _inactive(partner):
        return
    terms = await customer_terms(db, org_id, standing.partner_id)
    as_offer = bool(terms and terms.standing_as_offer)
    currency = await customer_order_currency(db, org_id, standing.partner_id)
    data = OrderCreate(
        partner_id=standing.partner_id,
        promised_date=today,
        currency=currency,
        as_offer=as_offer,
        lines=[
            OrderLineInput(
                product_template_id=line.product_template_id,
                name=None if line.product_template_id else line.name,
                quantity=line.quantity,
                unit_price=line.unit_price,
            )
            for line in standing.lines
        ],
    )
    await db.flush()
    try:
        async with db.begin_nested():
            order_id = (
                await create_order(db, org_id, user_id, data, origin='standing')
            ).id
    except (ServiceRejectionError, EntityNotFoundError) as exc:
        standing = await load_standing(db, org_id, standing_id)
        standing.problem = _problem(exc)
        await db.flush()
        return

    problem = None
    confirmed = False
    if not as_offer and user_id is not None:
        try:
            async with db.begin_nested():
                await _workflow.confirm_order(db, org_id, order_id, user_id)
            confirmed = True
        except ServiceRejectionError as exc:
            problem = _problem(exc)
    standing = await load_standing(db, org_id, standing_id)
    standing.problem = problem
    standing.next_date = due + step
    await journal_order(
        db,
        org_id,
        user_id,
        'create',
        await load_order(db, org_id, order_id),
        origin='standing',
        confirmed=confirmed,
    )
    await db.flush()


async def due_standing_ids(db: AsyncSession, org_id: UUID) -> list[UUID]:
    today = await core_api.organizations.today_async(db, org_id)
    rows = await db.scalars(
        select(SalesStandingOrder.id).where(
            SalesStandingOrder.organization_id == org_id,
            SalesStandingOrder.next_date <= today,
            or_(
                SalesStandingOrder.end_date.is_(None),
                SalesStandingOrder.next_date <= SalesStandingOrder.end_date,
            ),
        )
    )
    return list(rows.all())


async def coming_demand(
    db: AsyncSession, org_id: UUID, date_from: date, date_to: date
) -> list[DemandDTO]:
    """What standing orders will ask for between two days, not yet written as orders."""

    demand: list[DemandDTO] = []
    for standing in await list_standing(db, org_id):
        partner = await core_api.partners.get_async(db, org_id, standing.partner_id)
        if _inactive(partner):
            continue
        last = min(date_to, standing.end_date or date_to)
        day = standing.next_date
        while day <= last:
            for line in standing.lines:
                if day < date_from or line.product_template_id is None:
                    continue
                product = await core_api.product_templates.get_async(
                    db, org_id, line.product_template_id
                )
                if product is None:
                    continue
                demand.append(
                    DemandDTO(
                        product_template_id=product.id,
                        day=day,
                        quantity=line.quantity,
                        note=partner.name if partner else None,
                    )
                )
            day += timedelta(days=standing.every_days)
    return demand
