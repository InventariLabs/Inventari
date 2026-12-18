"""One definition of item expiry, shared by every count that reports it.

The rule is written once here because writing it twice is how the overview
tile and the list behind it came to disagree by one item.

The date an item is judged by is its *effective* expiry: the batch's date, or
the use-by its owner gave when opening it, whichever is earlier (see
``Item.effective_expiry_date``). A record with no use-by is judged by the
batch's date alone, as it always was.

An expiry figure is a figure about stock still held. A row at quantity 0 is
the record of what was eaten, thrown away or written off: its date says
nothing about a shelf, and a household told food was going off there goes
looking for a packet it does not have. Both predicates below ask for stock,
so the overview, the place's line, the forecast and the list a tile opens
leave such a row out together. The products list still shows it, because its
record count counts records and the row is one.

An item whose expiry date *is* today has not expired: "best before 15.08"
means 15.08 is still fine. It belongs in the expiring-soon bucket instead, so
it never falls out of both.

Callers pass *today* — the organization's own day, resolved by whichever
caller has the org and the database in scope. There is no default: a default
of "today" is the server's today (TECHNICAL_DECISIONS §19), and a caller that
forgets the organization's day has to fail rather than quietly cut on the
server's.
"""

from __future__ import annotations

from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import ColumnElement, and_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item

DEFAULT_EXPIRING_SOON_DAYS = 7


def is_expired(today: date) -> ColumnElement[bool]:
    """Stock held that is past its expiry date.

    Today's date does not count as expired, and a record at quantity 0 holds
    nothing to be past its date.
    """
    expiry = Item.effective_expiry_date
    return and_(expiry.isnot(None), expiry < today, Item.quantity > 0)


def is_expiring_soon(
    today: date, days: int = DEFAULT_EXPIRING_SOON_DAYS
) -> ColumnElement[bool]:
    """Stock held that expires within the horizon, today included.

    An already expired record is a bucket of its own, and a record at
    quantity 0 has nothing left to expire.
    """
    expiry = Item.effective_expiry_date
    return and_(
        expiry.isnot(None),
        expiry >= today,
        expiry <= today + timedelta(days=days),
        Item.quantity > 0,
    )


async def expiry_today_async(db: AsyncSession, organization_id: UUID) -> date:
    """The day this organization's expiry horizon is measured from.

    Every caller of the two predicates above needs it, so they all take it from
    this one function. A caller with no organization has no day to measure
    from, and nothing to measure either: it answers before asking.
    """
    from app.services.analytics._common import org_today_async

    return await org_today_async(db, organization_id)
