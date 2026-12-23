"""The order and order link the QA one-row organization holds.

Kept out of ``commands_qa`` so importing the command module does not pull a
module's tables into ``Base.metadata`` before the reset wipe walks it: this
module is imported only when the one-row fixture seeds the rows.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link._links import token_hash
from app.modules.order_link.models import OrderLink, OrderLinkOrder
from app.modules.sales._customer import _asked_of
from app.modules.sales.models import SalesOrder, SalesOrderLine


async def seed_order_and_link(
    db: AsyncSession,
    org: Organization,
    user: User,
    template: ProductTemplate,
) -> dict[str, int]:
    """Create the one order and one order link when the organization has none."""
    created: dict[str, int] = {}

    customer = (
        await db.scalars(
            select(Partner)
            .where(
                Partner.organization_id == org.id,
                Partner.type.in_(('CUSTOMER', 'BOTH')),
            )
            .order_by(Partner.name)
        )
    ).first()
    if customer is None:
        customer = Partner(
            organization_id=org.id,
            name='QA Customer',
            type='CUSTOMER',
            created_by=user.id,
        )
        db.add(customer)
        await db.flush()
        created['partner'] = created.get('partner', 0) + 1

    order = (
        await db.scalars(
            select(SalesOrder)
            .where(SalesOrder.organization_id == org.id)
            .order_by(SalesOrder.created_at, SalesOrder.id)
        )
    ).first()
    if order is None:
        price = Decimal('10.00')
        order = SalesOrder(
            id=uuid.uuid4(),
            organization_id=org.id,
            number=f'SO/{datetime.now(UTC).year}/QA001',
            status='AWAITING',
            origin='link',
            partner_id=customer.id,
            created_by=user.id,
        )
        order.lines.append(
            SalesOrderLine(
                line_number=1,
                product_template_id=template.id,
                name=template.name,
                is_stock=True,
                quantity=Decimal('1'),
                uom_id=template.uom_id,
                list_price=price,
                price_source='base',
                discount_percent=Decimal('0'),
                unit_price=price,
                tax_rate=Decimal('0'),
                line_net=price,
                line_tax=Decimal('0'),
                line_gross=price,
                quantity_shipped=Decimal('0'),
                quantity_returned=Decimal('0'),
                quantity_reserved=Decimal('0'),
            )
        )
        db.add(order)
        await db.flush()
        asked = await _asked_of(db, org.id, order)
        order.asked = asked.model_dump(mode='json')
        created['sales_order'] = 1

    link = (
        await db.scalars(
            select(OrderLink)
            .where(OrderLink.organization_id == org.id)
            .order_by(OrderLink.created_at, OrderLink.id)
        )
    ).first()
    if link is None:
        token = secrets.token_urlsafe(32)
        link = OrderLink(
            id=uuid.uuid4(),
            organization_id=org.id,
            partner_id=order.partner_id or customer.id,
            token_sha256=token_hash(token),
            token_sealed=core_api.secrets.encrypt_for_module('order_link', token),
            status='ACTIVE',
            created_by=user.id,
        )
        db.add(link)
        await db.flush()
        created['order_link'] = 1

    existing = await db.scalar(
        select(OrderLinkOrder.id).where(OrderLinkOrder.organization_id == org.id)
    )
    if existing is None:
        link.last_opened_at = link.last_used_at = order.created_at
        db.add(
            OrderLinkOrder(
                organization_id=org.id,
                partner_id=order.partner_id or customer.id,
                link_id=link.id,
                order_id=order.id,
                number=order.number,
                submit_key=f'qa-{order.number}',
            )
        )
        created['order_link_order'] = 1

    return created
