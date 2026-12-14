"""A customer's minimum remaining shelf life: which records may go to them.

The share is the customer's, the life is the product card's (``shelf_life_days``): a
record qualifies when at least that share of the life is still ahead of it on the day the
goods ship. A product with no shelf life on its card asks nothing of its records.
"""

from __future__ import annotations

from datetime import date, timedelta
from math import ceil
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from .models import SalesCustomerTerms


async def min_days_left(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None, template_id: UUID
) -> int | None:
    """The days of shelf life this customer's goods of a product must still have."""

    if partner_id is None:
        return None
    percent = await db.scalar(
        select(SalesCustomerTerms.min_shelf_life_percent).where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.partner_id == partner_id,
        )
    )
    if percent is None:
        return None
    product = await core_api.product_templates.get_async(db, org_id, template_id)
    if product is None or not product.shelf_life_days:
        return None
    return ceil(product.shelf_life_days * percent / 100)


async def expires_from(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID | None,
    template_id: UUID,
    shipping_on: date | None,
) -> date | None:
    """The earliest expiry date a record may have for this customer, or ``None``.

    ``shipping_on`` is the day the goods are wanted; a day that has passed, or none,
    means today.
    """

    days = await min_days_left(db, org_id, partner_id, template_id)
    if days is None:
        return None
    today = await core_api.organizations.today_async(db, org_id)
    return max(shipping_on or today, today) + timedelta(days=days)
