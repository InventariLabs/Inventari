"""Fixtures for the sales module's tests: a trading organization with stock and a customer."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from decimal import Decimal
from typing import Any, cast

import pytest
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
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

API = '/api/v1/sales'


@pytest.fixture(autouse=True)
def _sales_event_subscription() -> Iterator[None]:
    """Subscribe the module to the warehouse's document events, as startup does."""
    from app.core.context import ModuleContext
    from app.core.contracts.events import EventPayload
    from app.core.events import event_bus
    from app.core.module_identity import module_scope
    from app.modules.sales._events import read_back_document

    context = ModuleContext(event_bus=event_bus)

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    # As the startup hook runs: the handler is the sales module's own, so what it
    # announces is announced by sales and not by the warehouse whose request it is.
    with module_scope('sales'):
        event_bus.subscribe('document.completed', _read)
        event_bus.subscribe('document.cancelled', _read)
    yield
    for event_type in ('document.cancelled', 'document.completed'):
        event_bus._listeners[event_type] = [
            entry
            for entry in event_bus._listeners.get(event_type, [])
            if entry[0] is not _read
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
def trading(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    syrup: ProductTemplate,
    stocked: Item,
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
