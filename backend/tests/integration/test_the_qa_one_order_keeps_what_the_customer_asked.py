"""The QA one-row organization's order keeps what the customer sent.

Its order is written as a link order, so the seller's detail has to read the
incoming-order shape with ``asked`` filled the way a submission fills it.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.user import User
from app.modules.sales._view import order_out
from app.modules.sales.models import SalesOrder

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _org_and_admin(db: AsyncSession) -> tuple[Organization, User]:
    from app.services.auth_service import get_password_hash

    org = Organization(name=f'QA One {uuid.uuid4().hex[:6]}')
    db.add(org)
    await db.flush()
    user = User(
        email=f'{uuid.uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('testpassword123'),
        full_name='QA One',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    db.add(user)
    await db.flush()
    return org, user


async def test_the_one_order_detail_returns_what_was_asked(
    real_async_db_session: AsyncSession,
):
    from app.cli.commands_qa import _seed_one

    db = real_async_db_session
    org, user = await _org_and_admin(db)
    created = await _seed_one(db, org, user)
    assert created['sales_order'] == 1
    order = (
        await db.scalars(select(SalesOrder).where(SalesOrder.organization_id == org.id))
    ).one()
    assert order.asked is not None

    detail = await order_out(db, org.id, order)

    assert detail.asked is not None
    assert detail.asked.lines[0].line_id == order.lines[0].id
    assert (
        detail.asked.lines[0].product_template_id == order.lines[0].product_template_id
    )
    assert detail.asked.total_gross == order.lines[0].line_gross
