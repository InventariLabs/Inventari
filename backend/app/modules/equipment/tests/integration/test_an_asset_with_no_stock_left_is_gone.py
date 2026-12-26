"""A sold, scrapped or used-up asset is not there to hand out.

Stock is the one number that says whether a unit exists. The register reads
a record with none left as gone, with what took it, and refuses to issue it;
its history stays. Stock coming back brings the asset back.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import run_document

pytestmark = pytest.mark.integration

EQUIPMENT = '/api/v1/equipment'


@pytest.fixture
def buyer(h: ModuleTestHelper, eq_org: Organization, eq_user: User) -> Partner:
    return h.create_partner(eq_org, eq_user, name='Acme Customer')


@pytest.fixture
def warehouse(db_session: Session, eq_org: Organization) -> None:
    eq_org.enabled_modules = [*eq_org.enabled_modules, 'warehouse']
    db_session.commit()


def _dispose_by_document(
    client: TestClient,
    headers: dict[str, str],
    item: Item,
    shelf: StorageLocation,
    buyer: Partner,
    doc_type: str,
) -> str:
    """Take *item* out of stock on a completed document; returns its number."""
    body: dict[str, Any] = {
        'type': doc_type,
        'source_location_id': str(shelf.id),
        'lines': [{'item_id': str(item.id), 'expected_quantity': 1}],
    }
    if doc_type == 'SCRAP':
        body['reason_code'] = 'DAMAGED'
    if doc_type == 'OUT':
        body['partner_id'] = str(buyer.id)
    done = run_document(client, headers, body)
    assert done.status_code == 200, done.text
    document = client.get(f'/api/v1/warehouse/documents/{done.id}', headers=headers)
    return str(document.json()['number'])


def _row(client: TestClient, headers: dict[str, str], item: Item, **params: Any) -> Any:
    """The asset's row in the register list, ``None`` when it is filtered out."""
    response = client.get(f'{EQUIPMENT}/assets', headers=headers, params=params)
    assert response.status_code == 200, response.text
    return next(
        (row for row in response.json()['items'] if row['id'] == str(item.id)), None
    )


def _issue(client: TestClient, headers: dict[str, str], item: Item) -> Any:
    return client.post(
        f'{EQUIPMENT}/assignments',
        headers=headers,
        json={'item_id': str(item.id), 'assigned_to_name': 'Alex Doe'},
    )


def _set_quantity(
    client: TestClient, headers: dict[str, str], item: Item, quantity: int
) -> None:
    response = client.put(
        f'/api/v1/items/{item.id}', headers=headers, json={'quantity': quantity}
    )
    assert response.status_code == 200, response.text


@pytest.mark.usefixtures('warehouse')
@pytest.mark.parametrize(
    ('doc_type', 'how'),
    [('SCRAP', 'SCRAPPED'), ('OUT', 'ISSUED'), ('INTERNAL_OUT', 'CONSUMED')],
)
class TestAfterADocument:
    def test_the_asset_cannot_be_issued(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        eq_storage_location: StorageLocation,
        buyer: Partner,
        doc_type: str,
        how: str,
    ) -> None:
        _dispose_by_document(
            client, eq_auth_headers, eq_item, eq_storage_location, buyer, doc_type
        )

        refused = _issue(client, eq_auth_headers, eq_item)

        assert refused.status_code == 409, refused.text
        detail = refused.json()['detail']
        assert detail['code'] == 'EQUIPMENT_CANNOT_CHECKOUT_GONE'
        assert 'no stock left' in detail['message']

    def test_the_register_reads_it_as_gone(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        eq_storage_location: StorageLocation,
        buyer: Partner,
        doc_type: str,
        how: str,
    ) -> None:
        number = _dispose_by_document(
            client, eq_auth_headers, eq_item, eq_storage_location, buyer, doc_type
        )

        row = _row(client, eq_auth_headers, eq_item)

        assert row is not None
        assert row['gone']['how'] == how
        assert row['gone']['document_number'] == number
        assert _row(client, eq_auth_headers, eq_item, status='AVAILABLE') is None
        assert _row(client, eq_auth_headers, eq_item, hide_retired=True) is None
        history = client.get(
            f'{EQUIPMENT}/assets/{eq_item.id}/timeline', headers=eq_auth_headers
        )
        assert history.status_code == 200, history.text
        assert history.json()['events']


class TestStockComingBack:
    def test_brings_the_asset_back(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
    ) -> None:
        _set_quantity(client, eq_auth_headers, eq_item, 0)
        assert _issue(client, eq_auth_headers, eq_item).status_code == 409
        assert _row(client, eq_auth_headers, eq_item)['gone']['how'] == 'NO_STOCK'

        _set_quantity(client, eq_auth_headers, eq_item, 1)

        row = _row(client, eq_auth_headers, eq_item, status='AVAILABLE')
        assert row is not None
        assert row['gone'] is None
        assert _issue(client, eq_auth_headers, eq_item).status_code == 201


class TestAConsumedAsset:
    def test_is_refused_in_a_bulk_hand_out(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
    ) -> None:
        used = client.patch(
            f'/api/v1/items/{eq_item.id}/consume',
            headers=eq_auth_headers,
            json={'quantity': 1},
        )
        assert used.status_code == 200, used.text

        response = client.patch(
            f'{EQUIPMENT}/assets/bulk',
            headers=eq_auth_headers,
            json={
                'item_ids': [str(eq_item.id)],
                'action': 'assign_to',
                'data': {'assigned_to_name': 'Alex Doe'},
            },
        )

        assert response.status_code == 200, response.text
        assert response.json()['updated'] == 0
        assert response.json()['errors'][0]['code'] == 'EQUIPMENT_CANNOT_CHECKOUT_GONE'
        assert _row(client, eq_auth_headers, eq_item)['gone']['how'] == 'CONSUMED'

    def test_the_dashboard_does_not_count_it(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        db_session: Session,
    ) -> None:
        def counts() -> tuple[int, int]:
            body = client.get(f'{EQUIPMENT}/dashboard', headers=eq_auth_headers).json()
            return body['total_assets'], body['by_status'].get('AVAILABLE', 0)

        assert counts() == (1, 1)
        eq_item.quantity = Decimal('0')
        db_session.commit()

        assert counts() == (0, 0)


class TestTheFleetValuation:
    def _valuation(self, client: TestClient, headers: dict[str, str]) -> Any:
        response = client.get(f'{EQUIPMENT}/valuation', headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def test_leaves_a_gone_asset_out_until_its_stock_is_back(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        db_session: Session,
    ) -> None:
        eq_item.purchase_price = Decimal('1000')
        db_session.commit()
        _set_quantity(client, eq_auth_headers, eq_item, 0)

        gone = self._valuation(client, eq_auth_headers)

        assert Decimal(gone['total_purchase_value']) == 0
        assert gone['by_category'] == []
        assert gone['asset_count'] == 0
        assert gone['excluded_gone_count'] == gone['excluded_count'] == 1

        _set_quantity(client, eq_auth_headers, eq_item, 1)

        back = self._valuation(client, eq_auth_headers)
        assert Decimal(back['total_purchase_value']) == 1000
        assert back['excluded_gone_count'] == 0

    def test_counts_an_asset_somebody_still_holds_as_the_fleet_does(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        db_session: Session,
    ) -> None:
        assert _issue(client, eq_auth_headers, eq_item).status_code == 201
        eq_item.purchase_price = Decimal('1000')
        eq_item.quantity = Decimal('0')
        db_session.commit()

        valuation = self._valuation(client, eq_auth_headers)
        dashboard = client.get(f'{EQUIPMENT}/dashboard', headers=eq_auth_headers)

        assert valuation['asset_count'] == dashboard.json()['total_assets'] == 1
        assert Decimal(valuation['total_purchase_value']) == 1000
