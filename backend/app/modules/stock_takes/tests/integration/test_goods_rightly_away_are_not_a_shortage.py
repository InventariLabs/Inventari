"""Goods rightly away from the shelf are not a shortage of a count.

Goods set aside for a confirmed dispatch are still on the books until it is
completed, and so is equipment somebody holds. A count takes what was picked
and what is out into account by itself. Goods a document only holds may still
stand on the shelf, so a count short of the books asks about them, and nothing
is posted until somebody answers.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.rentals.tests.conftest import booking_payload, make_asset
from app.modules.warehouse.tests.integration._documents import (
    AS_SCANNED,
    complete_document,
    confirm_document,
    create_document,
)
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

_TAKES = '/api/v1/stock-takes'
_PICKING = '/api/v1/warehouse/documents'


@pytest.fixture
def org(db_session: Session) -> Organization:
    return ModuleTestHelper(db_session).create_org(
        'Away Goods Org',
        [
            'core',
            'items',
            'locations',
            'categories',
            'stock_takes',
            'warehouse',
            'equipment',
            'rentals',
        ],
    )


@pytest.fixture
def user(db_session: Session, org: Organization) -> User:
    return ModuleTestHelper(db_session).create_user(org, email='away@example.com')


@pytest.fixture
def headers(db_session: Session, user: User) -> dict[str, str]:
    return ModuleTestHelper(db_session).get_auth_headers(user)


def _location(
    db_session: Session, org: Organization, user: User, name: str
) -> StorageLocation:
    h = ModuleTestHelper(db_session)
    code = name.upper().replace(' ', '_')
    storage_type = h.create_storage_type(
        f'Type {name}', f'AWAY_{code}', organization_id=org.id
    )
    return h.create_storage_location(org, storage_type, user, name=name)


@pytest.fixture
def shelf(db_session: Session, org: Organization, user: User) -> StorageLocation:
    return _location(db_session, org, user, 'Shelf')


@pytest.fixture
def dock(db_session: Session, org: Organization, user: User) -> StorageLocation:
    return _location(db_session, org, user, 'Dock')


@pytest.fixture
def customer(db_session: Session, org: Organization, user: User) -> Partner:
    return ModuleTestHelper(db_session).create_partner(org, user, name='Customer')


@pytest.fixture
def widget(db_session: Session, org: Organization) -> ProductTemplate:
    template = ModuleTestHelper(db_session).create_template(org, name='Widget')
    template.barcode = 'WIDGET-1'
    db_session.commit()
    return template


@pytest.fixture
def stocked(
    client: TestClient,
    headers: dict[str, str],
    widget: ProductTemplate,
    shelf: StorageLocation,
) -> dict[str, Any]:
    """Ten widgets on the shelf."""
    return post_on_shelf(client, headers, widget, shelf.id, 10)


@pytest.fixture
def dispatch(
    client: TestClient,
    headers: dict[str, str],
    stocked: dict[str, Any],
    widget: ProductTemplate,
    shelf: StorageLocation,
    dock: StorageLocation,
    customer: Partner,
) -> dict[str, Any]:
    """A confirmed dispatch of three of them."""
    draft = create_document(
        client,
        headers,
        {
            'type': 'OUT',
            'partner_id': str(customer.id),
            'source_location_id': str(shelf.id),
            'target_location_id': str(dock.id),
            'lines': [
                {
                    'item_id': stocked['id'],
                    'product_template_id': str(widget.id),
                    'expected_quantity': 3,
                }
            ],
        },
    )
    return confirm_document(client, headers, draft['id'])


def _books(client: TestClient, headers: dict[str, str], record_id: Any) -> Decimal:
    response = client.get(f'/api/v1/items/{record_id}', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return Decimal(str(response.json()['quantity']))


class _Count:
    """One stock take of one location, driven over the API."""

    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        location: StorageLocation,
        *,
        require_full_count: bool = False,
    ) -> None:
        self.client = client
        self.headers = headers
        self.location = location
        created = client.post(
            _TAKES,
            headers=headers,
            json={
                'name': 'Count',
                'location_id': str(location.id),
                'require_full_count': require_full_count,
            },
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text
        self.url = f'{_TAKES}/{created.json()["id"]}'

    def row(self, record_id: Any) -> dict[str, Any]:
        response = self.client.get(self.url, headers=self.headers)
        assert response.status_code == status.HTTP_200_OK, response.text
        return next(
            row for row in response.json()['items'] if row['item_id'] == str(record_id)
        )

    def enter(
        self, record_id: Any, quantity: int, *, held_counted: bool | None = None
    ) -> dict[str, Any]:
        body: dict[str, Any] = {'counted_quantity': quantity}
        if held_counted is not None:
            body['held_counted'] = held_counted
        response = self.client.patch(
            f'{self.url}/items/{self.row(record_id)["id"]}/count',
            headers=self.headers,
            json=body,
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        return self.row(record_id)

    def close_location(self) -> dict[str, Any]:
        response = self.client.post(
            f'{self.url}/locations/{self.location.id}/close', headers=self.headers
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        closed: dict[str, Any] = response.json()
        return closed

    def complete(self) -> Any:
        return self.client.post(
            f'{self.url}/complete',
            headers=self.headers,
            json={'apply_adjustments': True},
        )

    def completed(self) -> None:
        response = self.complete()
        assert response.status_code == status.HTTP_200_OK, response.text


def _assert_asks_about(refusal: Any, document: dict[str, Any]) -> None:
    assert refusal.status_code == status.HTTP_409_CONFLICT, refusal.text
    detail = refusal.json()['detail']
    assert detail['code'] == 'STOCK_TAKE_HELD_UNANSWERED', detail
    assert 'Widget' in detail['message']
    assert document['number'] in detail['message']


class TestGoodsHeldForADispatch:
    def test_a_short_count_names_what_holds_them_and_is_not_posted_unanswered(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        row = count.enter(stocked['id'], 7)

        assert Decimal(row['away']['ask_quantity']) == 3
        assert row['away']['ask_for'] == [dispatch['number']]
        _assert_asks_about(count.complete(), dispatch)
        assert _books(client, headers, stocked['id']) == 10

    def test_count_completed_before_the_dispatch(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 7)

        row = count.enter(stocked['id'], 7, held_counted=False)
        assert Decimal(row['away']['ask_quantity']) == 0
        assert Decimal(row['away_quantity']) == 3
        assert Decimal(row['difference']) == 0
        count.completed()

        assert _books(client, headers, stocked['id']) == 10
        complete_document(client, headers, dispatch['id'])
        assert _books(client, headers, stocked['id']) == 7

    def test_dispatch_completed_before_the_count_is(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 7)
        count.enter(stocked['id'], 7, held_counted=False)

        complete_document(client, headers, dispatch['id'])
        refused = count.complete()

        # The books moved under the row: it is counted again, and the seven
        # that stand there now are all the books hold.
        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        row = count.enter(stocked['id'], 7)
        assert row['away'] is None
        count.completed()
        assert _books(client, headers, stocked['id']) == 7

    def test_goods_still_on_the_shelf_ask_nothing_of_a_full_count(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        row = count.enter(stocked['id'], 10)

        assert Decimal((row['away'] or {}).get('ask_quantity', 0)) == 0
        count.completed()
        complete_document(client, headers, dispatch['id'])
        assert _books(client, headers, stocked['id']) == 7

    def test_counted_with_the_shelf_the_shortfall_is_a_shortage(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 9)

        row = count.enter(stocked['id'], 9, held_counted=True)

        assert Decimal(row['away']['ask_quantity']) == 0
        assert Decimal(row['difference']) == -1
        count.completed()
        assert _books(client, headers, stocked['id']) == 9
        complete_document(client, headers, dispatch['id'])
        assert _books(client, headers, stocked['id']) == 6

    def test_closing_the_location_does_not_write_them_off_unasked(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        count.close_location()

        row = count.row(stocked['id'])
        assert Decimal(row['away']['ask_quantity']) == 3
        _assert_asks_about(count.complete(), dispatch)
        assert _books(client, headers, stocked['id']) == 10
        count.enter(stocked['id'], 0, held_counted=False)
        count.completed()
        assert _books(client, headers, stocked['id']) == 3


class TestGoodsPicked:
    @pytest.fixture
    def picked(
        self,
        client: TestClient,
        headers: dict[str, str],
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> dict[str, Any]:
        """The dispatch's three, scanned into the customer's box."""
        base = f'{_PICKING}/{dispatch["id"]}/picking'
        session = client.post(f'{base}/start', headers=headers)
        assert session.status_code == status.HTTP_201_CREATED, session.text
        scanned = client.post(
            f'{base}/{session.json()["id"]}/scan',
            headers=headers,
            json={'barcode': 'WIDGET-1', 'quantity': 3},
        )
        assert scanned.status_code == status.HTTP_200_OK, scanned.text
        assert scanned.json()['picked_quantity'] == 3, scanned.text
        return dispatch

    @pytest.mark.parametrize(('entered', 'left'), [(7, 10), (6, 9)])
    def test_the_count_adds_them_by_itself(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        picked: dict[str, Any],
        entered: int,
        left: int,
    ) -> None:
        count = _Count(client, headers, shelf)

        row = count.enter(stocked['id'], entered)

        assert Decimal(row['away']['picked_quantity']) == 3
        assert row['away']['picked_for'] == [picked['number']]
        assert Decimal(row['away']['ask_quantity']) == 0
        count.completed()
        assert _books(client, headers, stocked['id']) == left
        complete_document(client, headers, picked['id'], AS_SCANNED)
        assert _books(client, headers, stocked['id']) == left - 3


def _asset(
    db_session: Session, org: Organization, shelf: StorageLocation, name: str
) -> Item:
    category = Category(
        name='Tools',
        code='TOOLS',
        context_tag='equipment',
        organization_id=org.id,
        field_definitions=[],
    )
    db_session.add(category)
    db_session.commit()
    return make_asset(db_session, org, shelf, category, name)


def _lend(
    client: TestClient, headers: dict[str, str], record_id: Any, **to: str
) -> None:
    response = client.post(
        '/api/v1/equipment/assignments',
        headers=headers,
        json={'item_id': str(record_id), **to},
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text


class TestEquipmentOut:
    @pytest.fixture
    def drill(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
    ) -> dict[str, Any]:
        record = {'id': str(_asset(db_session, org, shelf, 'Drill').id)}
        _lend(client, headers, record['id'], assigned_to_name='Alex Doe')
        return record

    def test_closing_the_location_leaves_it_alone(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        drill: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf, require_full_count=True)
        assert count.row(drill['id'])['away']['out_with'] == 'Alex Doe'

        closed = count.close_location()

        assert closed['counted_as_zero'] == 0
        assert count.row(drill['id'])['counted_quantity'] is None
        count.completed()
        assert _books(client, headers, drill['id']) == 1

    def test_out_at_another_place_it_is_out_too(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
        dock: StorageLocation,
    ) -> None:
        saw = _asset(db_session, org, shelf, 'Saw')
        _lend(client, headers, saw.id, checkout_location_id=str(dock.id))
        count = _Count(client, headers, shelf)

        closed = count.close_location()

        assert closed['counted_as_zero'] == 0
        assert count.row(saw.id)['away']['out_with'] == 'Dock'
        count.completed()
        assert _books(client, headers, saw.id) == 1

    def test_entered_as_none_it_is_still_not_missing(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        drill: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        row = count.enter(drill['id'], 0)

        assert Decimal(row['difference']) == 0
        count.completed()
        assert _books(client, headers, drill['id']) == 1

    def test_found_on_the_shelf_after_all_it_is_recorded(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        drill: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        row = count.enter(drill['id'], 1)

        assert Decimal(row['counted_quantity']) == 1
        assert Decimal(row['away_quantity']) == 0
        count.completed()
        assert _books(client, headers, drill['id']) == 1

    def test_lent_through_a_booking_it_is_out_with_the_borrower(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
    ) -> None:
        unit = _asset(db_session, org, shelf, 'Projector #1')
        booked = client.post(
            '/api/v1/rentals/bookings',
            headers=headers,
            json=booking_payload(item_id=unit.id, name='Jan Kowalski'),
        )
        assert booked.status_code == status.HTTP_201_CREATED, booked.text
        handed = client.post(
            f'/api/v1/rentals/bookings/{booked.json()["id"]}/pickup',
            headers=headers,
            json={'item_ids': [str(unit.id)]},
        )
        assert handed.status_code == status.HTTP_200_OK, handed.text
        count = _Count(client, headers, shelf)

        closed = count.close_location()

        assert closed['counted_as_zero'] == 0
        assert count.row(unit.id)['away']['out_with'] == 'Jan Kowalski'
        count.completed()
        assert _books(client, headers, unit.id) == 1
