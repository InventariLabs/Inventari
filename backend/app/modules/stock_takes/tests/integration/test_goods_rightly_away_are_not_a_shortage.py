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

    def try_to_close_location(self, *, held_counted: bool | None = None) -> Any:
        return self.client.post(
            f'{self.url}/locations/{self.location.id}/close',
            headers=self.headers,
            json=None if held_counted is None else {'held_counted': held_counted},
        )

    def close_location(self, *, held_counted: bool | None = None) -> dict[str, Any]:
        response = self.try_to_close_location(held_counted=held_counted)
        assert response.status_code == status.HTTP_200_OK, response.text
        closed: dict[str, Any] = response.json()
        return closed

    def progress(self) -> list[tuple[int, float]]:
        """Rows waited for and percent done: on the list card, then in detail."""
        listed = self.client.get(_TAKES, headers=self.headers).json()['items']
        detail = self.client.get(self.url, headers=self.headers).json()
        return [
            (take['items_count'] - take['out_items_count'], take['progress_percent'])
            for take in (
                next(take for take in listed if take['id'] == detail['id']),
                detail,
            )
        ]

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

    def test_closing_the_location_asks_before_it_writes_anything(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        refused = count.try_to_close_location()

        _assert_asks_about(refused, dispatch)
        held = refused.json()['detail']['held_items']
        assert [(row['item_name'], row['held_for']) for row in held] == [
            ('Widget', [dispatch['number']])
        ]
        assert Decimal(held[0]['held_quantity']) == 3
        assert count.row(stocked['id'])['counted_quantity'] is None
        take = client.get(count.url, headers=headers).json()
        assert take['closed_locations'] == []

    @pytest.mark.parametrize(('held_counted', 'left'), [(False, 3), (True, 0)])
    def test_the_answer_given_at_the_close_decides_the_shortage(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
        held_counted: bool,
        left: int,
    ) -> None:
        count = _Count(client, headers, shelf)

        closed = count.close_location(held_counted=held_counted)

        assert closed['counted_as_zero'] == 1
        row = count.row(stocked['id'])
        assert Decimal(row['away']['ask_quantity']) == 0
        assert Decimal(row['difference']) == left - 10
        count.completed()
        assert _books(client, headers, stocked['id']) == left

    def test_a_row_answered_for_keeps_its_answer_when_the_location_closes(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 7, held_counted=False)

        count.close_location(held_counted=True)

        assert Decimal(count.row(stocked['id'])['away_quantity']) == 3
        count.completed()
        assert _books(client, headers, stocked['id']) == 10

    @pytest.mark.parametrize('first_answer', [None, True])
    def test_not_counted_they_are_all_added_above_the_books_too(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
        first_answer: bool | None,
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 8, held_counted=first_answer)

        row = count.enter(stocked['id'], 8, held_counted=False)

        assert Decimal(row['away_quantity']) == 3
        assert Decimal(row['difference']) == 1
        count.completed()
        assert _books(client, headers, stocked['id']) == 11
        complete_document(client, headers, dispatch['id'])
        assert _books(client, headers, stocked['id']) == 8


class TestTheReportOfAClosedCount:
    @pytest.mark.parametrize('held_counted', [False, True])
    def test_read_later_it_writes_each_quantity_the_same_way(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        dispatch: dict[str, Any],
        held_counted: bool,
    ) -> None:
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 6, held_counted=held_counted)

        closing = count.complete()

        later = client.get(f'{count.url}/report', headers=headers)
        assert later.status_code == status.HTTP_200_OK, later.text
        assert closing.json() == later.json()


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
        _pick(client, headers, dispatch, 3)
        return dispatch

    @pytest.mark.parametrize(('entered', 'left'), [(7, 10), (6, 9), (8, 11), (10, 13)])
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
        assert Decimal(row['away_quantity']) == 3
        assert row['away']['picked_for'] == [picked['number']]
        assert Decimal(row['away']['ask_quantity']) == 0
        count.completed()
        assert _books(client, headers, stocked['id']) == left
        complete_document(client, headers, picked['id'], AS_SCANNED)
        assert _books(client, headers, stocked['id']) == left - 3

    @pytest.mark.parametrize('known_by', ['namespace', 'category', 'stamp'])
    def test_an_asset_of_the_same_card_is_never_added_past_one(
        self,
        known_by: str,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
        widget: ProductTemplate,
        stocked: dict[str, Any],
        picked: dict[str, Any],
    ) -> None:
        """An asset is one thing its register keeps, with or without a serial."""
        asset = _asset(db_session, org, shelf, widget.name)
        asset.template_id = widget.id
        if known_by != 'namespace':
            asset.meta_data = None
        if known_by == 'stamp':
            asset.category_id = None
            asset.module_name = 'equipment'
        db_session.commit()
        count = _Count(client, headers, shelf)
        count.enter(stocked['id'], 10)

        row = count.enter(asset.id, 1)

        assert Decimal(row['away_quantity']) == 0
        count.completed()
        assert _books(client, headers, asset.id) == 1


def _pick(
    client: TestClient,
    headers: dict[str, str],
    document: dict[str, Any],
    quantity: int,
) -> None:
    base = f'{_PICKING}/{document["id"]}/picking'
    session = client.post(f'{base}/start', headers=headers)
    assert session.status_code == status.HTTP_201_CREATED, session.text
    scanned = client.post(
        f'{base}/{session.json()["id"]}/scan',
        headers=headers,
        json={'barcode': 'WIDGET-1', 'quantity': quantity},
    )
    assert scanned.status_code == status.HTTP_200_OK, scanned.text
    assert scanned.json()['picked_quantity'] == quantity, scanned.text


def _asset(
    db_session: Session, org: Organization, shelf: StorageLocation, name: str
) -> Item:
    return make_asset(db_session, org, shelf, _tools(db_session, org), name)


def _tools(db_session: Session, org: Organization) -> Category:
    category = Category(
        name='Tools',
        code='TOOLS',
        context_tag='equipment',
        organization_id=org.id,
        field_definitions=[],
    )
    db_session.add(category)
    db_session.commit()
    return category


def _lot_of_three(
    db_session: Session, org: Organization, shelf: StorageLocation
) -> str:
    """Three of one thing on one record."""
    record = _asset(db_session, org, shelf, 'Radio')
    record.quantity = Decimal(3)
    db_session.commit()
    return str(record.id)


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

    def test_a_close_that_posts_nothing_still_says_who_has_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        drill: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)

        closed = client.post(
            f'{count.url}/complete',
            headers=headers,
            json={'apply_adjustments': False},
        )

        assert closed.status_code == status.HTTP_200_OK, closed.text
        later = client.get(f'{count.url}/report', headers=headers).json()
        for report in (closed.json(), later):
            assert report['not_counted'] == 0
            assert report['all_items'][0]['away']['out_with'] == 'Alex Doe'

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

    def test_progress_does_not_wait_for_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        stocked: dict[str, Any],
        drill: dict[str, Any],
    ) -> None:
        count = _Count(client, headers, shelf)
        assert count.progress() == [(1, 0), (1, 0)]

        count.enter(stocked['id'], 10)

        assert count.progress() == [(1, 100), (1, 100)]
        completed = count.complete()
        assert completed.json()['progress_percent'] == 100
        assert count.progress() == [(1, 100), (1, 100)]
        report = client.get(f'{count.url}/report', headers=headers)
        assert report.json()['progress_percent'] == 100

        # What the closed count says does not change with the asset's return.
        assignment = client.get(
            '/api/v1/equipment/assignments', headers=headers
        ).json()['items'][0]
        returned = client.post(
            f'/api/v1/equipment/assignments/{assignment["id"]}/checkin',
            headers=headers,
            json={},
        )
        assert returned.status_code == status.HTTP_200_OK, returned.text
        assert count.progress() == [(1, 100), (1, 100)]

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

    @pytest.mark.parametrize(('entered', 'added'), [(2, 1), (0, 3)])
    def test_found_in_part_it_never_passes_what_the_record_holds(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
        entered: int,
        added: int,
    ) -> None:
        radios = _lot_of_three(db_session, org, shelf)
        _lend(client, headers, radios, assigned_to_name='Alex Doe')
        count = _Count(client, headers, shelf)

        row = count.enter(radios, entered)

        assert Decimal(row['away_quantity']) == added
        assert Decimal(row['difference']) == 0
        count.completed()
        assert _books(client, headers, radios) == 3


class TestALentUnitBesideItsTwin:
    """One of two like units is lent; the other is set aside for a dispatch."""

    @pytest.fixture
    def twins(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        widget: ProductTemplate,
        shelf: StorageLocation,
    ) -> tuple[str, str]:
        units = []
        for serial in ('W-1', 'W-2'):
            response = client.post(
                '/api/v1/items',
                headers=headers,
                json={
                    'name': widget.name,
                    'barcode': widget.barcode,
                    'location_id': str(shelf.id),
                    'quantity': '1',
                    'serial_number': serial,
                },
            )
            assert response.status_code == status.HTTP_201_CREATED, response.text
            units.append(response.json()['id'])
        lent, other = units
        assert lent != other
        tools = _tools(db_session, org)
        for record in db_session.query(Item).filter(Item.id.in_(units)):
            record.category_id = tools.id
        db_session.commit()
        _lend(client, headers, lent, assigned_to_name='Alex Doe')
        return lent, other

    @pytest.fixture
    def set_aside(
        self,
        client: TestClient,
        headers: dict[str, str],
        widget: ProductTemplate,
        shelf: StorageLocation,
        dock: StorageLocation,
        customer: Partner,
        twins: tuple[str, str],
    ) -> dict[str, Any]:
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
                        'item_id': twins[1],
                        'product_template_id': str(widget.id),
                        'expected_quantity': 1,
                    }
                ],
            },
        )
        return confirm_document(client, headers, draft['id'])

    def test_held_for_a_dispatch_the_other_is_still_asked_about(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        twins: tuple[str, str],
        set_aside: dict[str, Any],
    ) -> None:
        lent, other = twins
        count = _Count(client, headers, shelf)
        count.enter(lent, 0)

        row = count.enter(other, 0)

        assert Decimal((row['away'] or {}).get('ask_quantity', 0)) == 1
        _assert_asks_about(count.complete(), set_aside)
        count.enter(other, 0, held_counted=False)
        count.completed()
        assert _books(client, headers, other) == 1

    def test_picked_for_a_dispatch_the_other_is_still_added(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        twins: tuple[str, str],
        set_aside: dict[str, Any],
    ) -> None:
        lent, other = twins
        _pick(client, headers, set_aside, 1)
        count = _Count(client, headers, shelf)
        count.enter(lent, 0)

        row = count.enter(other, 0)

        assert Decimal(row['away_quantity']) == 1
        count.completed()
        assert _books(client, headers, other) == 1

    def test_a_serial_unit_is_never_added_past_one(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        twins: tuple[str, str],
        set_aside: dict[str, Any],
    ) -> None:
        lent, other = twins
        _pick(client, headers, set_aside, 1)
        count = _Count(client, headers, shelf)
        count.enter(lent, 0)

        row = count.enter(other, 1)

        assert Decimal(row['away_quantity']) == 0
        count.completed()
        assert _books(client, headers, other) == 1


class TestTwoRecordsOfOneProduct:
    """Five and five on one shelf, three of them picked for a dispatch."""

    @pytest.fixture
    def pair(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        widget: ProductTemplate,
        shelf: StorageLocation,
        dock: StorageLocation,
        customer: Partner,
    ) -> tuple[str, str]:
        first = post_on_shelf(client, headers, widget, shelf.id, 5)
        second = Item(
            **{
                column.key: getattr(db_session.get(Item, first['id']), column.key)
                for column in Item.__table__.columns
                if column.key not in ('id', 'short_id', 'created_at', 'updated_at')
            }
        )
        db_session.add(second)
        db_session.commit()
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
                        'item_id': first['id'],
                        'product_template_id': str(widget.id),
                        'expected_quantity': 3,
                    }
                ],
            },
        )
        _pick(client, headers, confirm_document(client, headers, draft['id']), 3)
        return first['id'], str(second.id)

    @pytest.mark.parametrize(
        'entries',
        [((0, 5), (1, 3)), ((1, 3), (0, 5))],
        ids=['the_full_one_first', 'the_short_one_first'],
    )
    def test_one_piece_over_is_booked_whichever_is_counted_first(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        pair: tuple[str, str],
        entries: tuple[tuple[int, int], tuple[int, int]],
    ) -> None:
        count = _Count(client, headers, shelf)

        for index, quantity in entries:
            count.enter(pair[index], quantity)
        count.completed()

        assert sum(_books(client, headers, record) for record in pair) == 11

    def test_an_opened_package_takes_none_of_them(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        shelf: StorageLocation,
        pair: tuple[str, str],
    ) -> None:
        sealed, opened = pair
        record = db_session.get_one(Item, opened)
        record.quantity = Decimal('0.5')
        db_session.commit()
        count = _Count(client, headers, shelf)
        count.enter(sealed, 5)

        response = client.patch(
            f'{count.url}/items/{count.row(opened)["id"]}/count',
            headers=headers,
            json={'counted_quantity': '0.5'},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        assert Decimal(count.row(sealed)['away_quantity']) == 3
        assert Decimal(count.row(opened)['away_quantity']) == 0

    def test_a_record_that_is_out_is_not_waited_for(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        org: Organization,
        shelf: StorageLocation,
        pair: tuple[str, str],
    ) -> None:
        here, lent = pair
        tools = _tools(db_session, org)
        db_session.get_one(Item, lent).category_id = tools.id
        db_session.commit()
        _lend(client, headers, lent, assigned_to_name='Alex Doe')
        count = _Count(client, headers, shelf)

        row = count.enter(here, 5)

        assert Decimal(row['away_quantity']) == 3
