"""Which net price a line takes, and what the discounted price and its money are.

The price is resolved once, when a line is written, and copied onto the line with its
source; a later change of a list never reaches an order already written.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import PRICE_SCALE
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
    #: The quantity a list row's price starts at.
    from_quantity: Decimal | None = None

    @property
    def price_break(self) -> Decimal | None:
        """The step's quantity where the price starts above one piece."""

        start = self.from_quantity
        return start if start is not None and start > 1 else None


def discounted_unit_price(list_price: Decimal, discount_percent: Decimal) -> Decimal:
    """The net unit price after the discount, to the places a price is kept with.

    Only a line's amounts are rounded to money: 30 x 11.50 at 7% off is
    30 x 10.695 = 320.85, on the order and on its WZ.
    """

    return quantise(list_price * (HUNDRED - discount_percent) / HUNDRED, PRICE_SCALE)


def apply_money(line: SalesOrderLine, *, reprice: bool = True) -> None:
    """Write a line's discounted price, net, tax and gross from its inputs.

    They are always worked out here, by the warehouse's own rule for a document line:
    never read back as an input and never taken from a client. Without *reprice* the
    line keeps the unit price it has, which its WZ carries too.
    """

    if line.list_price is None:
        line.unit_price = line.line_net = line.line_tax = line.line_gross = None
        return
    if reprice or line.unit_price is None:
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


@dataclass(frozen=True)
class PriceBook:
    """What one customer's price of a product is read from, for one currency.

    Order of precedence: the customer's own price, their list's row, the list's rule,
    the base price. Of the rows, the one with the highest minimum quantity the line
    reaches wins. Customer and base prices are in the organization's currency, a list in
    its own; a price in another currency than the order's is not in the book.
    """

    own: Mapping[UUID, Decimal]
    base: Mapping[UUID, Decimal]
    price_list: SalesPriceList | None

    def resolve(
        self, product_template_id: UUID, quantity: Decimal
    ) -> ResolvedPrice | None:
        """The price of *quantity* of the product; ``None`` when nothing gives one."""

        own = self.own.get(product_template_id)
        if own is not None:
            return ResolvedPrice(own, 'customer')
        base = self.base.get(product_template_id)
        price_list = self.price_list
        if price_list is not None:
            reached = [
                row
                for row in price_list.rows
                if row.product_template_id == product_template_id
                and row.min_quantity <= quantity
            ]
            if reached:
                best = max(reached, key=lambda row: row.min_quantity)
                return ResolvedPrice(
                    best.price, 'list_row', price_list.name, best.min_quantity
                )
            if price_list.rule_percent is not None and base is not None:
                ruled = (base * (HUNDRED + price_list.rule_percent) / HUNDRED).quantize(
                    PRICE_PLACES
                )
                return ResolvedPrice(ruled, 'list_rule', price_list.name)
        if base is not None:
            return ResolvedPrice(base, 'base')
        return None

    def products(self) -> set[UUID]:
        """Every product some quantity of which has a price for this customer."""

        rows = self.price_list.rows if self.price_list is not None else []
        return {*self.own, *self.base, *(row.product_template_id for row in rows)}


async def price_book(
    db: AsyncSession,
    org_id: UUID,
    *,
    partner_id: UUID | None,
    currency: str | None,
    product_template_id: UUID | None = None,
) -> PriceBook:
    """The customer's prices in *currency*: of one product, or of all of them."""

    organization_currency = await _organization_currency(db, org_id)
    order_currency = currency or organization_currency
    in_house = order_currency == organization_currency

    own: dict[UUID, Decimal] = {}
    if partner_id is not None and in_house:
        statement = select(
            SalesCustomerPrice.product_template_id, SalesCustomerPrice.price
        ).where(
            SalesCustomerPrice.organization_id == org_id,
            SalesCustomerPrice.partner_id == partner_id,
        )
        if product_template_id is not None:
            statement = statement.where(
                SalesCustomerPrice.product_template_id == product_template_id
            )
        own = dict((await db.execute(statement)).tuples().all())

    base: dict[UUID, Decimal] = {}
    if in_house:
        statement = select(
            SalesBasePrice.product_template_id, SalesBasePrice.price
        ).where(SalesBasePrice.organization_id == org_id)
        if product_template_id is not None:
            statement = statement.where(
                SalesBasePrice.product_template_id == product_template_id
            )
        base = dict((await db.execute(statement)).tuples().all())

    price_list = await customer_list(db, org_id, partner_id)
    if price_list is not None and (price_list.currency or organization_currency) != (
        order_currency
    ):
        price_list = None
    return PriceBook(own, base, price_list)


async def resolve_price(
    db: AsyncSession,
    org_id: UUID,
    *,
    partner_id: UUID | None,
    product_template_id: UUID,
    quantity: Decimal,
    currency: str | None,
) -> ResolvedPrice | None:
    """The price of one line; ``None`` when nothing prices the product for this customer."""

    book = await price_book(
        db,
        org_id,
        partner_id=partner_id,
        currency=currency,
        product_template_id=product_template_id,
    )
    return book.resolve(product_template_id, quantity)


async def customer_currency(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> str | None:
    """The currency of this customer's own order: their price list's, else ours."""

    price_list = await customer_list(db, org_id, partner_id)
    if price_list is not None and price_list.currency:
        return price_list.currency
    return await _organization_currency(db, org_id)


async def customer_order_currency(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> str | None:
    """The currency to write on this customer's order: their list's, else none for ours."""

    currency = await customer_currency(db, org_id, partner_id)
    org = await core_api.organizations.get_async(db, org_id)
    if org is not None and currency == org.currency:
        return None
    return currency


async def customer_list(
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
