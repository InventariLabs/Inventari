"""The items list asked for one row per product.

A product kept as several packs takes one row: the pack that goes first stands
for it, and the row carries what the packs hold together. The page, the count
and the sorting are of products, and a filter narrows what a row sums.
"""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest

from app.models.item import Item
from app.models.storage_location import StorageLocation

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _in_days(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _pack(
    client: Any,
    headers: dict[str, str],
    location_id: str,
    name: str,
    quantity: str,
    uom_id: str,
    expiry: str | None = None,
) -> dict[str, Any]:
    response = client.post(
        '/api/v1/items',
        json={
            'name': name,
            'location_id': location_id,
            'quantity': quantity,
            'uom_id': uom_id,
            'expiry_date': expiry,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _rows(client: Any, headers: dict[str, str], **params: Any) -> dict[str, Any]:
    response = client.get(
        '/api/v1/items', params={'per_product': True, **params}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def shelves(db_session, test_user, test_storage_type) -> list[str]:
    places = [
        StorageLocation(
            organization_id=test_user.organization_id,
            created_by=test_user.id,
            storage_type_id=test_storage_type.id,
            name=name,
        )
        for name in ('Shelf A', 'Shelf B')
    ]
    db_session.add_all(places)
    db_session.commit()
    return [str(place.id) for place in places]


@pytest.fixture
def units(client, auth_headers):
    response = client.get('/api/v1/uoms', headers=auth_headers)
    assert response.status_code == 200, response.text
    body = response.json()
    rows = body['items'] if isinstance(body, dict) else body
    return {row['symbol']: row['id'] for row in rows}


def test_packs_of_one_product_make_one_row(client, auth_headers, shelves, units):
    first, second = shelves
    later = _pack(
        client, auth_headers, first, 'Smoked bacon', '0.7', units['kg'], _in_days(12)
    )
    sooner = _pack(
        client, auth_headers, second, 'Smoked bacon', '0.5', units['kg'], _in_days(5)
    )
    undated = _pack(client, auth_headers, first, 'Smoked bacon', '0.25', units['kg'])

    body = _rows(client, auth_headers)

    assert body['total'] == 1
    [row] = body['items']
    assert row['id'] == sooner['id']
    assert row['packs']['ids'] == [sooner['id'], later['id'], undated['id']]
    assert Decimal(row['packs']['quantity']) == Decimal('1.45')
    assert row['packs']['places'] == 2
    # The record keeps saying what it holds itself.
    assert Decimal(row['quantity']) == Decimal('0.5')


def test_the_page_and_the_order_are_of_products(client, auth_headers, shelves, units):
    first, _ = shelves
    for name, amounts in (('Butter', ('1', '1', '1')), ('Yoghurt', ('2',))):
        for index, amount in enumerate(amounts):
            _pack(
                client,
                auth_headers,
                first,
                name,
                amount,
                units['pcs'],
                _in_days(20 + index if name == 'Butter' else 3),
            )

    by_date = _rows(client, auth_headers, sort_by='expiry_date', sort_order='asc')
    by_amount = _rows(
        client, auth_headers, sort_by='quantity', sort_order='desc', limit=1
    )

    assert [row['name'] for row in by_date['items']] == ['Yoghurt', 'Butter']
    assert by_amount['total'] == 2
    assert [row['name'] for row in by_amount['items']] == ['Butter']
    assert len(by_amount['items'][0]['packs']['ids']) == 3


def test_a_filtered_list_sums_what_the_filter_kept(
    client, auth_headers, shelves, units
):
    first, second = shelves
    _pack(client, auth_headers, first, 'Ham', '2', units['pcs'])
    there = _pack(client, auth_headers, second, 'Ham', '3', units['pcs'])

    [row] = (_rows(client, auth_headers, location_id=second))['items']

    assert row['packs']['ids'] == [there['id']]
    assert Decimal(row['packs']['quantity']) == 3


def test_only_units_that_add_up_share_a_row(
    client, auth_headers, db_session, shelves, units
):
    first, _ = shelves
    _pack(client, auth_headers, first, 'Sausage', '1', units['kg'])
    grams = client.post(
        '/api/v1/items',
        json={
            'name': 'Sausage',
            'location_id': first,
            'quantity': '500',
            'uom_id': units['g'],
            'unit_confirmed_over_template': True,
        },
        headers=auth_headers,
    )
    assert grams.status_code == 201, grams.text
    other = _pack(client, auth_headers, first, 'Sausage', '2', units['kg'])
    # A record left counted in pieces on a product kept by weight: the doors
    # refuse to write one today, and old data still holds them.
    record = db_session.get(Item, UUID(other['id']))
    record.uom_id = UUID(units['pcs'])
    db_session.commit()

    body = _rows(client, auth_headers)

    held = {row['uom']['symbol']: row['packs']['quantity'] for row in body['items']}
    assert body['total'] == 2
    # Grams add to kilograms; pieces do not add to either.
    assert {symbol: Decimal(amount) for symbol, amount in held.items()} == {
        'kg': Decimal('1.5'),
        'pcs': Decimal('2'),
    }


def test_the_list_of_records_carries_no_packs(client, auth_headers, shelves, units):
    first, _ = shelves
    _pack(client, auth_headers, first, 'Ham', '2', units['pcs'])
    _pack(client, auth_headers, first, 'Ham', '3', units['pcs'])

    response = client.get('/api/v1/items', headers=auth_headers)

    assert response.json()['total'] == 2
    assert [row['packs'] for row in response.json()['items']] == [None, None]
