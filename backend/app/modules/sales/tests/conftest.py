"""Fixtures for the sales module's tests: a trading organization with stock and a customer."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, cast

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.sales.tests.integration._sources import InDays, a_recipe_for
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

API = '/api/v1/sales'
APPROVALS = '/api/v1/approvals'


@pytest.fixture(autouse=True)
def _sales_event_subscription() -> Iterator[None]:
    """Subscribe the module to what it hears, as startup does.

    The warehouse's documents, the runs of production and the purchase orders.
    """
    from app.core.context import ModuleContext
    from app.core.contracts.events import EventPayload
    from app.core.events import event_bus
    from app.core.module_identity import bind_module, reset_module
    from app.modules.sales._events import (
        DOCUMENT_EVENTS,
        SOURCE_EVENTS,
        read_back_document,
        read_returned_document,
        source_reader,
    )

    context = ModuleContext(event_bus=event_bus)

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    async def _returned(payload: EventPayload) -> None:
        await read_returned_document(payload, context)

    heard: list[tuple[str, Any]] = [(event, _read) for event in DOCUMENT_EVENTS]
    heard.append(('document.returned', _returned))
    heard += [(event, source_reader(event, context)) for event in SOURCE_EVENTS]
    # Under the module's identity, as the loader's startup subscribes.
    token = bind_module('sales')
    try:
        for event, handler in heard:
            event_bus.subscribe(event, handler)
    finally:
        reset_module(token)
    yield
    for event, handler in heard:
        event_bus._listeners[event] = [
            entry
            for entry in event_bus._listeners.get(event, [])
            if entry[0] != handler
        ]


@pytest.fixture
def sales_org(h: ModuleTestHelper) -> Organization:
    org = h.create_org(
        'Sales Test Org',
        ['core', 'items', 'locations', 'categories', 'warehouse', 'sales'],
    )
    org.currency = 'EUR'
    h.db.commit()
    return org


@pytest.fixture
def sales_user(h: ModuleTestHelper, sales_org: Organization) -> User:
    return h.create_user(sales_org, email='sales@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, sales_user: User) -> dict[str, str]:
    return h.get_auth_headers(sales_user)


@pytest.fixture
def shelf(
    h: ModuleTestHelper, sales_org: Organization, sales_user: User
) -> StorageLocation:
    storage_type = cast(
        StorageType,
        h.create_storage_type('Warehouse', 'WAREHOUSE', organization_id=sales_org.id),
    )
    return h.create_storage_location(
        sales_org, storage_type, sales_user, name='Dispatch'
    )


@pytest.fixture
def customer(h: ModuleTestHelper, sales_org: Organization, sales_user: User) -> Partner:
    partner = h.create_partner(
        sales_org,
        sales_user,
        name='Café Aroma',
        type='CUSTOMER',
        email='cafe@example.com',
    )
    partner.tax_id = 'PL5252525252'
    partner.address = {'street': 'Kawowa 1', 'city': 'Kraków', 'postal_code': '30-001'}
    h.db.commit()
    return partner


@pytest.fixture
def syrup(h: ModuleTestHelper, sales_org: Organization) -> ProductTemplate:
    return h.create_template(
        sales_org, name='Raspberry syrup', sku='SYR-1', barcode='5901234123457'
    )


def stock_of(
    engine: AsyncEngine,
    db: Session,
    org: Organization,
    template: ProductTemplate,
    shelf: StorageLocation,
    quantity: str,
) -> uuid.UUID:
    """Put *quantity* of the product on the shelf as a stock record; its id."""
    db.commit()

    async def _put(session: AsyncSession) -> uuid.UUID:
        keeper = await shelf_keeper(session, org.id)
        return (
            await put_on_shelf(session, keeper, template, shelf.id, Decimal(quantity))
        ).id

    record = run_in_async_session(engine, _put)
    db.expire_all()
    return record


@pytest.fixture
def stocked(
    async_engine_fixture: AsyncEngine,
    db_session: Session,
    sales_org: Organization,
    syrup: ProductTemplate,
    shelf: StorageLocation,
) -> Item:
    record_id = stock_of(
        async_engine_fixture, db_session, sales_org, syrup, shelf, '100'
    )
    item = db_session.get(Item, record_id)
    assert item is not None
    return item


@pytest.fixture
def priced(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    syrup: ProductTemplate,
) -> dict[str, Any]:
    """The shelf is the dispatch place and the syrup has a base price of 11.50."""
    put = client.put(
        f'{API}/settings', headers=headers, json={'dispatch_location_id': str(shelf.id)}
    )
    assert put.status_code == 200, put.text
    price = client.put(
        f'{API}/prices/base/{syrup.id}', headers=headers, json={'price': '11.50'}
    )
    assert price.status_code == 200, price.text
    return {'shelf': shelf, 'syrup': syrup}


@pytest.fixture
def trading(stocked: Item, priced: dict[str, Any]) -> dict[str, Any]:
    """``priced``, with 100 bottles of the syrup on the shelf."""
    return priced


@pytest.fixture
def making(
    h: ModuleTestHelper,
    sales_org: Organization,
    client: TestClient,
    headers: dict[str, str],
    priced: dict[str, Any],
    syrup: ProductTemplate,
    shelf: StorageLocation,
) -> None:
    """Production and purchasing switched on, a recipe for the syrup, none in stock."""
    sales_org.enabled_modules = [
        *sales_org.enabled_modules,
        'maker',
        'purchase_orders',
    ]
    h.db.commit()
    a_recipe_for(h, sales_org, client, headers, syrup, shelf)


@pytest.fixture
def supplier(h: ModuleTestHelper, sales_org: Organization, sales_user: User) -> Partner:
    return h.create_partner(sales_org, sales_user, name='Orchard', type='SUPPLIER')


@pytest.fixture
def in_days(frozen_clock: time_machine.Traveller) -> InDays:
    """Dates counted from today, on a clock held still for the whole test."""

    def _in_days(days: int) -> str:
        return (date.today() + timedelta(days=days)).isoformat()

    return _in_days


@pytest.fixture
def goods_issue_approvals(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
) -> Organization:
    """A document workflow that parks a goods issue until somebody decides it."""

    sales_org.enabled_modules = [*sales_org.enabled_modules, 'approvals']
    h.db.commit()
    h.set_module_settings(sales_org, 'approvals', {'allow_admin_self_approve': True})
    created = client.post(
        f'{APPROVALS}/workflows',
        headers=headers,
        json={
            'target_type': 'document',
            'requester_scope': {'everyone': True},
            'is_active': True,
            'expected_scope': {'holds': 'all'},
            'name': 'Goods issue sign-off',
            'stages': [
                {
                    'order': 1,
                    'role': 'manager',
                    'label': 'Manager Approval',
                    'approver_user_ids': [],
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    return sales_org
