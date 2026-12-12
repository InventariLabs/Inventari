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
from app.modules.sales.tests.integration._sources import a_recipe_for
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

API = '/api/v1/sales'


@pytest.fixture(autouse=True)
def _sales_event_subscription() -> Iterator[None]:
    """Subscribe the module to what it hears, as startup does.

    The warehouse's documents, the runs of production and the purchase orders;
    purchasing also hears the documents, to know what of an order arrived.
    """
    from app.core.context import ModuleContext
    from app.core.contracts.events import EventPayload
    from app.core.events import event_bus
    from app.core.module_identity import bind_module, reset_module
    from app.core.module_registry import module_registry
    from app.modules.sales._events import (
        SOURCE_EVENTS,
        read_back_document,
        source_reader,
    )

    context = ModuleContext(event_bus=event_bus)

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    heard: list[tuple[str, str, Any]] = [
        ('sales', 'document.completed', _read),
        ('sales', 'document.cancelled', _read),
    ]
    purchasing = next(
        (
            module
            for module in module_registry.get_all()
            if module.metadata.name == 'purchase_orders'
        ),
        None,
    )
    if purchasing is not None:
        orders = cast(Any, purchasing)
        orders._context = context
        heard += [
            (
                'purchase_orders',
                'document.completed',
                orders._handle_document_completed,
            ),
            (
                'purchase_orders',
                'document.cancelled',
                orders._handle_document_cancelled,
            ),
        ]
    heard += [
        ('sales', event, source_reader(event, context)) for event in SOURCE_EVENTS
    ]
    # Each under its module's identity, as the loader's startup subscribes.
    for module, event, handler in heard:
        token = bind_module(module)
        try:
            event_bus.subscribe(event, handler)
        finally:
            reset_module(token)
    yield
    for _, event, handler in heard:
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
