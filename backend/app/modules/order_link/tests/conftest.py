"""A trading organization with the order link on, a customer and a priced product."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.sales.tests.conftest import (
    _sales_event_subscription,
    customer,
    headers,
    in_days,
    making,
    priced,
    sales_user,
    shelf,
    stocked,
    supplier,
    syrup,
    trading,
)
from app.modules.sales.tests.integration._customer_door import mails

__all__ = [
    '_sales_event_subscription',
    'customer',
    'headers',
    'in_days',
    'making',
    'priced',
    'sales_user',
    'shelf',
    'stocked',
    'supplier',
    'syrup',
    'trading',
]

API = '/api/v1/order-link'
PUBLIC = '/public/order-link'


@pytest.fixture
def sales_org(h: ModuleTestHelper) -> Organization:
    org = h.create_org(
        'Sales Test Org',
        [
            'core',
            'items',
            'locations',
            'categories',
            'warehouse',
            'sales',
            'order_link',
        ],
    )
    org.currency = 'EUR'
    h.db.commit()
    return org


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Every mail queued, on an installation that can send."""

    async def _can_send(db: object, organization_id: object) -> bool:
        return True

    monkeypatch.setattr(core_api.email, 'can_send_async', _can_send)
    return mails(monkeypatch)


def issue(
    client: TestClient, headers: dict[str, str], partner: Partner, **body: Any
) -> str:
    """A new link for the partner; its token."""

    response = client.post(
        f'{API}/partners/{partner.id}/link', headers=headers, json=body
    )
    assert response.status_code == 201, response.text
    return response.json()['url'].split('#')[1]


@pytest.fixture
def token(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    trading: dict[str, Any],
    outbox: list[dict[str, Any]],
) -> str:
    return issue(client, headers, customer)
