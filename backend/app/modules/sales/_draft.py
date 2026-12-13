"""A reading turned into an order to check: the customer and the products it names.

Nothing is written. A name that does not point at exactly one customer or product is
left unmatched, for the person to choose.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import CUSTOMER_ROLE_TYPES, PartnerDTO
from app.core.public_api import core_api
from app.modules.recipes.recipes_api import recipes_api

from ._pricing import resolve_price
from ._reading import OrderReading
from .schemas import OrderDraft, OrderDraftLine


def _name_key(text: str) -> str:
    return ' '.join(text.casefold().split())


async def _customer(
    db: AsyncSession, org_id: UUID, reading: OrderReading
) -> PartnerDTO | None:
    """The one customer the sender's address or name points at."""

    if reading.customer_email:
        by_email = [
            partner
            for partner in await core_api.partners.list_by_email_async(
                db, org_id, reading.customer_email
            )
            if partner.type in CUSTOMER_ROLE_TYPES and partner.is_active
        ]
        if len(by_email) == 1:
            return by_email[0]
    if not reading.customer_name:
        return None
    named = []
    for partner_id in await core_api.partners.ids_named_like_async(
        db, org_id, reading.customer_name
    ):
        partner = await core_api.partners.get_async(db, org_id, partner_id)
        if partner and partner.type in CUSTOMER_ROLE_TYPES and partner.is_active:
            named.append(partner)
    wanted = _name_key(reading.customer_name)
    exact = [partner for partner in named if _name_key(partner.name) == wanted]
    found = exact or named
    return found[0] if len(found) == 1 else None


async def draft_from(
    db: AsyncSession, org_id: UUID, reading: OrderReading
) -> OrderDraft:
    """The reading with its customer, products and today's prices filled in."""

    partner = await _customer(db, org_id, reading)
    matched = await recipes_api.match_product_names_async(
        db, org_id, [line.product for line in reading.lines]
    )
    products = await core_api.product_templates.get_many_async(
        db, org_id, list(set(matched.values()))
    )
    lines = []
    for read in reading.lines:
        product = (
            products.get(matched[read.product]) if read.product in matched else None
        )
        line = OrderDraftLine(
            written=read.written, name=read.product, quantity=read.quantity
        )
        if product is not None:
            price = await resolve_price(
                db,
                org_id,
                partner_id=partner.id if partner else None,
                product_template_id=product.id,
                quantity=read.quantity or Decimal(1),
                currency=None,
            )
            line.product_template_id = product.id
            line.product_name = product.name
            line.price = price.price if price else None
            line.price_source = price.source if price else None
        lines.append(line)
    return OrderDraft(
        partner_id=partner.id if partner else None,
        customer_name=reading.customer_name,
        customer_reference=(reading.customer_reference or '')[:100] or None,
        promised_date=reading.promised_date,
        note=reading.note,
        lines=lines,
    )
