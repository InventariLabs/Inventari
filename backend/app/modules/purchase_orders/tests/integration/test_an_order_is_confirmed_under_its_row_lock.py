"""An order is confirmed, or released by an approval, under its row lock.

A cancel in flight is waited for, and the cancelled order stays cancelled.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.exceptions import ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.approvals.approvals_api import TargetDecision
from app.modules.purchase_orders._approval_decisions import apply_approval_decision
from app.modules.purchase_orders._service_crud import get_purchase_order
from app.modules.purchase_orders._service_workflow import confirm_purchase_order
from app.modules.purchase_orders.models import PurchaseOrder
from tests.integration._held_row import meet_a_held_row

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _order(db: AsyncSession, status: str) -> PurchaseOrder:
    org = Organization(
        name=f'Order {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'warehouse', 'purchase_orders'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'po_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    supplier = Partner(organization_id=org.id, name='Mill', type='SUPPLIER')
    db.add(supplier)
    await db.flush()
    order = PurchaseOrder(
        organization_id=org.id,
        number=f'PO/T/{uuid.uuid4().hex[:6]}',
        status=status,
        partner_id=supplier.id,
        created_by=user.id,
    )
    db.add(order)
    await db.commit()
    return order


def _cancelled(order: PurchaseOrder) -> Any:
    return (
        update(PurchaseOrder)
        .where(PurchaseOrder.id == order.id)
        .values(status='CANCELLED')
    )


async def _status(db: AsyncSession, order: PurchaseOrder) -> str | None:
    status: str | None = await db.scalar(
        select(PurchaseOrder.status).where(PurchaseOrder.id == order.id)
    )
    return status


async def test_a_confirm_decides_on_the_cancel_in_flight(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    order = await _order(db, 'DRAFT')

    async def go(session: AsyncSession) -> Any:
        return await confirm_purchase_order(
            session, order.organization_id, order.id, order.created_by
        )

    outcome = await meet_a_held_row(_cancelled(order), go)

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'po_confirm_invalid_status'
    assert await _status(db, order) == 'CANCELLED'


async def test_a_release_leaves_the_order_cancelled_in_flight(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    order = await _order(db, 'PENDING_APPROVAL')

    async def go(session: AsyncSession) -> None:
        await apply_approval_decision(
            session,
            TargetDecision(
                organization_id=order.organization_id,
                target_type='purchase_order',
                target_id=order.id,
                request_id=uuid.uuid4(),
                outcome='CANCELLED',
                requester_id=order.created_by,
                released=True,
            ),
        )

    outcome = await meet_a_held_row(_cancelled(order), go)

    assert outcome is None, outcome
    assert await _status(db, order) == 'CANCELLED'


async def test_a_locked_read_refreshes_an_order_the_session_already_holds(
    real_async_db_session: AsyncSession,
) -> None:
    """The lock reads the row again; the instance read earlier is not trusted."""
    db = real_async_db_session
    order = await _order(db, 'DRAFT')
    factory = async_sessionmaker(db.bind, expire_on_commit=False)
    async with factory() as gate:
        held = await get_purchase_order(gate, order.organization_id, order.id)
        assert held is not None and held.status == 'DRAFT'
        await db.execute(_cancelled(order))
        await db.commit()

        with pytest.raises(ServiceRejectionError) as refused:
            await confirm_purchase_order(
                gate, order.organization_id, order.id, order.created_by
            )

    assert refused.value.key == 'po_confirm_invalid_status'
