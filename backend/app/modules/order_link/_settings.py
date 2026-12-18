"""The module's settings, kept with the organization's other module settings."""

from __future__ import annotations

from datetime import date, datetime
from ipaddress import ip_address
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.public_api import core_api

from ._days import EVERY_DAY, earliest_day
from .schemas import OrderLinkSettings, OrderLinkSettingsOut

MODULE = 'order_link'


async def read_settings(db: AsyncSession, org_id: UUID) -> OrderLinkSettings:
    stored = await core_api.settings.get_async(db, org_id, MODULE)
    known = {
        key: value
        for key, value in (stored if isinstance(stored, dict) else {}).items()
        if key in OrderLinkSettings.model_fields
    }
    return OrderLinkSettings.model_validate(known)


async def now_for(db: AsyncSession, org_id: UUID) -> datetime:
    return datetime.now(await core_api.organizations.timezone_async(db, org_id))


def earliest_for(settings: OrderLinkSettings, now: datetime) -> date:
    return earliest_day(
        now,
        lead_days=settings.lead_days,
        cutoff_hour=settings.cutoff_hour,
        delivery_days=settings.delivery_days or EVERY_DAY,
    )


def is_private_address(address: str) -> bool:
    """Whether a link to *address* opens only inside the seller's own network."""

    # Read by hand: an URL parser counts as a network import to the module scan.
    netloc = address.split('://', 1)[-1].split('/', 1)[0].rsplit('@', 1)[-1].lower()
    if netloc.startswith('['):
        host = netloc[1:].split(']', 1)[0]
    else:
        host = netloc.split(':', 1)[0]
    try:
        return not ip_address(host).is_global
    except ValueError:
        return '.' not in host or host.endswith(
            ('.local', '.lan', '.localhost', '.home.arpa', '.internal')
        )


async def settings_out(db: AsyncSession, org_id: UUID) -> OrderLinkSettingsOut:
    """The settings, and what they give today."""

    settings = await read_settings(db, org_id)
    now = await now_for(db, org_id)
    zone = now.tzinfo
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    before = earliest_for(settings, midnight)
    after = (
        earliest_for(settings, midnight.replace(hour=settings.cutoff_hour))
        if settings.cutoff_hour is not None
        else None
    )
    address = core_api.settings.public_address()
    return OrderLinkSettingsOut(
        **settings.model_dump(),
        timezone=str(zone),
        today=now.date(),
        earliest_before_cutoff=before,
        earliest_after_cutoff=after,
        public_address=address,
        private_address=is_private_address(address),
    )


async def save_settings(
    db: AsyncSession,
    org_id: UUID,
    data: OrderLinkSettings,
    lang: str,
    user: UserContextDTO,
) -> OrderLinkSettingsOut:
    values = data.model_dump(mode='json')
    values['delivery_days'] = sorted(set(data.delivery_days))
    # The seller's mail speaks the language of whoever typed the address.
    current = await read_settings(db, org_id)
    values['seller_email_language'] = (
        current.seller_email_language
        if data.seller_email == current.seller_email
        else lang
    )
    await core_api.settings.set_bulk_async(db, org_id, MODULE, values, user=user)
    return await settings_out(db, org_id)
