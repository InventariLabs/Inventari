"""Two confirmations of one order at the same moment make one WZ.

The order's row is locked for every change of its state, so the second
confirmation waits for the first, finds the order confirmed and changes
nothing. These tests park both racers behind a third connection that holds the
order's row, so the interleaving is the one that would make two WZs, not one
the scheduler happened to choose.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales._workflow import confirm_order
from app.modules.sales.models import SalesOrder, SalesOrderDocument
from app.modules.warehouse.models import Document

from ._scene import order_of, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

_PARK_TIMEOUT = 15.0


async def _backend_pid(session: AsyncSession) -> int:
    return int(await session.scalar(text('SELECT pg_backend_pid()')))


async def _wait_until_parked(
    engine: AsyncEngine, racer: asyncio.Task[Any], racer_pid: int
) -> None:
    """Return once the racer's backend waits on a lock another backend holds."""
    probe_engine = engine.execution_options(isolation_level='AUTOCOMMIT')
    async with probe_engine.connect() as probe:
        deadline = asyncio.get_running_loop().time() + _PARK_TIMEOUT
        while not racer.done():
            if await probe.scalar(
                text('SELECT cardinality(pg_blocking_pids(:racer)) > 0'),
                {'racer': racer_pid},
            ):
                return
            if asyncio.get_running_loop().time() > deadline:
                raise AssertionError('the racer never parked on the order')
            await asyncio.sleep(0.02)
    racer.result()
    raise AssertionError('the racer finished without parking on the order')


async def _race(
    engine: AsyncEngine, org_id: uuid.UUID, user_id: uuid.UUID, order_id: uuid.UUID
) -> tuple[SalesOrder, SalesOrder]:
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with maker() as holder, maker() as first, maker() as second:
        await holder.execute(
            select(SalesOrder).where(SalesOrder.id == order_id).with_for_update()
        )
        first_pid = await _backend_pid(first)
        second_pid = await _backend_pid(second)
        tasks = [
            asyncio.create_task(confirm_order(first, org_id, order_id, user_id)),
            asyncio.create_task(confirm_order(second, org_id, order_id, user_id)),
        ]
        try:
            await _wait_until_parked(engine, tasks[0], first_pid)
            await _wait_until_parked(engine, tasks[1], second_pid)
        except BaseException:
            await holder.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        await holder.rollback()
        sessions = {tasks[0]: first, tasks[1]: second}
        # Whichever racer gets the lock finishes first; the other waits for its commit.
        finished, waiting = await asyncio.wait(
            tasks, return_when=asyncio.FIRST_COMPLETED
        )
        for task in finished:
            await sessions[task].commit()
        for task in waiting:
            await task
            await sessions[task].commit()
        return tasks[0].result(), tasks[1].result()


class TestTwoConfirmationsAtOnceLeaveOneWz:
    def test_the_second_confirmation_finds_the_order_confirmed_and_adds_no_wz(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        order_id = uuid.UUID(offer['id'])

        first, second = asyncio.run(
            _race(async_engine_fixture, sales_org.id, sales_user.id, order_id)
        )

        assert {first.status, second.status} == {'CONFIRMED'}

        async def _count(session: AsyncSession) -> tuple[int, int]:
            documents = await session.scalar(
                select(func.count())
                .select_from(Document)
                .where(Document.organization_id == sales_org.id)
            )
            links = await session.scalar(
                select(func.count())
                .select_from(SalesOrderDocument)
                .where(SalesOrderDocument.order_id == order_id)
            )
            return int(documents or 0), int(links or 0)

        async def _counted() -> tuple[int, int]:
            maker = async_sessionmaker(bind=async_engine_fixture)
            async with maker() as session:
                return await _count(session)

        assert asyncio.run(_counted()) == (1, 1)
