"""Which net price a line takes, and what the discounted price and the line's money are.

The price is resolved once, when a line is written, and copied onto the line with where it
came from; a later change of a list never reaches an order already written.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import quantise
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from .models import (
    SalesBasePrice,
    SalesCustomerPrice,
    SalesCustomerTerms,
    SalesOrderLine,
    SalesPriceList,
)

HUNDRED = Decimal('100')
PRICE_PLACES = Decimal('0.000001')


@dataclass(frozen=True)
class ResolvedPrice:
    """A net unit price and where it came from."""

    price: Decimal
    #: ``customer``, ``list_row``, ``list_rule`` or ``base``.
    source: str
    #: The list's name for the two list sources.
    source_name: str | None = None


def discounted_unit_price(list_price: Decimal, discount_percent: Decimal) -> Decimal:
    """The net unit price after the discount, rounded to the cent first.

    The WZ's unit price has two decimals, so the order rounds here and the line's
    value is the quantity times this price: 30 x 11.50 at 7% off is 30 x 10.70 =
    321.00 on the order and on its WZ alike.
    """

    return quantise(list_price * (HUNDRED - discount_percent) / HUNDRED)


def apply_money(line: SalesOrderLine) -> None:
    """Write a line's discounted price, net, tax and gross from its inputs.

    Whatever an order stores of its money is rewritten here from the price, the
    discount, the quantity and the rate, through the warehouse's own rule for a
    document line: never read back as an input and never taken from a client.
    """

    if line.list_price is None:
        line.unit_price = line.line_net = line.line_tax = line.line_gross = None
        return
    line.unit_price = discounted_unit_price(line.list_price, line.discount_percent)
    amounts = warehouse_api.line_amounts(line.quantity, line.unit_price, line.tax_rate)
    line.line_net, line.line_tax, line.line_gross = (
        amounts.net,
        amounts.tax,
        amounts.gross,
    )


async def _organization_currency(db: AsyncSession, org_id: UUID) -> str | None:
    org = await core_api.organizations.get_async(db, org_id)
    return org.currency if org else None


async def resolve_price(
    db: AsyncSession,
    org_id: UUID,
    *,
    partner_id: UUID | None,
    product_template_id: UUID,
    quantity: Decimal,
    currency: str | None,
) -> ResolvedPrice | None:
    """The customer's own price, then their list's row or rule, then the base price.

    Within the list a product's row beats the list's rule, and of the rows the
    one with the highest minimum quantity the line reaches wins. Customer prices
    and base prices are in the organization's currency; a list carries its own
    currency, and a list or a price in another currency than the order's is not
    applied. ``None`` when nothing prices the product for this customer.
    """

    organization_currency = await _organization_currency(db, org_id)
    order_currency = currency or organization_currency
    in_house = order_currency == organization_currency

    if partner_id is not None and in_house:
        own = await db.scalar(
            select(SalesCustomerPrice.price).where(
                SalesCustomerPrice.organization_id == org_id,
                SalesCustomerPrice.partner_id == partner_id,
                SalesCustomerPrice.product_template_id == product_template_id,
            )
        )
        if own is not None:
            return ResolvedPrice(own, 'customer')

    base = None
    if in_house:
        base = await db.scalar(
            select(SalesBasePrice.price).where(
                SalesBasePrice.organization_id == org_id,
                SalesBasePrice.product_template_id == product_template_id,
            )
        )

    price_list = await _customer_list(db, org_id, partner_id)
    if price_list is not None and (price_list.currency or organization_currency) == (
        order_currency
    ):
        reached = [
            row
            for row in price_list.rows
            if row.product_template_id == product_template_id
            and row.min_quantity <= quantity
        ]
        if reached:
            best = max(reached, key=lambda row: row.min_quantity)
            return ResolvedPrice(best.price, 'list_row', price_list.name)
        if price_list.rule_percent is not None and base is not None:
            ruled = (base * (HUNDRED + price_list.rule_percent) / HUNDRED).quantize(
                PRICE_PLACES
            )
            return ResolvedPrice(ruled, 'list_rule', price_list.name)
    if base is not None:
        return ResolvedPrice(base, 'base')
    return None


async def _customer_list(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None
) -> SalesPriceList | None:
    if partner_id is None:
        return None
    return await db.scalar(
        select(SalesPriceList)
        .join(SalesCustomerTerms, SalesCustomerTerms.price_list_id == SalesPriceList.id)
        .where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.partner_id == partner_id,
        )
    )
