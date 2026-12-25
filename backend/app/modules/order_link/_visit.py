"""Who a token is, and what the customer behind it reads.

A public request is global until the token names a link; from there on every read
is of that link's organization and customer. An unknown token, and a link of an
organization with this module or Sales off, are answered alike: nothing names
anybody.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Literal, NoReturn
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PartnerDTO
from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    catalogue_status_refusal,
    product_profile_theme,
)
from app.core.public_api import core_api
from app.modules.sales.sales_api import sales_api
from app.modules.sales.schemas import (
    CustomerLastLine,
    CustomerOffer,
    CustomerOrder,
    OrderLineInput,
)

from . import _mails
from ._days import latest_day
from ._links import (
    MODULE,
    journal,
    link_address,
    link_orders,
    own_currency,
    token_hash,
    token_of,
    waiting_of,
)
from ._settings import earliest_for, now_for, read_settings
from .models import OrderLink
from .schemas import (
    ORDER_AMOUNT_LIMIT,
    QUANTITY_LIMIT,
    OrderLinkPage,
    PageBasket,
    PageBasketLine,
    PageBreak,
    PageContent,
    PageLastLine,
    PageLastOrder,
    PageOrder,
    PageOrderLine,
    PagePackingList,
    PageProduct,
    PageSeller,
    WantedLine,
)

#: How long after a replacement the old link still offers to send the new one.
RESEND_WINDOW = timedelta(days=30)
RESEND_EVERY = timedelta(days=1)
#: The orders the page lists.
PAGE_ORDERS = 20


@dataclass(frozen=True)
class Visit:
    """A token that names a link of an organization with the module on."""

    link: OrderLink
    partner: PartnerDTO
    seller_name: str
    status: Literal['live', 'replaced', 'off']
    theme: dict[str, str] | None = None

    @property
    def org_id(self) -> UUID:
        return self.link.organization_id


def unknown_link() -> NoReturn:
    raise catalogue_status_refusal('order_link_unknown', 404)


async def _resendable(db: AsyncSession, link: OrderLink, partner: PartnerDTO) -> bool:
    """The link directly before the current one, lately replaced, with somewhere to send."""

    if link.status != 'REPLACED' or link.ended_at is None:
        return False
    if datetime.now(UTC) - link.ended_at > RESEND_WINDOW:
        return False
    successor = await db.scalar(
        select(OrderLink.id).where(
            OrderLink.organization_id == link.organization_id,
            OrderLink.replaces_id == link.id,
            OrderLink.status == 'ACTIVE',
        )
    )
    return (
        successor is not None
        and await _mails.mailable(db, link.organization_id, partner.email) is not None
    )


async def visit(db: AsyncSession, token: str | None) -> Visit:
    """The link behind *token*; "unknown" where there is nothing to say."""

    if not token:
        unknown_link()
    link = await db.scalar(
        select(OrderLink).where(OrderLink.token_sha256 == token_hash(token))
    )
    if link is None:
        unknown_link()
    org_id = link.organization_id
    for module in (MODULE, 'sales'):
        if not await core_api.organizations.is_module_enabled_async(db, org_id, module):
            unknown_link()
    partner = await core_api.partners.get_async(db, org_id, link.partner_id)
    if partner is None:
        unknown_link()
    status: Literal['live', 'replaced', 'off'] = 'live'
    if not partner.is_active:
        status = 'off'
    elif link.status != 'ACTIVE':
        status = 'replaced' if await _resendable(db, link, partner) else 'off'
    organization = await core_api.organizations.get_async(db, org_id)
    return Visit(
        link=link,
        partner=partner,
        seller_name=organization.name if organization else '',
        status=status,
        theme=product_profile_theme(
            organization.active_profile_id if organization else None
        ),
    )


async def live_visit(db: AsyncSession, token: str | None) -> Visit:
    """As :func:`visit`, refusing a link that is not the one in use."""

    found = await visit(db, token)
    if found.status != 'live':
        raise catalogue_status_refusal('order_link_dead', 410)
    return found


def _order(
    order: CustomerOrder, units: dict[UUID, str | None], currency: str | None
) -> PageOrder:
    return PageOrder(
        **order.model_dump(
            exclude={
                'lines',
                'total_gross',
                'asked_total_gross',
                'currency',
                'payment_state',
                'paid',
                'owed_now',
                'balance_to_return',
                'due_on',
                'overpaid',
                'packing_lists',
            },
        ),
        paid_in_full=order.payment_state == 'paid' and not order.overpaid,
        currency=order.currency or currency,
        total_gross=order.total_gross,
        asked_total_gross=order.asked_total_gross,
        lines=[
            PageOrderLine(
                product_id=line.product_template_id,
                name=line.name,
                unit=units.get(line.product_template_id)
                if line.product_template_id
                else None,
                quantity=line.quantity,
                asked_quantity=line.asked_quantity,
                line_gross=line.line_gross,
                expected_on=line.expected_on,
            )
            for line in order.lines
        ],
        packing_lists=[
            PagePackingList(document_id=packed.document_id, number=packed.number)
            for packed in order.packing_lists
        ],
    )


async def _units(
    db: AsyncSession, org_id: UUID, orders: list[CustomerOrder]
) -> dict[UUID, str | None]:
    ids = {
        line.product_template_id
        for order in orders
        for line in order.lines
        if line.product_template_id is not None
    }
    found = await core_api.product_templates.names_and_units_async(db, org_id, ids)
    return {product_id: unit for product_id, (_name, unit) in found.items()}


async def _products(
    db: AsyncSession, org_id: UUID, offer: CustomerOffer, *, exact: bool
) -> list[PageProduct]:
    categories = await core_api.product_templates.category_names_async(
        db, org_id, [product.product_template_id for product in offer.products]
    )
    products: list[PageProduct] = []
    for product in offer.products:
        category, category_code = categories.get(
            product.product_template_id, (None, None)
        )
        products.append(
            PageProduct(
                product_id=product.product_template_id,
                name=product.name,
                category=category,
                category_code=category_code,
                unit=product.unit,
                net_price=product.net_price,
                gross_price=product.gross_price,
                min_quantity=product.min_quantity,
                breaks=[
                    PageBreak(
                        min_quantity=step.min_quantity,
                        net_price=step.net_price,
                        gross_price=step.gross_price,
                    )
                    for step in product.breaks
                ],
                in_stock=product.free_quantity > 0,
                free_quantity=product.free_quantity if exact else None,
                available_from=product.available_from,
            )
        )
    # By category, the unfiled last; the offer's own order by name stands within.
    products.sort(key=lambda p: (p.category is None, (p.category or '').casefold()))
    return products


def _last_order(
    confirmed: list[CustomerLastLine], orders: list[CustomerOrder]
) -> PageLastOrder | None:
    """What "as last time" repeats: the latest confirmed order, else the newest."""

    if confirmed:
        return PageLastOrder(
            number=confirmed[0].order_number,
            day=confirmed[0].day,
            note=confirmed[0].note,
            lines=[
                PageLastLine(
                    product_id=line.product_template_id,
                    name=line.name,
                    quantity=line.quantity,
                )
                for line in confirmed
            ],
        )
    for order in orders:
        lines = [
            PageLastLine(
                product_id=line.product_template_id,
                name=line.name,
                quantity=line.quantity,
            )
            for line in order.lines
            if line.product_template_id is not None and line.quantity
        ]
        if lines:
            return PageLastOrder(
                number=order.number,
                day=order.promised_date or order.wanted_date,
                note=order.note,
                lines=lines,
            )
    return None


async def _content(db: AsyncSession, found: Visit) -> PageContent:
    org_id, partner_id = found.org_id, found.partner.id
    settings = await read_settings(db, org_id)
    now = await now_for(db, org_id)
    offer = await sales_api.customer_offer_async(db, org_id, partner_id)
    orders = await sales_api.partner_orders_async(
        db, org_id, partner_id, limit=PAGE_ORDERS
    )
    units = await _units(db, org_id, orders)
    currency = await own_currency(db, org_id)
    confirmed = await sales_api.last_confirmed_lines_async(db, org_id, partner_id)
    earliest = earliest_for(settings, now)
    return PageContent(
        customer_name=found.partner.name,
        is_consumer=found.partner.is_consumer,
        can_email=await _mails.mailable(db, org_id, found.partner.email) is not None,
        delivery_address=offer.delivery_address,
        currency=offer.currency,
        products=await _products(
            db, org_id, offer, exact=settings.availability == 'exact'
        ),
        today=now.date(),
        earliest_day=earliest,
        latest_day=latest_day(earliest),
        cutoff_hour=settings.cutoff_hour,
        delivery_days=settings.delivery_days,
        orders=[_order(order, units, currency) for order in orders],
        last_order=_last_order(confirmed, orders),
        waiting=waiting_of(await link_orders(db, org_id, partner_id)),
    )


async def page(db: AsyncSession, token: str | None) -> OrderLinkPage:
    found = await visit(db, token)
    if found.status != 'live':
        return OrderLinkPage(
            status=found.status,
            seller=PageSeller(
                name=found.seller_name,
                phone=None,
                email=None,
                theme=found.theme,
            ),
            content=None,
        )
    settings = await read_settings(db, found.org_id)
    content = await _content(db, found)
    found.link.last_opened_at = datetime.now(UTC)
    await db.flush()
    return OrderLinkPage(
        status='live',
        seller=PageSeller(
            name=found.seller_name,
            phone=settings.contact_phone,
            email=settings.contact_email,
            theme=found.theme,
        ),
        content=content,
    )


async def offered(
    db: AsyncSession, found: Visit, lines: list[WantedLine]
) -> dict[UUID, Decimal]:
    """Refuse a line outside the customer's offer; what is free of each product."""

    offer = await sales_api.customer_offer_async(db, found.org_id, found.partner.id)
    products = {product.product_template_id: product for product in offer.products}
    for line in lines:
        product = products.get(line.product_id)
        if product is None:
            raise catalogue_status_refusal('order_link_product_not_offered', 409)
        if line.quantity > QUANTITY_LIMIT:
            raise catalogue_status_refusal('order_link_quantity_too_large', 409)
        if product.min_quantity is not None and line.quantity < product.min_quantity:
            raise catalogue_status_refusal('order_link_below_minimum', 409)
    return {product_id: p.free_quantity for product_id, p in products.items()}


def refuse_amount(total_gross: Decimal) -> None:
    """Refuse an order whose priced total is past what one link order carries."""

    if total_gross > ORDER_AMOUNT_LIMIT:
        raise catalogue_status_refusal('order_link_amount_too_large', 409)


def order_lines(lines: list[WantedLine]) -> list[OrderLineInput]:
    return [
        OrderLineInput(product_template_id=line.product_id, quantity=line.quantity)
        for line in lines
    ]


async def basket(
    db: AsyncSession, token: str | None, lines: list[WantedLine]
) -> PageBasket:
    """The lines priced as the order will be, by Sales."""

    found = await live_visit(db, token)
    free = await offered(db, found, lines)
    settings = await read_settings(db, found.org_id)
    exact = settings.availability == 'exact'
    priced = await sales_api.price_basket_async(
        db, found.org_id, found.partner.id, order_lines(lines)
    )
    refuse_amount(priced.total_gross)
    units = await core_api.product_templates.names_and_units_async(
        db, found.org_id, [line.product_id for line in lines]
    )
    return PageBasket(
        currency=priced.currency,
        lines=[
            PageBasketLine(
                product_id=line.product_template_id,
                name=line.name,
                unit=units.get(line.product_template_id, ('', None))[1],
                quantity=line.quantity,
                unit_price=line.unit_price,
                net=line.net,
                gross=line.gross,
                short=exact and line.quantity > free[line.product_template_id],
            )
            for line in priced.lines
        ],
        total_net=priced.total_net,
        total_tax=priced.total_tax,
        total_gross=priced.total_gross,
    )


async def confirmation(
    db: AsyncSession, token: str | None, order_id: UUID, lang: str
) -> bytes:
    """The confirmation of this customer's order, as the seller prints it."""

    found = await live_visit(db, token)
    try:
        return await sales_api.customer_confirmation_pdf_async(
            db, found.org_id, order_id, partner_id=found.partner.id, lang=lang
        )
    except (EntityNotFoundError, ServiceRejectionError):
        raise catalogue_status_refusal('order_link_order_not_found', 404) from None


async def packing_list(
    db: AsyncSession, token: str | None, order_id: UUID, document_id: UUID, lang: str
) -> bytes:
    """The packing list of one shipment of this customer's order."""

    found = await live_visit(db, token)
    try:
        return await sales_api.customer_packing_list_pdf_async(
            db,
            found.org_id,
            order_id,
            document_id,
            partner_id=found.partner.id,
            lang=lang,
        )
    except EntityNotFoundError:
        raise catalogue_status_refusal('order_link_order_not_found', 404) from None


async def resend(db: AsyncSession, token: str | None, lang: str) -> None:
    """Mail the current link to the address the seller holds, once a day."""

    found = await visit(db, token)
    if found.status != 'replaced':
        raise catalogue_status_refusal('order_link_resend_unavailable', 409)
    # Under the row lock, so two presses at once send one mail.
    current = await db.scalar(
        select(OrderLink)
        .where(
            OrderLink.organization_id == found.org_id,
            OrderLink.partner_id == found.partner.id,
            OrderLink.status == 'ACTIVE',
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if current is None:
        raise catalogue_status_refusal('order_link_resend_unavailable', 409)
    now = datetime.now(UTC)
    if current.resent_at is not None and now - current.resent_at < RESEND_EVERY:
        raise catalogue_status_refusal('order_link_resend_once_a_day', 409)
    address = str(found.partner.email)
    await _mails.mail_link(
        db,
        found.org_id,
        found.partner,
        link_address(token_of(current)),
        address,
        lang,
    )
    current.resent_at = now
    current.sent_to = address
    await db.flush()
    await journal(db, found.org_id, None, found.partner, 'sent', email=address)
