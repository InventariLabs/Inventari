"""An order sent through a link, changed, and taken back.

The sends of one link wait for each other on its row, so the same key twice is
one order.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    after_commit,
    catalogue_status_refusal,
    utc_now,
)
from app.core.public_api import core_api
from app.modules.sales.sales_api import sales_api
from app.modules.sales.schemas import Asked

from . import _mails
from ._days import delivers_on, latest_day
from ._links import (
    ORDERS_READ,
    journal,
    link_address,
    own_currency,
    token_of,
)
from ._settings import earliest_for, now_for, read_settings
from ._visit import Visit, live_visit, offered, order_lines, refuse_amount
from .models import OrderLink, OrderLinkOrder
from .schemas import SendOrder, SentOrder

#: Whoever may save a sales order is told that one arrived.
TOLD = 'sales:write'


async def _lock_link(db: AsyncSession, found: Visit) -> None:
    """Take the link's row, and see that it still opens."""

    link = await db.scalar(
        select(OrderLink)
        .where(OrderLink.organization_id == found.org_id, OrderLink.id == found.link.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if link is None or link.status != 'ACTIVE':
        raise catalogue_status_refusal('order_link_dead', 410)


def _same_request(asked: Asked | None, data: SendOrder) -> bool:
    """Whether this key was first sent with exactly these contents."""

    if asked is None:
        return False
    return (
        asked.wanted_date == data.wanted_date
        and asked.customer_reference == data.customer_reference
        and asked.note == data.note
        and sorted(
            (str(line.product_template_id), line.quantity) for line in asked.lines
        )
        == sorted((str(line.product_id), line.quantity) for line in data.lines)
    )


async def send_order(
    db: AsyncSession,
    token: str | None,
    data: SendOrder,
    *,
    lang: str,
    client_address: str | None,
) -> SentOrder:
    """Write the waiting order, once per key, and tell both sides.

    An order that ``replaces`` a waiting one takes it back in the same
    transaction: where the seller answered it first, nothing is written.
    """

    found = await live_visit(db, token)
    org_id, partner = found.org_id, found.partner
    await _lock_link(db, found)
    receipt = await _mails.mailable(db, org_id, partner.email)
    written = await db.scalar(
        select(OrderLinkOrder)
        .where(
            OrderLinkOrder.organization_id == org_id,
            OrderLinkOrder.partner_id == partner.id,
            OrderLinkOrder.submit_key == data.key,
        )
        .with_for_update()
    )
    if written is not None:
        asked = await sales_api.submitted_request_async(
            db, org_id, written.order_id, partner_id=partner.id
        )
        if not _same_request(asked, data):
            raise catalogue_status_refusal('order_link_order_changed', 409)
        return SentOrder(
            order_id=written.order_id,
            number=written.number,
            receipt_mailed=receipt is not None,
        )

    settings = await read_settings(db, org_id)
    earliest = earliest_for(settings, await now_for(db, org_id))
    latest = latest_day(earliest)
    if data.wanted_date < earliest:
        refused = catalogue_status_refusal('order_link_day_passed', 409)
        # The page offers this day in one press instead of reading the sentence.
        detail: Any = refused.detail
        detail['earliest_day'] = earliest.isoformat()
        raise refused
    if data.wanted_date > latest:
        refused = catalogue_status_refusal('order_link_day_too_far', 409)
        detail = refused.detail
        detail['latest_day'] = latest.isoformat()
        raise refused
    if not delivers_on(data.wanted_date, settings.delivery_days):
        refused = catalogue_status_refusal('order_link_day_passed', 409)
        detail = refused.detail
        detail['earliest_day'] = earliest.isoformat()
        raise refused
    await offered(db, found, data.lines)
    priced = await sales_api.price_basket_async(
        db, org_id, partner.id, order_lines(data.lines)
    )
    refuse_amount(priced.total_gross)
    replaced = (
        await _take_back(db, found, data.replaces)
        if data.replaces is not None
        else None
    )

    submitted = await sales_api.submit_order_async(
        db,
        org_id,
        partner_id=partner.id,
        lines=order_lines(data.lines),
        customer_reference=data.customer_reference,
        note=data.note,
        wanted_date=data.wanted_date,
        key=data.key,
        language=lang,
    )
    db.add(
        OrderLinkOrder(
            organization_id=org_id,
            partner_id=partner.id,
            link_id=found.link.id,
            order_id=submitted.id,
            number=submitted.number,
            submit_key=data.key,
        )
    )
    found.link.last_used_at = utc_now()
    await db.flush()
    await journal(
        db,
        org_id,
        None,
        partner,
        'order_received',
        meta_data={'ip': client_address} if client_address else None,
        number=submitted.number,
    )

    # The order as stored: its prices are the server's own.
    order = next(
        o
        for o in await sales_api.partner_orders_async(
            db, org_id, partner.id, limit=ORDERS_READ
        )
        if o.id == submitted.id
    )
    product_ids = [
        line.product_template_id
        for line in order.lines
        if line.line_gross is not None and line.product_template_id is not None
    ]
    units = await core_api.product_templates.names_and_units_async(
        db, org_id, product_ids
    )
    summary = _mails.OrderedSummary(
        number=order.number,
        lines=[
            _mails.OrderedLine(
                line.name,
                line.quantity,
                line.line_gross,
                units.get(line.product_template_id, ('', None))[1]
                if line.product_template_id is not None
                else None,
            )
            for line in order.lines
            if line.line_gross is not None
        ],
        total_gross=order.total_gross,
        taxed=priced.total_tax != 0,
        currency=order.currency or await own_currency(db, org_id) or '',
        wanted_date=order.wanted_date,
        reference=order.customer_reference,
        note=order.note,
    )
    if receipt is not None:
        await _mails.mail_received(
            db, org_id, receipt, summary, link_address(token_of(found.link)), lang
        )
        await sales_api.add_order_history_async(
            db, org_id, order.id, kind='receipt_mailed', email=receipt
        )
    await _tell_the_team(db, org_id, partner.name, order.number, order.id, replaced)
    if settings.seller_email:
        await _mails.mail_seller(
            db,
            org_id,
            settings.seller_email,
            partner.name,
            summary,
            order.id,
            settings.seller_email_language,
            replaced,
        )
    return SentOrder(
        order_id=order.id, number=order.number, receipt_mailed=receipt is not None
    )


async def _tell_the_team(
    db: AsyncSession,
    org_id: UUID,
    customer: str,
    number: str,
    order_id: UUID,
    replaced: str | None,
) -> None:
    """A notification to each person who may confirm, sent once committed."""

    holders = await core_api.roles.holders_of_permission_async(
        db, organization_id=org_id, permission=TOLD
    )
    people = await core_api.users.get_by_ids_async(db, org_id, list(holders))
    if not people:
        return
    localize = core_api.notifications.localize
    notices = []
    for person in people:
        notice = await core_api.notifications.create_async(
            db,
            person.id,
            localize(_mails.notice_texts('notice_title'), customer=customer),
            localize(
                _mails.notice_texts('notice_body_replaces'),
                number=number,
                replaced=replaced,
            )
            if replaced
            else localize(_mails.notice_texts('notice_body'), number=number),
            link=f'/sales/orders/{order_id}',
            meta_data={'order_id': str(order_id)},
        )
        if notice is not None:
            notices.append(notice)

    async def _publish() -> None:
        await core_api.notifications.publish_async(db, notices)

    after_commit(db, _publish)
    await sales_api.add_order_history_async(
        db,
        org_id,
        order_id,
        kind='team_notified',
        names=sorted(person.full_name or person.email for person in people),
    )


async def withdraw(db: AsyncSession, token: str | None, order_id: UUID) -> None:
    """Take back an order of this link's customer that still waits."""

    await _take_back(db, await live_visit(db, token), order_id)


async def _take_back(db: AsyncSession, found: Visit, order_id: UUID) -> str:
    """Withdraw the customer's waiting order and journal it; its number."""

    try:
        taken = await sales_api.withdraw_order_async(
            db, found.org_id, order_id, partner_id=found.partner.id
        )
    except EntityNotFoundError:
        raise catalogue_status_refusal('order_link_order_not_found', 404) from None
    except ServiceRejectionError:
        orders = await sales_api.partner_orders_async(
            db, found.org_id, found.partner.id, limit=ORDERS_READ
        )
        state = next((o.state for o in orders if o.id == order_id), None)
        if state in ('confirmed', 'partly_shipped', 'shipped', 'closed'):
            raise catalogue_status_refusal('order_link_order_confirmed', 409) from None
        raise catalogue_status_refusal('order_link_order_closed', 409) from None
    await journal(
        db,
        found.org_id,
        None,
        found.partner,
        'order_withdrawn',
        number=taken.number,
    )
    return taken.number
