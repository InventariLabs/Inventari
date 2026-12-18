"""Settling with a partner books what sold at their place as a dispatch to them.

A place stands at a partner (a café selling the organization's jars), and
the goods there stay stock until they sell. The partner reports either what
sold or what is left on the shelf; what is left is taken off what the
records say is there, and the difference leaves the place as one ordinary
dispatch to that partner, at the price given. The rest stays. The same
dispatches are what the partner's page reads back as sold over a period.

A dispatch from a partner's place to anybody else is refused: those goods
are held for that partner.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.warehouse.models import Document
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

_SETTLE = '/api/v1/warehouse/partner-settlements'


class _Cafe:
    partner: Partner
    place: StorageLocation
    jam: ProductTemplate
    honey: ProductTemplate


@pytest.fixture
def cafe(
    h: ModuleTestHelper,
    db_session: Session,
    client: TestClient,
    doc_org: Organization,
    doc_user: User,
    doc_auth_headers: dict[str, str],
    doc_storage_type: StorageType,
) -> _Cafe:
    """Café Lipowa holds 10 jars of jam and 5 of honey, all still the organization's."""
    c = _Cafe()
    c.partner = h.create_partner(doc_org, doc_user, name='Lipowa', type='CUSTOMER')
    c.place = h.create_storage_location(
        doc_org, doc_storage_type, doc_user, name='Café Lipowa'
    )
    c.place.partner_id = c.partner.id
    c.jam = h.create_template(doc_org, name='Plum jam', uom_id=h.get_uom('pcs').id)
    c.honey = h.create_template(doc_org, name='Linden honey')
    db_session.commit()
    post_on_shelf(client, doc_auth_headers, c.jam, c.place.id, 10)
    post_on_shelf(client, doc_auth_headers, c.honey, c.place.id, 5)
    return c


def _at(db: Session, place: StorageLocation, template: ProductTemplate) -> Decimal:
    db.expire_all()
    held = db.scalar(
        select(func.coalesce(func.sum(Item.quantity), 0)).where(
            Item.storage_location_id == place.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    )
    return Decimal(held or 0)


def _settle(
    client: TestClient, headers: dict[str, str], cafe: _Cafe, *lines: dict[str, Any]
) -> Any:
    return client.post(
        _SETTLE,
        headers=headers,
        json={
            'partner_id': str(cafe.partner.id),
            'location_id': str(cafe.place.id),
            'lines': list(lines),
        },
    )


def test_what_is_left_settles_the_rest_as_a_dispatch_to_the_partner(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> None:
    response = _settle(
        client,
        doc_auth_headers,
        cafe,
        {
            'product_template_id': str(cafe.jam.id),
            'left_quantity': '4',
            'unit_price': '12.00',
        },
        {'product_template_id': str(cafe.honey.id), 'sold_quantity': '2'},
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    doc = response.json()
    assert (doc['type'], doc['status']) == ('OUT', 'COMPLETED')
    assert doc['partner_id'] == str(cafe.partner.id)
    assert doc['source_location_id'] == str(cafe.place.id)
    sold = {
        line['product_template_id']: (
            Decimal(line['done_quantity']),
            line['unit_price'] and Decimal(line['unit_price']),
        )
        for line in doc['lines']
    }
    assert sold == {
        str(cafe.jam.id): (Decimal('6'), Decimal('12.00')),
        str(cafe.honey.id): (Decimal('2'), None),
    }
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('4')
    assert _at(db_session, cafe.place, cafe.honey) == Decimal('3')


def test_more_left_than_the_records_hold_is_refused(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> None:
    response = _settle(
        client,
        doc_auth_headers,
        cafe,
        {'product_template_id': str(cafe.jam.id), 'left_quantity': '11'},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('10')


def test_a_settlement_where_nothing_sold_is_refused(
    client: TestClient, doc_auth_headers: dict[str, str], cafe: _Cafe
) -> None:
    response = _settle(
        client,
        doc_auth_headers,
        cafe,
        {'product_template_id': str(cafe.jam.id), 'left_quantity': '10'},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text


def test_a_line_naming_both_what_sold_and_what_is_left_is_refused(
    client: TestClient, doc_auth_headers: dict[str, str], cafe: _Cafe
) -> None:
    response = _settle(
        client,
        doc_auth_headers,
        cafe,
        {
            'product_template_id': str(cafe.jam.id),
            'sold_quantity': '1',
            'left_quantity': '9',
        },
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_a_place_that_is_not_at_the_partner_is_refused(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    cafe: _Cafe,
) -> None:
    response = client.post(
        _SETTLE,
        headers=doc_auth_headers,
        json={
            'partner_id': str(cafe.partner.id),
            'location_id': str(doc_source_location.id),
            'lines': [{'product_template_id': str(cafe.jam.id), 'sold_quantity': '1'}],
        },
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text


def test_a_press_sent_twice_settles_once(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> None:
    headers = {**doc_auth_headers, 'Idempotency-Key': 'settle-lipowa-1'}
    line = {'product_template_id': str(cafe.jam.id), 'left_quantity': '4'}

    first = _settle(client, headers, cafe, line)
    second = _settle(client, headers, cafe, line)

    assert first.status_code == status.HTTP_201_CREATED, first.text
    assert second.status_code == status.HTTP_201_CREATED, second.text
    assert second.json()['id'] == first.json()['id']
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('4')


@pytest.mark.usefixtures('frozen_clock')
def test_the_partners_page_reads_what_sold_over_a_period(
    client: TestClient, doc_auth_headers: dict[str, str], cafe: _Cafe
) -> None:
    _settle(
        client,
        doc_auth_headers,
        cafe,
        {
            'product_template_id': str(cafe.jam.id),
            'sold_quantity': '6',
            'unit_price': '12.00',
        },
    )
    today = datetime.now(UTC).date()

    this_week = client.get(
        f'{_SETTLE}/sold',
        headers=doc_auth_headers,
        params={
            'partner_id': str(cafe.partner.id),
            'date_from': str(today - timedelta(days=7)),
            'date_to': str(today),
        },
    )
    before = client.get(
        f'{_SETTLE}/sold',
        headers=doc_auth_headers,
        params={
            'partner_id': str(cafe.partner.id),
            'date_from': str(today - timedelta(days=30)),
            'date_to': str(today - timedelta(days=8)),
        },
    )

    assert this_week.status_code == status.HTTP_200_OK, this_week.text
    assert [
        (
            line['product_name'],
            Decimal(line['quantity']),
            line['uom_symbol'],
            Decimal(line['value']),
        )
        for line in this_week.json()['lines']
    ] == [('Plum jam', Decimal('6'), 'pcs', Decimal('72.00'))]
    assert before.json()['lines'] == []


@pytest.mark.usefixtures('frozen_clock')
def test_a_settlement_books_the_full_rate_it_was_given(
    client: TestClient,
    h: ModuleTestHelper,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    cafe: _Cafe,
) -> None:
    """6000 ml at 0.01998 a millilitre is 119.88, not the 120.00 a grosz rate gives."""
    oil = h.create_template(doc_org, name='Rapeseed oil', uom_id=h.get_uom('ml').id)
    post_on_shelf(client, doc_auth_headers, oil, cafe.place.id, 6000)

    settled = _settle(
        client,
        doc_auth_headers,
        cafe,
        {
            'product_template_id': str(oil.id),
            'sold_quantity': '6000',
            'unit_price': '0.01998',
        },
    )
    assert settled.status_code == status.HTTP_201_CREATED, settled.text
    line = next(
        row
        for row in settled.json()['lines']
        if row['product_template_id'] == str(oil.id)
    )
    assert Decimal(line['line_value']) == Decimal('119.88')

    today = datetime.now(UTC).date()
    sold = client.get(
        f'{_SETTLE}/sold',
        headers=doc_auth_headers,
        params={
            'partner_id': str(cafe.partner.id),
            'date_from': str(today - timedelta(days=7)),
            'date_to': str(today),
        },
    )
    assert sold.status_code == status.HTTP_200_OK, sold.text
    reported = next(
        row for row in sold.json()['lines'] if row['product_name'] == 'Rapeseed oil'
    )
    assert Decimal(reported['value']) == Decimal('119.88')


@pytest.mark.usefixtures('frozen_clock')
def test_a_sale_counts_in_the_period_of_the_date_its_dispatch_is_filed_under(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> None:
    """The date the register files the dispatch under decides, not the day it was booked."""
    settled = _settle(
        client,
        doc_auth_headers,
        cafe,
        {'product_template_id': str(cafe.jam.id), 'sold_quantity': '6'},
    )
    assert settled.status_code == status.HTTP_201_CREATED, settled.text
    today = datetime.now(UTC).date()
    dated = today - timedelta(days=40)
    db_session.execute(
        update(Document)
        .where(Document.id == UUID(settled.json()['id']))
        .values(scheduled_date=dated)
    )
    db_session.commit()

    def sold(date_from: date, date_to: date) -> list[str]:
        response = client.get(
            f'{_SETTLE}/sold',
            headers=doc_auth_headers,
            params={
                'partner_id': str(cafe.partner.id),
                'date_from': str(date_from),
                'date_to': str(date_to),
            },
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        return [line['product_name'] for line in response.json()['lines']]

    assert sold(dated, dated) == ['Plum jam']
    assert sold(today - timedelta(days=7), today) == []


def test_a_dispatch_from_a_partners_place_to_someone_else_is_refused(
    h: ModuleTestHelper,
    client: TestClient,
    db_session: Session,
    doc_org: Organization,
    doc_user: User,
    doc_storage_type: StorageType,
    doc_auth_headers: dict[str, str],
    doc_partner: Partner,
    cafe: _Cafe,
) -> None:
    """Refused whether the dispatch names the place or a zone the place stands in."""
    outlets = h.create_storage_location(
        doc_org, doc_storage_type, doc_user, name='Outlets'
    )
    cafe.place.parent_id = outlets.id
    db_session.commit()
    record = db_session.scalar(
        select(Item).where(
            Item.storage_location_id == cafe.place.id, Item.template_id == cafe.jam.id
        )
    )
    assert record is not None

    def _dispatch_from(source: StorageLocation) -> Any:
        return client.post(
            '/api/v1/warehouse/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'OUT',
                'partner_id': str(doc_partner.id),
                'source_location_id': str(source.id),
                'lines': [
                    {
                        'item_id': str(record.id),
                        'product_template_id': str(cafe.jam.id),
                        'expected_quantity': '2',
                    }
                ],
            },
        )

    for refused in (_dispatch_from(cafe.place), _dispatch_from(outlets)):
        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        assert 'Lipowa' in refused.json()['detail']['message']
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('10')


class _Warehouse:
    zone: StorageLocation
    shelf: StorageLocation
    record: Item


@pytest.fixture
def warehouse(
    h: ModuleTestHelper,
    db_session: Session,
    client: TestClient,
    doc_org: Organization,
    doc_user: User,
    doc_storage_type: StorageType,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> _Warehouse:
    """Magazyn holds the café's place and an own shelf, Regal A, with 10 jars of jam.

    The café's jars are the older ones, so a draw over the zone that did not
    pass over the café's place would reach them first.
    """
    w = _Warehouse()
    w.zone = h.create_storage_location(
        doc_org, doc_storage_type, doc_user, name='Magazyn'
    )
    w.shelf = h.create_storage_location(
        doc_org, doc_storage_type, doc_user, name='Regal A', parent_id=w.zone.id
    )
    cafe.place.parent_id = w.zone.id
    db_session.execute(
        update(Item)
        .where(Item.storage_location_id == cafe.place.id)
        .values(created_at=func.now() - timedelta(days=10))
    )
    db_session.commit()
    post_on_shelf(client, doc_auth_headers, cafe.jam, w.shelf.id, 10)
    record = db_session.scalar(
        select(Item).where(
            Item.storage_location_id == w.shelf.id, Item.template_id == cafe.jam.id
        )
    )
    assert record is not None
    w.record = record
    return w


def _post(
    client: TestClient,
    headers: dict[str, str],
    doc_type: str,
    partner: Partner | None,
    source: StorageLocation,
    record: Item,
    quantity: str,
) -> Any:
    return client.post(
        '/api/v1/warehouse/documents/post',
        headers=headers,
        json={
            'type': doc_type,
            'partner_id': str(partner.id) if partner is not None else None,
            'source_location_id': str(source.id),
            'lines': [
                {
                    'item_id': str(record.id),
                    'product_template_id': str(record.template_id),
                    'expected_quantity': quantity,
                }
            ],
        },
    )


@pytest.mark.parametrize('doc_type', ['OUT', 'INTERNAL_OUT'])
def test_goods_leaving_a_zone_for_someone_else_pass_over_the_partners_place(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_partner: Partner,
    cafe: _Cafe,
    warehouse: _Warehouse,
    doc_type: str,
) -> None:
    """A dispatch to another customer, or an issue to nobody, takes the own shelf's jars."""
    partner = doc_partner if doc_type == 'OUT' else None

    response = _post(
        client,
        doc_auth_headers,
        doc_type,
        partner,
        warehouse.zone,
        warehouse.record,
        '5',
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    assert response.json()['status'] == 'COMPLETED'
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('10')
    assert _at(db_session, warehouse.shelf, cafe.jam) == Decimal('5')


@pytest.mark.usefixtures('frozen_clock')
def test_a_delivery_to_the_partner_out_of_their_place_counts_as_sold_there(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
    warehouse: _Warehouse,
) -> None:
    """The dispatch names the zone above the café; its line leaves the café's place."""
    record = db_session.scalar(
        select(Item).where(
            Item.storage_location_id == cafe.place.id, Item.template_id == cafe.jam.id
        )
    )
    assert record is not None

    response = _post(
        client, doc_auth_headers, 'OUT', cafe.partner, warehouse.zone, record, '2'
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    assert _at(db_session, cafe.place, cafe.jam) == Decimal('8')
    today = datetime.now(UTC).date()
    sold = client.get(
        f'{_SETTLE}/sold',
        headers=doc_auth_headers,
        params={
            'partner_id': str(cafe.partner.id),
            'date_from': str(today),
            'date_to': str(today),
        },
    )
    assert sold.status_code == status.HTTP_200_OK, sold.text
    assert [
        (line['product_name'], Decimal(line['quantity']))
        for line in sold.json()['lines']
    ] == [('Plum jam', Decimal('2'))]


def test_settling_counts_only_the_partners_places_below_the_one_settled(
    h: ModuleTestHelper,
    client: TestClient,
    db_session: Session,
    doc_org: Organization,
    doc_user: User,
    doc_storage_type: StorageType,
    doc_auth_headers: dict[str, str],
    cafe: _Cafe,
) -> None:
    """A gallery's shelf inside the café stands at the gallery, and its honey is not the café's."""
    gallery = h.create_partner(doc_org, doc_user, name='Galeria', type='CUSTOMER')
    shelf = h.create_storage_location(
        doc_org,
        doc_storage_type,
        doc_user,
        name='Gallery shelf',
        parent_id=cafe.place.id,
    )
    shelf.partner_id = gallery.id
    db_session.commit()
    post_on_shelf(client, doc_auth_headers, cafe.honey, shelf.id, 5)

    nothing_sold = _settle(
        client,
        doc_auth_headers,
        cafe,
        {'product_template_id': str(cafe.honey.id), 'left_quantity': '5'},
    )
    two_sold = _settle(
        client,
        doc_auth_headers,
        cafe,
        {'product_template_id': str(cafe.honey.id), 'left_quantity': '3'},
    )

    assert nothing_sold.status_code == status.HTTP_400_BAD_REQUEST, nothing_sold.text
    assert two_sold.status_code == status.HTTP_201_CREATED, two_sold.text
    assert _at(db_session, cafe.place, cafe.honey) == Decimal('3')
    assert _at(db_session, shelf, cafe.honey) == Decimal('5')


@pytest.mark.parametrize('scope', ['zone', 'organization'])
def test_the_item_search_offers_a_partners_place_to_that_partner_and_names_it(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Partner,
    cafe: _Cafe,
    warehouse: _Warehouse,
    scope: str,
) -> None:
    def offered(partner: Partner) -> set[tuple[str, str | None]]:
        response = client.get(
            '/api/v1/warehouse/product-search',
            headers=doc_auth_headers,
            params={
                'q': 'plum',
                'stock': True,
                'merge': True,
                'partner_id': str(partner.id),
                **({'location_id': str(warehouse.zone.id)} if scope == 'zone' else {}),
            },
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        return {
            (row['location_name'], row['at_partner_name']) for row in response.json()
        }

    assert offered(doc_partner) == {('Regal A', None)}
    assert offered(cafe.partner) == {('Regal A', None), ('Café Lipowa', 'Lipowa')}


def test_a_sheet_imported_into_a_zone_dispatch_names_an_own_record(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Partner,
    cafe: _Cafe,
    warehouse: _Warehouse,
) -> None:
    """The café's older jars are not the record a dispatch to another customer names."""
    draft = client.post(
        '/api/v1/warehouse/documents',
        headers=doc_auth_headers,
        json={
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(warehouse.zone.id),
            'lines': [{'item_id': str(warehouse.record.id), 'expected_quantity': 1}],
        },
    )
    assert draft.status_code == status.HTTP_201_CREATED, draft.text

    imported = client.post(
        f'/api/v1/warehouse/documents/{draft.json()["id"]}/import-paste',
        headers=doc_auth_headers,
        json={
            'text': 'nazwa\tilosc\nPlum jam\t2',
            'mapping_json': {'name': 'nazwa', 'quantity': 'ilosc'},
        },
    )

    assert imported.status_code == status.HTTP_200_OK, imported.text
    assert [line['item_id'] for line in imported.json()['lines']] == [
        str(warehouse.record.id)
    ]


@pytest.mark.usefixtures('frozen_clock')
def test_sales_of_one_product_add_up_in_its_stock_unit(
    client: TestClient,
    h: ModuleTestHelper,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    cafe: _Cafe,
) -> None:
    """5000 g and 2 kg of a product kept in kilograms are seven kilograms sold."""
    seeds = h.create_template(doc_org, name='Sesame', uom_id=h.get_uom('kg').id)
    record = post_on_shelf(client, doc_auth_headers, seeds, cafe.place.id, 10)

    for quantity, unit in (
        ('5000', h.get_uom('g').id),
        ('2', h.get_uom('kg').id),
    ):
        posted = client.post(
            '/api/v1/warehouse/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'OUT',
                'partner_id': str(cafe.partner.id),
                'source_location_id': str(cafe.place.id),
                'lines': [
                    {
                        'item_id': record['id'],
                        'product_template_id': str(seeds.id),
                        'expected_quantity': quantity,
                        'uom_id': str(unit),
                    }
                ],
            },
        )
        assert posted.status_code == status.HTTP_201_CREATED, posted.text
        assert posted.json()['status'] == 'COMPLETED'

    today = datetime.now(UTC).date()
    sold = client.get(
        f'{_SETTLE}/sold',
        headers=doc_auth_headers,
        params={
            'partner_id': str(cafe.partner.id),
            'date_from': str(today),
            'date_to': str(today),
        },
    )
    assert sold.status_code == status.HTTP_200_OK, sold.text
    assert [
        (line['product_name'], Decimal(line['quantity']), line['uom_symbol'])
        for line in sold.json()['lines']
        if line['product_name'] == 'Sesame'
    ] == [('Sesame', Decimal('7'), 'kg')]
