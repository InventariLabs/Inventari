"""What the tests of a customer's order share: the sales API called as a module calls it."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.sales.sales_api import SubmittedOrderDTO, sales_api
from app.modules.sales.schemas import OrderLineInput
from tests.integration._shelf import run_in_async_session


def call[T](engine: AsyncEngine, work: Callable[[AsyncSession], Awaitable[T]]) -> T:
    return run_in_async_session(engine, work)


def lines_of(*wanted: tuple[Any, str]) -> list[OrderLineInput]:
    return [
        OrderLineInput(product_template_id=product.id, quantity=quantity)
        for product, quantity in wanted
    ]


def submit(
    engine: AsyncEngine,
    org: Organization,
    customer: Partner,
    *wanted: tuple[Any, str],
    **extra: Any,
) -> SubmittedOrderDTO:
    async def _go(session: AsyncSession) -> SubmittedOrderDTO:
        return await sales_api.submit_order_async(
            session,
            org.id,
            partner_id=customer.id,
            lines=lines_of(*wanted),
            **extra,
        )

    return call(engine, _go)


def orders_of(engine: AsyncEngine, org: Organization, partner_id: UUID) -> list[Any]:
    async def _go(session: AsyncSession) -> list[Any]:
        return await sales_api.partner_orders_async(session, org.id, partner_id)

    return call(engine, _go)


def mails(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Every mail queued from here on, instead of being sent."""

    sent: list[dict[str, Any]] = []

    async def _with_attachment(**kwargs: Any) -> bool:
        sent.append(kwargs)
        return True

    async def _plain(
        to_email: str, subject: str, html_content: str, **kwargs: Any
    ) -> bool:
        sent.append(
            {
                'to_email': to_email,
                'subject': subject,
                'html_content': html_content,
                **kwargs,
            }
        )
        return True

    monkeypatch.setattr(core_api.email, 'send_with_attachment_async', _with_attachment)
    monkeypatch.setattr(core_api.email, 'send_async', _plain)
    return sent
