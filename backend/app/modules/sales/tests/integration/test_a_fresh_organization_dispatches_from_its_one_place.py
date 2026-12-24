"""The first order on a fresh organization goes out of the one place it has."""

from __future__ import annotations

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

from ._scene import API, DOCUMENTS, order_of, stock_line

pytestmark = pytest.mark.integration


def _price(
    client: TestClient,
    headers: dict[str, str],
    syrup: ProductTemplate,
) -> None:
    response = client.put(
        f'{API}/prices/base/{syrup.id}', headers=headers, json={'price': '11.50'}
    )
    assert response.status_code == 200, response.text


def _supply(
    client: TestClient, headers: dict[str, str], syrup: ProductTemplate
) -> dict[str, object]:
    response = client.get(
        f'{API}/supply',
        headers=headers,
        params={'product_template_id': str(syrup.id)},
    )
    assert response.status_code == 200, response.text
    body: dict[str, object] = response.json()
    return body


class TestAFreshOrganizationDispatchesFromItsOnePlace:
    def test_confirming_an_offer_takes_the_goods_from_the_only_place(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        shelf: StorageLocation,
    ) -> None:
        """With one place and no dispatch setting, confirming picks it."""
        _price(client, headers, syrup)
        assert _supply(client, headers, syrup)['dispatch_location_id'] == str(shelf.id)
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        confirmed = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text
        body = confirmed.json()
        assert body['status'] == 'CONFIRMED'
        assert len(body['documents']) == 1
        document = client.get(
            f'{DOCUMENTS}/{body["documents"][0]["document_id"]}', headers=headers
        )
        assert document.status_code == 200, document.text
        assert document.json()['source_location_id'] == str(shelf.id)
        settings = client.get(f'{API}/settings', headers=headers)
        assert settings.status_code == 200, settings.text
        assert settings.json() == {
            'dispatch_location_id': None,
            'default_dispatch_location_id': str(shelf.id),
        }

    def test_two_places_without_a_setting_still_ask_which_one(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        shelf: StorageLocation,
    ) -> None:
        """A fallback never guesses between two places."""
        storage_type = db_session.get(StorageType, shelf.storage_type_id)
        assert storage_type is not None
        h.create_storage_location(
            sales_org, storage_type, sales_user, name='Second warehouse'
        )
        _price(client, headers, syrup)
        assert _supply(client, headers, syrup)['dispatch_location_id'] is None
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        refused = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_NO_DISPATCH_LOCATION'
        settings = client.get(f'{API}/settings', headers=headers)
        assert settings.status_code == 200, settings.text
        assert settings.json() == {
            'dispatch_location_id': None,
            'default_dispatch_location_id': None,
        }

    def test_a_place_goods_are_held_back_in_is_not_chosen(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        shelf: StorageLocation,
    ) -> None:
        """A quarantine shelf beside the one warehouse leaves one place to dispatch from."""
        storage_type = db_session.get(StorageType, shelf.storage_type_id)
        assert storage_type is not None
        quarantine = h.create_storage_location(
            sales_org, storage_type, sales_user, name='Quarantine'
        )
        profile = client.put(
            '/api/v1/warehouse/profile',
            headers=headers,
            json={'quarantine_location_id': str(quarantine.id)},
        )
        assert profile.status_code == 200, profile.text
        _price(client, headers, syrup)
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        confirmed = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text
        body = confirmed.json()
        document = client.get(
            f'{DOCUMENTS}/{body["documents"][0]["document_id"]}', headers=headers
        )
        assert document.status_code == 200, document.text
        assert document.json()['source_location_id'] == str(shelf.id)
