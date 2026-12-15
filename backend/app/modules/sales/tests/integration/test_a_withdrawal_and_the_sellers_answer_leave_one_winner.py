"""A customer withdrawing while the seller answers: one wins, the other reads the state it met.

Both racers are parked behind a third connection that holds the order's row, the
first in line first, so each order of arrival is made and not left to chance.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Callable, Coroutine
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.module_sdk import ServiceRejectionError
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales._workflow import confirm_order, end_order, withdraw_order
from app.modules.sales.models import SalesOrder

from ._customer_door import submit
from .test_two_confirmations_at_once_leave_one_wz import (
    _backend_pid,
    _wait_until_parked,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

Racer = Callable[[AsyncSession], Coroutine[Any, Any, SalesOrder]]


async def _race(
    engine: AsyncEngine, order_id: uuid.UUID, first: Racer, second: Racer
) -> tuple[str, str]:
    """Each racer's status, or the refusal it met, in the order they were given."""
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)

    async def _run(session: AsyncSession, racer: Racer) -> str:
        try:
            order = await racer(session)
        except ServiceRejectionError as exc:
            await session.rollback()
            return str(exc.key)
        await session.commit()
        return order.status

    async with maker() as holder, maker() as one, maker() as two:
        await holder.execute(
            select(SalesOrder).where(SalesOrder.id == order_id).with_for_update()
        )
        tasks = []
        try:
            for session, racer in ((one, first), (two, second)):
                pid = await _backend_pid(session)
                tasks.append(asyncio.create_task(_run(session, racer)))
                await _wait_until_parked(engine, tasks[-1], pid)
        finally:
            await holder.rollback()
        results = await asyncio.gather(*tasks)
        return results[0], results[1]


class TestAWithdrawalAndTheSellersAnswerLeaveOneWinner:
    @pytest.mark.parametrize('answer', ['confirm', 'refuse'])
    @pytest.mark.parametrize('first', ['customer', 'seller'])
    def test_the_later_one_is_refused_with_the_state_it_met(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        answer: str,
        first: str,
    ) -> None:
        order_id = submit(async_engine_fixture, sales_org, customer, (syrup, '2')).id

        def withdraw(session: AsyncSession) -> Coroutine[Any, Any, SalesOrder]:
            return withdraw_order(session, sales_org.id, order_id)

        def sellers(session: AsyncSession) -> Coroutine[Any, Any, SalesOrder]:
            # The version the seller's screen read before the customer acted.
            if answer == 'confirm':
                return confirm_order(
                    session, sales_org.id, order_id, sales_user.id, version=1
                )
            return end_order(
                session,
                sales_org.id,
                order_id,
                sales_user.id,
                reason='Sold out',
                refusal=True,
                version=1,
            )

        pair = (withdraw, sellers) if first == 'customer' else (sellers, withdraw)
        results = asyncio.run(_race(async_engine_fixture, order_id, *pair))

        won = 'CONFIRMED' if first == 'seller' and answer == 'confirm' else 'CANCELLED'
        assert results == (won, 'sales_state_forbids')
