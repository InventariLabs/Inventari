"""A customer's link: issued, mailed, copied, replaced and switched off.

One link per customer opens the page. The row is locked for every change, so
two sellers pressing at once leave one active link.
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, PartnerDTO
from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    acquire_advisory_lock,
)
from app.core.public_api import core_api
from app.modules.sales.sales_api import sales_api
from app.modules.sales.schemas import CustomerOrder

from . import _mails
from .models import OrderLink, OrderLinkOrder
from .schemas import (
    LinkDetail,
    LinkHistoryEntry,
    LinkOrder,
    LinkRow,
    LinkState,
    PartnerLink,
)

MODULE = 'order_link'
_BLOCKED = {'no_email': 'order_link_no_email', 'no_mail': 'order_link_no_mail'}
#: How far back a customer's orders are read to match them with the link's.
ORDERS_READ = 100


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def link_address(token: str) -> str:
    """The token sits in the fragment, which no server is ever sent."""

    return f'{core_api.settings.public_address()}/public/order#{token}'


def token_of(link: OrderLink) -> str:
    return core_api.secrets.decrypt_for_module(MODULE, link.token_sealed)


def _masked(link: OrderLink) -> str:
    address = core_api.settings.public_address().split('://', 1)[-1]
    return f'{address}/public/order#{token_of(link)[:4]}{"•" * 8}'


async def journal(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    partner: PartnerDTO,
    act: str,
    *,
    meta_data: dict[str, object] | None = None,
    **snapshot: str | None,
) -> None:
    """One entry for a link's event, naming the customer it belongs to."""

    if user_id is None:
        # The customer acted through the link on the public page: there is no
        # account to name, and the actor says where the action came from.
        meta_data = {**(meta_data or {}), 'actor': {'type': 'customer_link'}}
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE if act == 'issued' else AuditAction.UPDATE,
        target_type=AuditTargetType.ORDER_LINK,
        target_id=partner.id,
        snapshot={'name': partner.name, 'act': act, **snapshot},
        meta_data=meta_data,
    )


async def require_partner(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> PartnerDTO:
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    if partner is None:
        raise EntityNotFoundError('partner')
    return partner


async def latest_link(
    db: AsyncSession, org_id: UUID, partner_id: UUID, *, for_update: bool = False
) -> OrderLink | None:
    """The customer's active link, else the one switched off last."""

    statement = (
        select(OrderLink)
        .where(OrderLink.organization_id == org_id, OrderLink.partner_id == partner_id)
        .order_by((OrderLink.status == 'ACTIVE').desc(), OrderLink.created_at.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    return await db.scalar(statement)


async def _active_link(db: AsyncSession, org_id: UUID, partner_id: UUID) -> OrderLink:
    link = await latest_link(db, org_id, partner_id, for_update=True)
    if link is None or link.status != 'ACTIVE':
        raise ServiceRejectionError('order_link_no_link')
    return link


async def _send_blocked(
    db: AsyncSession, org_id: UUID, partner: PartnerDTO
) -> str | None:
    if not _mails.usable_address(partner.email):
        return 'no_email'
    if not await core_api.email.can_send_async(db, org_id):
        return 'no_mail'
    return None


async def issue(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    partner_id: UUID,
    *,
    send: bool,
    lang: str,
) -> str:
    """A new link, which ends the one before it at once; its address."""

    partner = await require_partner(db, org_id, partner_id)
    if not partner.is_active:
        raise ServiceRejectionError('order_link_partner_inactive')
    # Two first issues have no row to lock, so the customer is locked.
    await acquire_advisory_lock(db, f'order-link:{org_id}:{partner_id}')
    previous = await latest_link(db, org_id, partner_id, for_update=True)
    replaced = None
    if previous is not None and previous.status == 'ACTIVE':
        previous.status = 'REPLACED'
        previous.ended_at = datetime.now(UTC)
        previous.ended_by = user_id
        await db.flush()
        replaced = previous
    token = secrets.token_urlsafe(32)
    link = OrderLink(
        organization_id=org_id,
        partner_id=partner_id,
        token_sha256=token_hash(token),
        token_sealed=core_api.secrets.encrypt_for_module(MODULE, token),
        status='ACTIVE',
        replaces_id=replaced.id if replaced else None,
        created_by=user_id,
    )
    db.add(link)
    await db.flush()
    await journal(db, org_id, user_id, partner, 'replaced' if replaced else 'issued')
    if send:
        await _send(db, org_id, user_id, partner, link, lang)
    return link_address(token)


async def address_of(db: AsyncSession, org_id: UUID, partner_id: UUID) -> str:
    link = await _active_link(db, org_id, partner_id)
    return link_address(token_of(link))


async def _send(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    partner: PartnerDTO,
    link: OrderLink,
    lang: str,
) -> None:
    blocked = await _send_blocked(db, org_id, partner)
    if blocked is not None:
        raise ServiceRejectionError(_BLOCKED[blocked])
    address = str(partner.email)
    await _mails.mail_link(
        db, org_id, partner, link_address(token_of(link)), address, lang
    )
    link.sent_to = address
    await db.flush()
    await journal(db, org_id, user_id, partner, 'sent', email=address)


async def send(
    db: AsyncSession, org_id: UUID, user_id: UUID, partner_id: UUID, lang: str
) -> None:
    partner = await require_partner(db, org_id, partner_id)
    if not partner.is_active:
        raise ServiceRejectionError('order_link_partner_inactive')
    link = await _active_link(db, org_id, partner_id)
    await _send(db, org_id, user_id, partner, link, lang)


async def switch_off(
    db: AsyncSession, org_id: UUID, user_id: UUID, partner_id: UUID
) -> None:
    partner = await require_partner(db, org_id, partner_id)
    link = await _active_link(db, org_id, partner_id)
    link.status = 'OFF'
    link.ended_at = datetime.now(UTC)
    link.ended_by = user_id
    await db.flush()
    await journal(db, org_id, user_id, partner, 'switched_off')


async def link_orders(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> list[CustomerOrder]:
    """The customer's orders that came through a link, newest first."""

    sent = set(
        (
            await db.scalars(
                select(OrderLinkOrder.order_id)
                .where(
                    OrderLinkOrder.organization_id == org_id,
                    OrderLinkOrder.partner_id == partner_id,
                )
                .order_by(OrderLinkOrder.created_at.desc())
                .limit(ORDERS_READ)
            )
        ).all()
    )
    if not sent:
        return []
    orders = await sales_api.partner_orders_async(
        db, org_id, partner_id, limit=ORDERS_READ
    )
    return [order for order in orders if order.id in sent]


async def own_currency(db: AsyncSession, org_id: UUID) -> str | None:
    """What an order with no currency of its own is priced in."""

    organization = await core_api.organizations.get_async(db, org_id)
    return organization.currency if organization else None


def waiting_of(orders: list[CustomerOrder]) -> int:
    return sum(1 for order in orders if order.state == 'waiting')


def _state(link: OrderLink) -> LinkState:
    return 'active' if link.status == 'ACTIVE' else 'off'


async def _user_names(
    db: AsyncSession, org_id: UUID, ids: set[UUID | None]
) -> dict[UUID, str]:
    users = await core_api.users.get_by_ids_async(
        db, org_id, [user_id for user_id in ids if user_id is not None]
    )
    return {user.id: user.full_name or user.email for user in users}


async def partner_link(db: AsyncSession, org_id: UUID, partner_id: UUID) -> PartnerLink:
    partner = await require_partner(db, org_id, partner_id)
    link = await latest_link(db, org_id, partner_id)
    orders = await link_orders(db, org_id, partner_id)
    entries = await core_api.audit_log.list_for_target_async(
        db, org_id, AuditTargetType.ORDER_LINK, partner_id, limit=30
    )
    names = await _user_names(
        db,
        org_id,
        {entry.user_id for entry in entries}
        | ({link.created_by, link.ended_by} if link else set()),
    )
    detail = None
    if link is not None:
        last = await db.scalar(
            select(OrderLinkOrder.number)
            .where(
                OrderLinkOrder.organization_id == org_id,
                OrderLinkOrder.partner_id == partner_id,
                OrderLinkOrder.link_id == link.id,
            )
            .order_by(OrderLinkOrder.created_at.desc())
            .limit(1)
        )
        detail = LinkDetail(
            state=_state(link),
            issued_at=link.created_at,
            issued_by=names.get(link.created_by) if link.created_by else None,
            ended_at=link.ended_at,
            ended_by=names.get(link.ended_by) if link.ended_by else None,
            last_opened_at=link.last_opened_at,
            last_used_at=link.last_used_at,
            last_order_number=last,
            sent_to=link.sent_to,
            masked_url=_masked(link),
            waiting=waiting_of(orders),
        )
    currency = await own_currency(db, org_id)
    offer = await sales_api.customer_offer_async(db, org_id, partner_id)
    return PartnerLink(
        link=detail,
        send_blocked=await _send_blocked(db, org_id, partner),
        partner_active=partner.is_active,
        offer_empty=not offer.products,
        orders=[
            LinkOrder(
                order_id=order.id,
                number=order.number,
                state=order.state,
                sent_at=order.sent_at,
                line_count=len(order.lines),
                total_gross=order.total_gross,
                currency=order.currency or currency,
            )
            for order in orders[:10]
        ],
        history=[
            LinkHistoryEntry(
                act=(entry.snapshot or {})['act'],
                at=entry.created_at,
                by=names.get(entry.user_id) if entry.user_id else None,
                email=(entry.snapshot or {}).get('email'),
                number=(entry.snapshot or {}).get('number'),
            )
            for entry in entries
        ],
    )


async def list_links(
    db: AsyncSession, org_id: UUID, *, search: str | None, state: LinkState | None
) -> list[LinkRow]:
    """Every customer's link, by the customer's name."""

    links = await db.scalars(
        select(OrderLink)
        .where(OrderLink.organization_id == org_id)
        .order_by((OrderLink.status == 'ACTIVE').desc(), OrderLink.created_at.desc())
    )
    latest: dict[UUID, OrderLink] = {}
    for link in links:
        latest.setdefault(link.partner_id, link)
    wanted = (search or '').strip().casefold()
    rows = []
    for partner_id, link in latest.items():
        partner = await core_api.partners.get_async(db, org_id, partner_id)
        if partner is None or wanted not in partner.name.casefold():
            continue
        # A switched-off customer's link does not open.
        current: LinkState = _state(link) if partner.is_active else 'off'
        if state is not None and current != state:
            continue
        rows.append(
            LinkRow(
                partner_id=partner_id,
                partner_name=partner.name,
                state=current,
                issued_at=link.created_at,
                last_opened_at=link.last_opened_at,
                last_used_at=link.last_used_at,
                waiting=waiting_of(await link_orders(db, org_id, partner_id)),
            )
        )
    rows.sort(key=lambda row: (row.partner_name.casefold(), str(row.partner_id)))
    return rows
