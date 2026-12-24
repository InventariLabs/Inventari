"""Order link module registration."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import define_module
from app.core.public_api import core_api
from app.modules.sales.sales_api import ConfirmationOrder, sales_api

from . import _mails
from ._links import latest_link, link_address, token_of
from .models import OrderLink
from .router import router
from .router_public import router_public


async def _live_address(
    db: AsyncSession, org_id: UUID, order: ConfirmationOrder
) -> str | None:
    """Where the link the order's customer can use now leads, if they have one."""

    partner = await core_api.partners.get_async(db, org_id, order.partner_id)
    if partner is None or not partner.is_active:
        return None
    link = await latest_link(db, org_id, order.partner_id)
    if link is None or link.status != 'ACTIVE':
        return None
    return link_address(token_of(link))


async def _confirmation_footer(
    db: AsyncSession, org_id: UUID, order: ConfirmationOrder, lang: str
) -> str | None:
    """The customer's link at the end of the mail that confirms their order."""

    address = await _live_address(db, org_id, order)
    return _mails.confirmation_footer(address, lang) if address else None


async def _confirmation_code(
    db: AsyncSession, org_id: UUID, order: ConfirmationOrder, lang: str
) -> str | None:
    """The same link as a QR code at the end of the printed confirmation."""

    address = await _live_address(db, org_id, order)
    return _mails.confirmation_code(address, lang) if address else None


# Registered at import; Sales asks only while this module is on for the
# organization.
sales_api.register_confirmation_block('order_link', _confirmation_footer)
sales_api.register_confirmation_print_block('order_link', _confirmation_code)

module = define_module(
    router=router,
    public_router=router_public,
    secret_columns=[OrderLink.token_sealed],
)
