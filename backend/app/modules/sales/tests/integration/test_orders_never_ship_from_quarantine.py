"""Goods held in quarantine are not sold, whichever way the place was named."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User

from ._scene import API, order_of, place, read, stock_line

pytestmark = pytest.mark.integration


@pytest.fixture
def main(
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
) -> StorageLocation:
    """An ordinary place beside the one the goods stand on."""
    storage_type = db_session.get(StorageType, shelf.storage_type_id)
    assert storage_type is not None
    return h.create_storage_location(sales_org, storage_type, sales_user, name='Main')


def _quarantine(
    client: TestClient, headers: dict[str, str], location: StorageLocation
) -> None:
    response = client.put(
        '/api/v1/warehouse/profile',
        headers=headers,
        json={'quarantine_location_id': str(location.id)},
    )
    assert response.status_code == 200, response.text


def _ship_from(
    client: TestClient, headers: dict[str, str], location: StorageLocation
) -> Any:
    return client.put(
        f'{API}/settings',
        headers=headers,
        json={'dispatch_location_id': str(location.id)},
    )


def _settings(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get(f'{API}/settings', headers=headers)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _refused(response: Any) -> None:
    assert response.status_code == 400, response.text
    assert response.json()['detail']['code'] == 'SALES_DISPATCH_FROM_QUARANTINE'


def test_the_settings_refuse_quarantine_and_every_place_inside_it(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
    main: StorageLocation,
) -> None:
    storage_type = db_session.get(StorageType, shelf.storage_type_id)
    assert storage_type is not None
    inside = h.create_storage_location(
        sales_org, storage_type, sales_user, name='Cage', parent_id=shelf.id
    )
    _quarantine(client, headers, shelf)
    assert _ship_from(client, headers, main).status_code == 200

    for held in (shelf, inside):
        _refused(_ship_from(client, headers, held))
        assert _settings(client, headers)['dispatch_location_id'] == str(main.id)


def _receiving_area(
    client: TestClient, headers: dict[str, str], warehouse: StorageLocation
) -> str:
    response = client.put(
        f'/api/v1/warehouse/putaway/receiving-modes/{warehouse.id}',
        headers=headers,
        json={'two_step': True},
    )
    assert response.status_code == 200, response.text
    area: str = response.json()['receiving_location_id']
    return area


def _offered(client: TestClient, headers: dict[str, str]) -> set[str]:
    """What a picker of dispatch places asks the location list for."""
    response = client.get(
        '/api/v1/locations',
        headers=headers,
        params={'limit': 200, 'exclude_quarantine': 'true'},
    )
    assert response.status_code == 200, response.text
    return {row['id'] for row in response.json()['items']}


def test_a_receiving_area_is_still_a_place_to_ship_from(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
    main: StorageLocation,
) -> None:
    storage_type = db_session.get(StorageType, shelf.storage_type_id)
    assert storage_type is not None
    inside = h.create_storage_location(
        sales_org, storage_type, sales_user, name='Cage', parent_id=shelf.id
    )
    area = _receiving_area(client, headers, main)
    _quarantine(client, headers, shelf)

    offered = _offered(client, headers)

    assert {area, str(main.id)} <= offered
    assert not {str(shelf.id), str(inside.id)} & offered
    saved = client.put(
        f'{API}/settings', headers=headers, json={'dispatch_location_id': area}
    )
    assert saved.status_code == 200, saved.text


def test_quarantine_inside_a_receiving_area_is_still_quarantine(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
    main: StorageLocation,
) -> None:
    storage_type = db_session.get(StorageType, shelf.storage_type_id)
    assert storage_type is not None
    area = _receiving_area(client, headers, main)
    held = h.create_storage_location(
        sales_org, storage_type, sales_user, name='Held', parent_id=UUID(area)
    )
    _quarantine(client, headers, held)

    offered = _offered(client, headers)

    assert area in offered
    assert str(held.id) not in offered
    _refused(_ship_from(client, headers, held))


def test_an_order_refuses_quarantine_as_its_own_place(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    priced: dict[str, Any],
    syrup: ProductTemplate,
    shelf: StorageLocation,
    main: StorageLocation,
) -> None:
    _quarantine(client, headers, shelf)
    line = stock_line(syrup)
    _refused(
        place(client, headers, customer, [line], dispatch_location_id=str(shelf.id))
    )

    order = order_of(
        client, headers, customer, [line], dispatch_location_id=str(main.id)
    )
    _refused(
        client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={
                'version': order['version'],
                'dispatch_location_id': str(shelf.id),
            },
        )
    )
    assert read(client, headers, order['id'])['dispatch_location_id'] == str(main.id)


def test_a_dispatch_place_turned_into_quarantine_stops_giving_goods(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    priced: dict[str, Any],
    syrup: ProductTemplate,
    stocked: Item,
    shelf: StorageLocation,
) -> None:
    def available() -> Decimal:
        response = client.get(
            f'{API}/supply',
            headers=headers,
            params={'product_template_id': str(syrup.id)},
        )
        assert response.status_code == 200, response.text
        return Decimal(response.json()['available'])

    assert _ship_from(client, headers, shelf).status_code == 200
    assert available() > 0
    _quarantine(client, headers, shelf)

    assert available() == 0
    order = order_of(client, headers, customer, [stock_line(syrup)])
    assert Decimal(order['lines'][0]['quantity_reserved']) == 0
    assert order['documents'] == []


def test_a_warehouse_default_in_quarantine_gives_way_to_the_one_other_place(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    main: StorageLocation,
) -> None:
    response = client.put(
        '/api/v1/warehouse/settings/type-configs/OUT',
        headers=headers,
        json={
            'document_type': 'OUT',
            'default_source_location_id': str(shelf.id),
        },
    )
    assert response.status_code == 200, response.text
    assert _settings(client, headers)['default_dispatch_location_id'] == str(shelf.id)

    _quarantine(client, headers, shelf)

    assert _settings(client, headers)['default_dispatch_location_id'] == str(main.id)
