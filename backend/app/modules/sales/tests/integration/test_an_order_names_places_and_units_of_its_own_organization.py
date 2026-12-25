"""An order and the sales settings name only this organization's places and units.

Another organization's dispatch place or unit is refused exactly as an unknown
id is, and the refused save leaves nothing behind.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.sales.models import SalesOrder

from ._scene import API, order_of, place, read, stock_line

pytestmark = pytest.mark.integration


@pytest.fixture
def stranger(h: ModuleTestHelper) -> Organization:
    return h.create_org('Another Trader', ['core', 'items', 'locations', 'sales'])


@pytest.fixture
def foreign_place(h: ModuleTestHelper, stranger: Organization) -> str:
    user = h.create_user(stranger, email='stranger@example.com')
    storage_type = h.create_storage_type(
        'Warehouse', 'WAREHOUSE', organization_id=stranger.id
    )
    return str(
        h.create_storage_location(stranger, storage_type, user, name='Their gate').id
    )


@pytest.fixture
def foreign_unit(h: ModuleTestHelper, stranger: Organization) -> str:
    unit = Uom(
        organization_id=stranger.id,
        category_id=h.get_uom('pcs').category_id,
        name='Their crate',
        symbol='crt',
    )
    h.db.add(unit)
    h.db.commit()
    return str(unit.id)


def _refused_as_unknown(response: Any, code: str) -> None:
    assert response.status_code == 404, response.text
    assert response.json()['detail']['code'] == code


def _orders(db: Session, org: Organization) -> int | None:
    db.expire_all()
    return db.scalar(
        select(func.count())
        .select_from(SalesOrder)
        .where(SalesOrder.organization_id == org.id)
    )


def test_the_settings_refuse_a_foreign_dispatch_place(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    foreign_place: str,
) -> None:
    def save(place_id: str | None) -> Any:
        return client.put(
            f'{API}/settings', headers=headers, json={'dispatch_location_id': place_id}
        )

    def saved() -> Any:
        answer = client.get(f'{API}/settings', headers=headers)
        return answer.json()['dispatch_location_id']

    _refused_as_unknown(save(foreign_place), 'STORAGE_NOT_FOUND')
    assert saved() is None

    assert save(str(shelf.id)).status_code == 200
    for refused in (foreign_place, str(uuid.uuid4())):
        _refused_as_unknown(save(refused), 'STORAGE_NOT_FOUND')
        assert saved() == str(shelf.id)

    assert save(None).status_code == 200
    assert saved() is None


def test_a_new_order_refuses_a_foreign_dispatch_place(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    sales_org: Organization,
    customer: Partner,
    priced: dict[str, Any],
    syrup: ProductTemplate,
    foreign_place: str,
) -> None:
    for refused in (foreign_place, str(uuid.uuid4())):
        response = place(
            client,
            headers,
            customer,
            [stock_line(syrup)],
            dispatch_location_id=refused,
        )
        _refused_as_unknown(response, 'STORAGE_NOT_FOUND')
    assert _orders(db_session, sales_org) == 0


def test_an_order_header_refuses_a_foreign_dispatch_place(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    priced: dict[str, Any],
    syrup: ProductTemplate,
    shelf: StorageLocation,
    foreign_place: str,
) -> None:
    order = order_of(
        client,
        headers,
        customer,
        [stock_line(syrup)],
        dispatch_location_id=str(shelf.id),
    )

    def save(**changes: Any) -> Any:
        return client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': order['version'], **changes},
        )

    for refused in (foreign_place, str(uuid.uuid4())):
        _refused_as_unknown(
            save(dispatch_location_id=refused, note='Ring the bell'),
            'STORAGE_NOT_FOUND',
        )
        after = read(client, headers, order['id'])
        assert after['dispatch_location_id'] == str(shelf.id)
        assert after['note'] is None
        assert after['version'] == order['version']

    cleared = save(dispatch_location_id=None)
    assert cleared.status_code == 200, cleared.text
    assert read(client, headers, order['id'])['dispatch_location_id'] is None


@pytest.mark.parametrize('kind', ['fee', 'product without a unit'])
def test_an_order_line_refuses_a_foreign_unit(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    customer: Partner,
    priced: dict[str, Any],
    syrup: ProductTemplate,
    foreign_unit: str,
    kind: str,
) -> None:
    def line(unit: str) -> dict[str, Any]:
        if kind == 'fee':
            return {
                'name': 'Delivery',
                'quantity': '1',
                'unit_price': '15',
                'tax_rate': '23',
                'uom_id': unit,
            }
        return stock_line(syrup, uom_id=unit)

    for refused in (foreign_unit, str(uuid.uuid4())):
        response = place(client, headers, customer, [line(refused)])
        _refused_as_unknown(response, 'UOM_NOT_FOUND')
    assert _orders(db_session, sales_org) == 0

    built_in = str(h.get_uom('pcs').id)
    order = order_of(client, headers, customer, [line(built_in)])
    assert order['lines'][0]['uom_id'] == built_in
