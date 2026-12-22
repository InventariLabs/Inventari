"""The QA fixture's "many" organization has an answering AI reader bound."""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.llm.stub_client import STUB_URL_PREFIX, StubClient
from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.user import User

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _org_and_admin(db: AsyncSession) -> tuple[Organization, User]:
    from app.services.auth_service import get_password_hash

    org = Organization(name=f'QA Many {uuid.uuid4().hex[:6]}')
    db.add(org)
    await db.flush()
    user = User(
        email=f'{uuid.uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('testpassword123'),
        full_name='QA Many',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    db.add(user)
    await db.flush()
    return org, user


async def test_many_binds_both_sales_ai_purposes_to_the_stub(
    real_async_db_session: AsyncSession,
):
    from app.cli.commands_qa import _seed_ai_stub

    db = real_async_db_session
    org, user = await _org_and_admin(db)

    assert await _seed_ai_stub(db, org, user) is True
    assert await _seed_ai_stub(db, org, user) is False

    connections = await core_api.ai_connections.list_async(db, org.id)
    assert len(connections) == 1
    connection = connections[0]
    assert connection.api_base_url.startswith(STUB_URL_PREFIX)
    assert connection.capabilities == ['text', 'vision']

    purposes = {
        purpose.key: purpose
        for purpose in await core_api.ai_connections.list_purposes_async(db, org.id)
    }
    assert purposes['sales.order_parse'].bound_connection_id == connection.id
    assert purposes['sales.order_photo'].bound_connection_id == connection.id
    assert purposes['sales.order_parse'].usable is True
    assert purposes['sales.order_photo'].usable is True

    client = await core_api.llm.get_client_for_purpose_async(
        db, org.id, 'sales.order_parse'
    )
    assert isinstance(client, StubClient)


async def test_blank_turns_sales_and_the_order_link_on(
    real_async_db_session: AsyncSession,
):
    from app.cli.commands_qa import _enable_qa_modules

    db = real_async_db_session
    org, user = await _org_and_admin(db)
    org.enabled_modules = ['core', 'items', 'locations', 'categories', 'warehouse']
    await db.flush()

    await _enable_qa_modules(db, org, user, ('sales', 'order_link'))

    assert 'sales' in org.enabled_modules
    assert 'order_link' in org.enabled_modules
    assert 'partners' in org.enabled_modules
