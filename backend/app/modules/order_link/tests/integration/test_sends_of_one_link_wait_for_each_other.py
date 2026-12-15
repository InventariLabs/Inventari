"""Two presses at once: three orders wait at most, and one resend mail goes out.

Both racers are parked behind a third connection that holds the link's row.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.exceptions import AppException
from app.core.testing import ModuleTestHelper
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.order_link import _sending, _visit
from app.modules.order_link.models import OrderLink, OrderLinkOrder
from app.modules.order_link.schemas import SendOrder, WantedLine
from app.modules.order_link.tests.conftest import issue
from app.modules.sales.tests.integration.test_two_confirmations_at_once_leave_one_wz import (
    _backend_pid,
    _wait_until_parked,
)

from ._page import sent

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

Racer = Callable[[AsyncSession], Coroutine[Any, Any, object]]


async def _race(engine: AsyncEngine, racer: Racer) -> list[str]:
    """What each of two equal racers met: ``done``, or the refusal's code."""
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)

    async def _run(session: AsyncSession) -> str:
        try:
            await racer(session)
        except AppException as exc:
            await session.rollback()
            detail: Any = exc.detail
            return str(detail['code'])
        await session.commit()
        return 'done'

    async with maker() as holder, maker() as one, maker() as two:
        await holder.execute(
            select(OrderLink).where(OrderLink.status == 'ACTIVE').with_for_update()
        )
        tasks = []
        try:
            for session in (one, two):
                pid = await _backend_pid(session)
                tasks.append(asyncio.create_task(_run(session)))
                await _wait_until_parked(engine, tasks[-1], pid)
        finally:
            await holder.rollback()
        return sorted(await asyncio.gather(*tasks))


class TestOneLinkAtATime:
    def test_parallel_sends_leave_three_orders_waiting_not_four(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        for _ in range(2):
            sent(client, token, (syrup, '1'))

        async def racer(session: AsyncSession) -> object:
            return await _sending.send_order(
                session,
                token,
                SendOrder(
                    key=uuid4().hex,
                    wanted_date=date.today() + timedelta(days=7),
                    lines=[WantedLine(product_id=syrup.id, quantity='1')],
                ),
                lang='en',
                client_address=None,
            )

        results = asyncio.run(_race(async_engine_fixture, racer))

        assert results == ['ORDER_LINK_TOO_MANY_WAITING', 'done']
        h.db.expire_all()
        assert h.db.query(OrderLinkOrder).count() == 3

    def test_two_presses_of_send_the_current_link_mail_it_once(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        customer: Partner,
        token: str,
    ) -> None:
        issue(client, headers, customer)

        async def racer(session: AsyncSession) -> None:
            await _visit.resend(session, token, 'en')

        results = asyncio.run(_race(async_engine_fixture, racer))

        assert results == ['ORDER_LINK_RESEND_ONCE_A_DAY', 'done']
