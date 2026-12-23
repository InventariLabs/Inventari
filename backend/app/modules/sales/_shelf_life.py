"""A customer's minimum remaining shelf life: which records may go to them.

The share is the customer's, the life is the product card's (``shelf_life_days``): a
record qualifies when at least that share of the life is still ahead of it on the day the
goods ship. A product with no shelf life on its card asks nothing of its records.
"""

from __future__ import annotations

from collections.abc import Sequence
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

    return (await _min_days_left_many(db, org_id, [(partner_id, template_id)]))[0]


async def _min_days_left_many(
    db: AsyncSession, org_id: UUID, asked: Sequence[tuple[UUID | None, UUID]]
) -> list[int | None]:
    partners = {partner for partner, _ in asked if partner is not None}
    if not partners:
        return [None] * len(asked)
    terms = dict(
        (
            await db.execute(
                select(
                    SalesCustomerTerms.partner_id,
                    SalesCustomerTerms.min_shelf_life_percent,
                ).where(
                    SalesCustomerTerms.organization_id == org_id,
                    SalesCustomerTerms.partner_id.in_(partners),
                )
            )
        )
        .tuples()
        .all()
    )
    templates = list(
        {t for p, t in asked if p is not None and terms.get(p) is not None}
    )
    products = (
        await core_api.product_templates.get_many_async(db, org_id, templates)
        if templates
        else {}
    )
    days: list[int | None] = []
    for partner, template_id in asked:
        percent = terms.get(partner) if partner is not None else None
        product = products.get(template_id)
        if percent is None or product is None or not product.shelf_life_days:
            days.append(None)
        else:
            days.append(ceil(product.shelf_life_days * percent / 100))
    return days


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

    asked = (partner_id, template_id, shipping_on)
    return (await expires_from_many(db, org_id, [asked]))[0]


async def expires_from_many(
    db: AsyncSession,
    org_id: UUID,
    asked: Sequence[tuple[UUID | None, UUID, date | None]],
) -> list[date | None]:
    """``expires_from`` for many (partner, product, shipping day), in a fixed
    number of queries and in the order asked.
    """

    days = await _min_days_left_many(db, org_id, [(p, t) for p, t, _ in asked])
    if not any(each is not None for each in days):
        return [None] * len(asked)
    today = await core_api.organizations.today_async(db, org_id)
    return [
        None
        if each is None
        else max(shipping_on or today, today) + timedelta(days=each)
        for each, (_, _, shipping_on) in zip(days, asked, strict=True)
    ]
