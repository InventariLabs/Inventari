"""A count settles the places it covers, and nothing beyond them.

A record can change places while a count is open: somebody carries it to
another shelf, or a transfer document posts. Its quantity is then as it was,
only elsewhere, so the empty shelf the counter sees is right and the record is
right too. Closing the count must neither write the goods off where they went
nor book them a second time. The row is counted again against what its place
holds now, and the record keeps its quantity.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.stock_takes.models import StockTakeItem
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

_TAKES = '/api/v1/stock-takes'
_MOVED = 'STOCK_TAKE_STOCK_MOVED'
_ELSEWHERE = 'STOCK_TAKE_COUNTED_GOODS_ELSEWHERE'

#: Carries a record to a shelf.
Carry = Callable[[Any, StorageLocation], None]


@pytest.fixture
def org(db_session: Session) -> Organization:
    return ModuleTestHelper(db_session).create_org(
        'Moved Goods Org',
        ['core', 'items', 'locations', 'categories', 'stock_takes', 'warehouse'],
    )


@pytest.fixture
def user(db_session: Session, org: Organization) -> User:
    return ModuleTestHelper(db_session).create_user(org, email='moved@example.com')


@pytest.fixture
def headers(db_session: Session, user: User) -> dict[str, str]:
    return ModuleTestHelper(db_session).get_auth_headers(user)


def _location(
    db: Session,
    org: Organization,
    user: User,
    name: str,
    parent: StorageLocation | None = None,
) -> StorageLocation:
    h = ModuleTestHelper(db)
    storage_type = h.create_storage_type(
        f'Type {name}', f'MOVED_{name.upper()}', organization_id=org.id
    )
    location = h.create_storage_location(org, storage_type, user, name=name)
    if parent is not None:
        location.parent_id = parent.id
        db.commit()
    return location


@pytest.fixture
def rack(db_session: Session, org: Organization, user: User) -> StorageLocation:
    return _location(db_session, org, user, 'Rack')


@pytest.fixture
def upper(
    db_session: Session, org: Organization, user: User, rack: StorageLocation
) -> StorageLocation:
    return _location(db_session, org, user, 'Upper', rack)


@pytest.fixture
def lower(
    db_session: Session, org: Organization, user: User, rack: StorageLocation
) -> StorageLocation:
    return _location(db_session, org, user, 'Lower', rack)


@pytest.fixture
def middle(
    db_session: Session, org: Organization, user: User, rack: StorageLocation
) -> StorageLocation:
    return _location(db_session, org, user, 'Middle', rack)


@pytest.fixture
def away(db_session: Session, org: Organization, user: User) -> StorageLocation:
    """A shelf no count here covers."""
    return _location(db_session, org, user, 'Away')


@pytest.fixture
def widget(db_session: Session, org: Organization) -> ProductTemplate:
    template = ModuleTestHelper(db_session).create_template(org, name='Widget')
    template.barcode = 'WIDGET-MOVED'
    db_session.commit()
    return template


@pytest.fixture
def goods(
    client: TestClient,
    headers: dict[str, str],
    widget: ProductTemplate,
    upper: StorageLocation,
) -> UUID:
    """Ten widgets at 2.00 on the upper shelf."""
    record = post_on_shelf(client, headers, widget, upper.id, 10, purchase_price='2')
    return UUID(record['id'])


@pytest.fixture(params=['by hand', 'by a document'])
def carry(
    request: pytest.FixtureRequest,
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
) -> Carry:
    """The whole record moves, each way the application has."""

    def _by_hand(record_id: Any, target: StorageLocation) -> None:
        _move(client, headers, record_id, target)

    def _by_a_document(record_id: Any, target: StorageLocation) -> None:
        db_session.expire_all()
        record = db_session.get(Item, record_id)
        assert record is not None
        draft = create_document(
            client,
            headers,
            {
                'type': 'INT',
                'source_location_id': str(record.storage_location_id),
                'target_location_id': str(target.id),
                'lines': [
                    {
                        'item_id': str(record_id),
                        'expected_quantity': str(record.quantity),
                    }
                ],
            },
        )
        confirm_document(client, headers, draft['id'])
        complete_document(client, headers, draft['id'])

    return _by_hand if request.param == 'by hand' else _by_a_document


def _move(
    client: TestClient,
    headers: dict[str, str],
    record_id: Any,
    target: StorageLocation,
) -> None:
    moved = client.patch(
        f'/api/v1/items/{record_id}/move',
        headers=headers,
        json={'to_location_id': str(target.id)},
    )
    assert moved.status_code == status.HTTP_200_OK, moved.text


class _Count:
    """One stock take of one location, driven over the API."""

    def __init__(
        self, client: TestClient, headers: dict[str, str], location: StorageLocation
    ) -> None:
        self.client = client
        self.headers = headers
        created = client.post(
            _TAKES,
            headers=headers,
            json={'name': 'Count', 'location_id': str(location.id)},
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text
        self.id = created.json()['id']
        self.url = f'{_TAKES}/{self.id}'

    def row(self, record_id: Any) -> dict[str, Any]:
        response = self.client.get(self.url, headers=self.headers)
        assert response.status_code == status.HTTP_200_OK, response.text
        return cast(
            dict[str, Any],
            next(
                row
                for row in response.json()['items']
                if row['item_id'] == str(record_id)
            ),
        )

    def enter(self, record_id: Any, quantity: int) -> None:
        response = self.client.patch(
            f'{self.url}/items/{self.row(record_id)["id"]}/count',
            headers=self.headers,
            json={'counted_quantity': quantity, 'discrepancy_reason_code': 'LOSS'},
        )
        assert response.status_code == status.HTTP_200_OK, response.text

    def complete(self) -> Any:
        return self.client.post(
            f'{self.url}/complete',
            headers=self.headers,
            json={'apply_adjustments': True},
        )

    def is_refused(self, code: str) -> dict[str, Any]:
        response = self.complete()
        assert response.status_code == status.HTTP_409_CONFLICT, response.text
        detail: dict[str, Any] = response.json()['detail']
        assert detail['code'] == code, detail
        return detail

    def completed(self) -> dict[str, Any]:
        response = self.complete()
        assert response.status_code == status.HTTP_200_OK, response.text
        report: dict[str, Any] = response.json()
        return report


def _books_hold(
    db: Session,
    template: ProductTemplate,
    expected: dict[UUID, int],
    *,
    value: int | None = None,
) -> None:
    """Records, journal and cost layers of *template* all say *expected*."""
    db.expire_all()
    records: dict[UUID | None, Decimal] = {}
    for item in db.scalars(select(Item).where(Item.template_id == template.id)):
        if item.quantity:
            shelf = item.storage_location_id
            records[shelf] = records.get(shelf, Decimal(0)) + item.quantity
    assert records == expected

    journal: dict[UUID, Decimal] = {}
    for move in db.scalars(
        select(StockMove).where(StockMove.product_template_id == template.id)
    ):
        for place, sign in ((move.to_location_id, 1), (move.from_location_id, -1)):
            if place is not None:
                journal[place] = journal.get(place, Decimal(0)) + sign * move.quantity
    assert {shelf: held for shelf, held in journal.items() if held} == records

    layers = db.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.product_template_id == template.id,
            StockValuationLayer.direction == 'IN',
        )
    ).all()
    assert sum(layer.remaining_qty for layer in layers) == sum(records.values())
    assert sum(layer.remaining_qty * layer.unit_cost for layer in layers) == (
        value if value is not None else 2 * sum(records.values())
    )


class TestTheRecordLeftTheCountedPlaces:
    def test_moved_before_its_shelf_is_counted(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        upper: StorageLocation,
        away: StorageLocation,
        goods: UUID,
        carry: Carry,
    ) -> None:
        count = _Count(client, headers, upper)
        carry(goods, away)
        _books_hold(db_session, widget, {away.id: 10})
        count.enter(goods, 0)

        refused = count.is_refused(_MOVED)

        assert [row['item_id'] for row in refused['moved_items']] == [str(goods)]
        _books_hold(db_session, widget, {away.id: 10})
        row = count.row(goods)
        assert row['recount_requested'] is True
        assert Decimal(row['system_quantity']) == 0

        count.enter(goods, 0)
        report = count.completed()

        assert report['discrepancies'] == 0
        assert report['adjustment_document_id'] is None
        _books_hold(db_session, widget, {away.id: 10})

    @pytest.mark.parametrize('counted', [10, 7])
    def test_moved_between_the_count_and_its_completion(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        upper: StorageLocation,
        away: StorageLocation,
        goods: UUID,
        carry: Carry,
        counted: int,
    ) -> None:
        count = _Count(client, headers, upper)
        count.enter(goods, counted)
        carry(goods, away)

        count.is_refused(_MOVED)

        _books_hold(db_session, widget, {away.id: 10})
        count.enter(goods, 0)
        count.completed()
        _books_hold(db_session, widget, {away.id: 10})

    def test_a_recount_that_still_finds_goods_is_told_where_they_are_recorded(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        upper: StorageLocation,
        away: StorageLocation,
        goods: UUID,
    ) -> None:
        count = _Count(client, headers, upper)
        _move(client, headers, goods, away)
        count.enter(goods, 5)
        count.is_refused(_MOVED)
        count.enter(goods, 5)

        refused = count.is_refused(_ELSEWHERE)

        assert [row['item_id'] for row in refused['elsewhere_items']] == [str(goods)]
        assert 'Widget' in refused['message']
        _books_hold(db_session, widget, {away.id: 10})

        # The goods did come back: the row is an ordinary one again.
        _move(client, headers, goods, upper)
        count.is_refused(_MOVED)
        count.enter(goods, 5)
        count.completed()
        _books_hold(db_session, widget, {upper.id: 5})

    def test_a_record_that_held_nothing_is_not_filled_where_it_went(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        upper: StorageLocation,
        away: StorageLocation,
        goods: UUID,
    ) -> None:
        emptied = client.put(
            f'/api/v1/items/{goods}', headers=headers, json={'quantity': 0}
        )
        assert emptied.status_code == status.HTTP_200_OK, emptied.text
        count = _Count(client, headers, upper)
        _move(client, headers, goods, away)
        count.enter(goods, 5)

        count.is_refused(_ELSEWHERE)

        _books_hold(db_session, widget, {})

    def test_the_goods_picked_from_its_new_shelf_are_not_this_rows(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        org: Organization,
        user: User,
        widget: ProductTemplate,
        upper: StorageLocation,
        lower: StorageLocation,
        away: StorageLocation,
        goods: UUID,
    ) -> None:
        count = _Count(client, headers, upper)
        _move(client, headers, goods, away)
        customer: Partner = ModuleTestHelper(db_session).create_partner(
            org, user, name='Customer'
        )
        dispatch = create_document(
            client,
            headers,
            {
                'type': 'OUT',
                'partner_id': str(customer.id),
                'source_location_id': str(away.id),
                'target_location_id': str(lower.id),
                'lines': [
                    {
                        'item_id': str(goods),
                        'product_template_id': str(widget.id),
                        'expected_quantity': 3,
                    }
                ],
            },
        )
        confirm_document(client, headers, dispatch['id'])
        picking = f'/api/v1/warehouse/documents/{dispatch["id"]}/picking'
        session = client.post(f'{picking}/start', headers=headers)
        assert session.status_code == status.HTTP_201_CREATED, session.text
        scanned = client.post(
            f'{picking}/{session.json()["id"]}/scan',
            headers=headers,
            json={'barcode': 'WIDGET-MOVED', 'quantity': 3},
        )
        assert scanned.status_code == status.HTTP_200_OK, scanned.text

        count.enter(goods, 0)
        count.is_refused(_MOVED)
        count.enter(goods, 0)

        assert count.row(goods)['away'] is None
        count.completed()
        _books_hold(db_session, widget, {away.id: 10})

    def test_a_row_without_a_snapshot_writes_nothing_elsewhere(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        upper: StorageLocation,
        away: StorageLocation,
        goods: UUID,
    ) -> None:
        count = _Count(client, headers, upper)
        _move(client, headers, goods, away)
        count.enter(goods, 0)
        row = db_session.scalars(
            select(StockTakeItem).where(StockTakeItem.item_id == goods)
        ).one()
        row.system_quantity = None
        db_session.commit()

        count.completed()

        _books_hold(db_session, widget, {away.id: 10})


class TestTheRecordMovedWithinTheCountedPlaces:
    @pytest.mark.parametrize('counted_first', [True, False])
    def test_the_row_follows_it_and_is_counted_there(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        widget: ProductTemplate,
        rack: StorageLocation,
        upper: StorageLocation,
        lower: StorageLocation,
        goods: UUID,
        carry: Carry,
        counted_first: bool,
    ) -> None:
        count = _Count(client, headers, rack)
        if counted_first:
            count.enter(goods, 0)
        carry(goods, lower)
        if not counted_first:
            count.enter(goods, 0)

        count.is_refused(_MOVED)

        _books_hold(db_session, widget, {lower.id: 10})
        row = count.row(goods)
        assert row['location_id'] == str(lower.id)
        assert row['shelf_location'] == 'Rack › Lower'
        assert Decimal(row['system_quantity']) == 10
        assert row['recount_requested'] is True

        count.enter(goods, 9)
        count.completed()
        _books_hold(db_session, widget, {lower.id: 9})


class TestAUnitCountedOnAnotherShelf:
    """A unit with a serial number has one row, which goes where it was found."""

    @pytest.fixture
    def unit(
        self,
        client: TestClient,
        headers: dict[str, str],
        upper: StorageLocation,
    ) -> UUID:
        created = client.post(
            '/api/v1/items',
            headers=headers,
            json={
                'name': 'Drill',
                'serial_number': 'SN-1',
                'location_id': str(upper.id),
                'quantity': 1,
                'purchase_price': 2,
            },
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text
        return UUID(created.json()['id'])

    @pytest.fixture
    def drill(self, db_session: Session, unit: UUID) -> ProductTemplate:
        record = db_session.get(Item, unit)
        assert record is not None
        template = db_session.get(ProductTemplate, record.template_id)
        assert template is not None
        return template

    @pytest.fixture
    def count(
        self,
        client: TestClient,
        headers: dict[str, str],
        rack: StorageLocation,
        lower: StorageLocation,
        unit: UUID,
    ) -> _Count:
        """The unit counted on the lower shelf, its record on the upper one."""
        count = _Count(client, headers, rack)
        found = client.post(
            f'{count.url}/items',
            headers=headers,
            json={
                'item_id': str(unit),
                'counted_quantity': 1,
                'location_id': str(lower.id),
                'discrepancy_reason_code': 'LOSS',
            },
        )
        assert found.status_code == status.HTTP_201_CREATED, found.text
        return count

    def test_its_record_is_moved_there_by_the_completion(
        self,
        db_session: Session,
        drill: ProductTemplate,
        lower: StorageLocation,
        count: _Count,
    ) -> None:
        count.completed()

        _books_hold(db_session, drill, {lower.id: 1})

    def test_a_record_already_moved_there_needs_no_recount(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        unit: UUID,
        drill: ProductTemplate,
        lower: StorageLocation,
        count: _Count,
    ) -> None:
        _move(client, headers, unit, lower)

        report = count.completed()

        assert report['discrepancies'] == 0
        _books_hold(db_session, drill, {lower.id: 1})

    def test_a_record_moved_to_a_third_shelf_is_counted_there(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        unit: UUID,
        drill: ProductTemplate,
        middle: StorageLocation,
        count: _Count,
    ) -> None:
        _move(client, headers, unit, middle)

        count.is_refused(_MOVED)

        row = count.row(unit)
        assert row['location_id'] == str(middle.id)
        assert row['expected_location_id'] is None
        count.enter(unit, 1)
        count.completed()
        _books_hold(db_session, drill, {middle.id: 1})

    def test_a_record_moved_out_of_the_counted_places_stays_there(
        self,
        client: TestClient,
        db_session: Session,
        headers: dict[str, str],
        unit: UUID,
        drill: ProductTemplate,
        away: StorageLocation,
        count: _Count,
    ) -> None:
        _move(client, headers, unit, away)

        count.is_refused(_MOVED)
        count.enter(unit, 0)
        count.completed()

        _books_hold(db_session, drill, {away.id: 1})
