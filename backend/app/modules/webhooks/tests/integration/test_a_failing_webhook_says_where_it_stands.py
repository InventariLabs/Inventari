"""What an endpoint that is failing, or off, tells the person reading it.

An event raised while an endpoint is off leaves a row in its delivery history
that nothing ever sends, and the endpoint's response carries the count of them.
While deliveries fail, the response carries the cause of the last attempt, the
time of the next retry and the number of failures that switches it off.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import app.database
from app.core.events import SystemEvent, TenantEventPayload
from app.models.organization import Organization
from app.modules.webhooks._webhook_workers import retry_failed_deliveries
from app.modules.webhooks.models import WebhookDeliveryLog, WebhookEndpoint
from app.modules.webhooks.router import list_endpoints
from app.modules.webhooks.schemas import WebhookEndpointResponse
from app.modules.webhooks.webhook_service import dispatch_event

pytestmark = pytest.mark.usefixtures('frozen_clock')

TABLES = 'webhook_delivery_logs, webhook_endpoints, organizations'

SessionFactory = async_sessionmaker[AsyncSession]


@pytest.fixture
async def session_factory(
    async_engine_fixture: Any,
    setup_test_db: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> SessionFactory:
    factory = async_sessionmaker(
        async_engine_fixture, class_=AsyncSession, expire_on_commit=False
    )
    async with factory() as session:
        await session.execute(text(f'TRUNCATE {TABLES} RESTART IDENTITY CASCADE'))
        await session.commit()
    monkeypatch.setattr(app.database, 'AsyncSessionLocal', factory)
    return factory


async def _endpoint(factory: SessionFactory, **fields: Any) -> WebhookEndpoint:
    async with factory() as session:
        org = Organization(
            name=f'org-{uuid.uuid4().hex[:8]}', enabled_modules=['webhooks']
        )
        session.add(org)
        await session.flush()
        endpoint = WebhookEndpoint(
            organization_id=org.id,
            name='Receiver',
            url='https://example.com/hook',
            event_types=['item.created'],
            **fields,
        )
        session.add(endpoint)
        await session.commit()
        return endpoint


async def _emit(endpoint: WebhookEndpoint) -> None:
    await dispatch_event(
        SystemEvent.ITEM_CREATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(endpoint.organization_id),
                'item': {'name': 'Flour'},
            }
        ),
    )


async def _rows(
    factory: SessionFactory, endpoint: WebhookEndpoint
) -> list[WebhookDeliveryLog]:
    async with factory() as session:
        stmt = select(WebhookDeliveryLog).where(
            WebhookDeliveryLog.webhook_endpoint_id == endpoint.id
        )
        return list((await session.execute(stmt)).scalars().all())


async def _listed(
    factory: SessionFactory, endpoint: WebhookEndpoint
) -> WebhookEndpointResponse:
    """The endpoint as the list route answers it."""
    user = AsyncMock()
    user.organization_id = endpoint.organization_id
    async with factory() as session:
        page = await list_endpoints(limit=50, offset=0, current_user=user, db=session)
    return page.items[0]


@pytest.mark.integration
class TestEventsRaisedWhileOff:
    @pytest.mark.parametrize('cut_off', [True, False], ids=['breaker', 'by-hand'])
    async def test_each_one_is_listed_and_never_sent(
        self, session_factory: SessionFactory, cut_off: bool
    ) -> None:
        endpoint = await _endpoint(
            session_factory,
            is_active=False,
            auto_disabled_at=datetime.now(UTC) if cut_off else None,
        )

        with (
            patch(
                'app.modules.webhooks.webhook_service._attempt_delivery'
            ) as first_attempt,
            patch(
                'app.modules.webhooks._webhook_workers._attempt_delivery'
            ) as retry_attempt,
        ):
            await _emit(endpoint)
            await _emit(endpoint)
            # Switching back on sends none of them.
            async with session_factory() as session:
                stored = await session.get_one(WebhookEndpoint, endpoint.id)
                stored.is_active = True
                await session.commit()
            async with session_factory() as session:
                await retry_failed_deliveries(session)

        first_attempt.assert_not_called()
        retry_attempt.assert_not_called()
        rows = await _rows(session_factory, endpoint)
        assert [(r.delivery_status, r.attempt_number) for r in rows] == [
            ('missed', 0),
            ('missed', 0),
        ]
        assert rows[0].payload_json['data']['item']['name'] == 'Flour'
        # No receiver ever saw an id for it.
        assert rows[0].delivery_id is None
        assert (await _listed(session_factory, endpoint)).missed_events == 2

    async def test_an_event_nobody_subscribed_to_leaves_nothing(
        self, session_factory: SessionFactory
    ) -> None:
        endpoint = await _endpoint(session_factory, is_active=False)

        await dispatch_event(
            SystemEvent.ITEM_DELETED,
            TenantEventPayload.model_validate(
                {'organization_id': str(endpoint.organization_id)}
            ),
        )

        assert await _rows(session_factory, endpoint) == []


@pytest.mark.integration
class TestWhileRetriesRun:
    async def test_the_cause_the_retry_and_the_limit_are_told(
        self, session_factory: SessionFactory
    ) -> None:
        endpoint = await _endpoint(session_factory, max_retries=3)
        refused = (
            'Could not connect to example.com. The address may be wrong, a '
            'firewall may be blocking it, or the receiver may be down.'
        )

        with patch(
            'app.modules.webhooks.webhook_service._attempt_delivery',
            return_value=(False, None, None, refused),
        ):
            await _emit(endpoint)

        listed = await _listed(session_factory, endpoint)
        assert listed.last_error_cause == 'connect_failed'
        assert listed.next_retry_at is not None
        assert listed.next_retry_at > datetime.now(UTC) - timedelta(minutes=1)
        assert listed.disable_after_failures == 10
        assert listed.missed_events == 0

    async def test_a_receivers_own_answer_is_not_handed_to_the_card(
        self, session_factory: SessionFactory
    ) -> None:
        """The status says who refused; the body stays in the delivery log."""
        endpoint = await _endpoint(session_factory, max_retries=0)

        with patch(
            'app.modules.webhooks.webhook_service._attempt_delivery',
            return_value=(False, 500, None, '<html>boom</html>'),
        ):
            await _emit(endpoint)

        listed = await _listed(session_factory, endpoint)
        assert listed.last_status_code == 500
        assert listed.last_error is None
        assert listed.next_retry_at is None
