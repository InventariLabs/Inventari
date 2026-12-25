"""The dispatch place is read with every place under it, as on a warehouse delivery."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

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
from app.modules.sales.sales_api import CustomerOffer, sales_api
from app.modules.warehouse.tests.integration._documents import confirm_document
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._customer_door import call
from ._scene import API, DOCUMENTS, order_of, read, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def under(
    h: ModuleTestHelper,
    db_session: Session,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
) -> Any:
    """Make a place under the dispatch place, which holds nothing itself."""

    def _make(name: str) -> StorageLocation:
        storage_type = db_session.get(StorageType, shelf.storage_type_id)
        assert storage_type is not None
        return h.create_storage_location(
            sales_org, storage_type, sales_user, name=name, parent_id=shelf.id
        )

    return _make


@pytest.fixture
def put(
    async_engine_fixture: AsyncEngine,
    db_session: Session,
    sales_org: Organization,
    syrup: ProductTemplate,
) -> Any:
    """Put ten bottles on a place; the record's id."""

    def _put_ten(
        place: StorageLocation,
        *,
        days_left: int | None = None,
        owner: Partner | None = None,
    ) -> uuid.UUID:
        expiry = None if days_left is None else date.today() + timedelta(days=days_left)

        async def _go(session: AsyncSession) -> uuid.UUID:
            keeper = await shelf_keeper(session, sales_org.id)
            record = await put_on_shelf(
                session,
                keeper,
                syrup,
                place.id,
                Decimal('10'),
                expiry_date=expiry,
                owner_id=None if owner is None else owner.id,
            )
            return record.id

        db_session.commit()
        record_id = run_in_async_session(async_engine_fixture, _go)
        db_session.expire_all()
        return record_id

    return _put_ten


def _held_on(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> dict[str, Decimal]:
    """How much the order's one WZ takes from each place."""
    [link] = order['documents']
    response = client.get(f'{DOCUMENTS}/{link["document_id"]}', headers=headers)
    assert response.status_code == 200, response.text
    held: dict[str, Decimal] = {}
    for line in response.json()['lines']:
        place = line['source_location_id']
        held[place] = held.get(place, Decimal(0)) + Decimal(line['expected_quantity'])
    return held


def _left(db: Session, record_id: uuid.UUID) -> Decimal:
    db.expire_all()
    record = db.get(Item, record_id)
    return Decimal(0) if record is None or record.is_deleted else record.quantity


def _short_dated_terms(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    customer: Partner,
    syrup: ProductTemplate,
) -> None:
    syrup.shelf_life_days = 100
    syrup.removal_strategy = 'FEFO'
    db.commit()
    terms = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'min_shelf_life_percent': 60},
    )
    assert terms.status_code == 200, terms.text


class TestAnOrderDrawsFromThePlacesUnderItsDispatchPlace:
    def test_confirming_reserves_what_stands_on_the_shelves_below(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        left, right = under('Left'), under('Right')
        first, second = put(left), put(right)
        supply = client.get(
            f'{API}/supply',
            headers=headers,
            params={'product_template_id': str(syrup.id)},
        )
        assert supply.status_code == 200, supply.text
        assert Decimal(supply.json()['available']) == 20

        order = order_of(client, headers, customer, [stock_line(syrup, '15')])

        [line] = order['lines']
        assert line['quantity_reserved'] == '15.000'
        held = _held_on(client, headers, order)
        assert set(held) == {str(left.id), str(right.id)}
        assert sum(held.values()) == 15
        ship(client, headers, order)
        assert _left(db_session, first) + _left(db_session, second) == 5

    def test_a_quarantine_area_below_is_left_out(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        good, quarantine = under('Good'), under('Quarantine')
        profile = client.put(
            '/api/v1/warehouse/profile',
            headers=headers,
            json={'quarantine_location_id': str(quarantine.id)},
        )
        assert profile.status_code == 200, profile.text
        put(good)
        put(quarantine)

        order = order_of(client, headers, customer, [stock_line(syrup, '15')])

        assert order['lines'][0]['quantity_reserved'] == '10.000'
        assert _held_on(client, headers, order) == {str(good.id): Decimal(10)}

    def test_the_wz_holds_own_goods_and_keeps_them_through_a_price_edit(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        """A partner's goods under the same place expire first and stay put."""
        syrup.removal_strategy = 'FEFO'
        db_session.commit()
        consignor = h.create_partner(
            sales_org, sales_user, name='Consignor', type='SUPPLIER'
        )
        theirs_on, ours_on = under('Theirs'), under('Ours')
        put(theirs_on, days_left=20, owner=consignor)
        put(ours_on, days_left=90)

        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        assert _held_on(client, headers, order) == {str(ours_on.id): Decimal(10)}

        saved = client.patch(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
            headers=headers,
            json={'version': order['version'], 'unit_price': '20'},
        )
        assert saved.status_code == 200, saved.text
        assert _held_on(client, headers, saved.json()) == {str(ours_on.id): Decimal(10)}

    def test_a_short_dated_record_on_another_shelf_stays(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        _short_dated_terms(client, headers, db_session, customer, syrup)
        soon_on, late_on = under('Soon'), under('Late')
        soon = put(soon_on, days_left=20)
        late = put(late_on, days_left=90)

        order = order_of(client, headers, customer, [stock_line(syrup, '15')])

        [line] = order['lines']
        assert line['quantity_reserved'] == '10.000'
        assert line['short_dated'] == '5.000'
        assert _held_on(client, headers, order) == {str(late_on.id): Decimal(10)}
        ship(client, headers, order)
        assert _left(db_session, soon) == 10
        assert _left(db_session, late) == 0
        assert read(client, headers, order['id'])['lines'][0]['short_dated'] == '5.000'

    def test_a_delivery_planned_over_the_zone_keeps_the_shelf_life_rule(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        """A WZ confirmed again from a draft is planned by the warehouse, not the order."""
        syrup.removal_strategy = 'FEFO'
        db_session.commit()
        soon_on, late_on = under('Soon'), under('Late')
        put(soon_on, days_left=20)
        record = put(late_on, days_left=90)
        draft = client.post(
            DOCUMENTS,
            headers=headers,
            json={
                'type': 'OUT',
                'partner_id': str(customer.id),
                'source_location_id': str(shelf.id),
                'lines': [
                    {
                        'item_id': str(record),
                        'product_template_id': str(syrup.id),
                        'expected_quantity': '10',
                        'meta_data': {'warehouse': {'min_days_left': 60}},
                    }
                ],
            },
        )
        assert draft.status_code == 201, draft.text

        confirmed = confirm_document(client, headers, draft.json()['id'])

        [line] = confirmed['lines']
        assert line['source_location_id'] == str(late_on.id)

    def test_the_customers_page_counts_the_shelves_below(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        put(under('Left'))

        async def _offer(session: AsyncSession) -> CustomerOffer:
            return await sales_api.customer_offer_async(
                session, sales_org.id, customer.id
            )

        [product] = call(async_engine_fixture, _offer).products

        assert product.free_quantity == 10

    def test_goods_arriving_below_are_said_on_start(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        under: Any,
        put: Any,
    ) -> None:
        below = under('Left')
        order_of(client, headers, customer, [stock_line(syrup, '5')])
        put(below)

        start = client.get(f'{API}/start', headers=headers)

        assert start.status_code == 200, start.text
        assert 'arrived' in {task['kind'] for task in start.json()['todo']}
