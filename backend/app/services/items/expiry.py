"""One definition of item expiry, shared by every count that reports it.

The date judged is the *effective* expiry: the batch's date or the use-by
given on opening, whichever is earlier (``Item.effective_expiry_date``).

Both predicates ask for stock still held: a row at quantity 0 records what is
gone, and warning about it sends someone looking for a packet they do not
have. The products list still shows such a row, because it counts records.

An item whose expiry date *is* today has not expired; it is expiring soon.

Callers pass *today*, the organization's own day. There is no default, because
it would be the server's day (TECHNICAL_DECISIONS §19) and hide a caller that
forgot.
"""

from __future__ import annotations

from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import ColumnElement, and_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.models.item import Item

DEFAULT_EXPIRING_SOON_DAYS = 7


def is_expired(today: date) -> ColumnElement[bool]:
    """Stock held that is past its expiry date; today's date is not past."""
    expiry = Item.effective_expiry_date
    return and_(expiry.isnot(None), expiry < today, Item.quantity > 0)


def is_expiring_soon(
    today: date, days: int = DEFAULT_EXPIRING_SOON_DAYS
) -> ColumnElement[bool]:
    """Stock held that expires within *days*, today included, expired not."""
    try:
        last_day = today + timedelta(days=days)
    except OverflowError:
        raise ServiceRejectionError('value_out_of_range') from None
    expiry = Item.effective_expiry_date
    return and_(
        expiry.isnot(None),
        expiry >= today,
        expiry <= last_day,
        Item.quantity > 0,
    )


async def expiry_today_async(db: AsyncSession, organization_id: UUID) -> date:
    """The organization's day, which both predicates above are given.

    A caller with no organization has nothing to measure and answers without
    asking.
    """
    from app.services.analytics._common import org_today_async

    return await org_today_async(db, organization_id)
