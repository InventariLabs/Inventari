"""A place names the partner it stands at, and the partner's page reads what is there.

The link is on the core location and optional: a place of the organization's
own names none. A place at a partner — and every place below it — is listed
with the partner's name beside it, and the partner's stock read sums what
stands on those places per product, in quantity and at the organization's
cost.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import status

from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration


@pytest.fixture
def cafe(db_session, test_user) -> Partner:
    partner = Partner(
        organization_id=test_user.organization_id, name='Lipowa', type='CUSTOMER'
    )
    db_session.add(partner)
    db_session.commit()
    return partner


def _create(client, headers, **body):
    response = client.post('/api/v1/locations', json=body, headers=headers)
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


def test_a_place_is_created_at_a_partner_and_listed_with_them(
    client, auth_headers, cafe
):
    place = _create(client, auth_headers, name='Café Lipowa', partner_id=str(cafe.id))
    counter = _create(client, auth_headers, name='Counter', parent_id=place['id'])
    home = _create(client, auth_headers, name='Shelf A')

    assert place['partner_id'] == str(cafe.id)
    assert place['partner_name'] == 'Lipowa'
    listed = {
        row['id']: row
        for row in client.get('/api/v1/locations', headers=auth_headers).json()['items']
    }
    assert listed[place['id']]['partner_id'] == str(cafe.id)
    assert listed[place['id']]['at_partner_name'] == 'Lipowa'
    assert listed[counter['id']]['partner_id'] is None
    assert listed[counter['id']]['at_partner_name'] == 'Lipowa'
    assert listed[home['id']]['at_partner_name'] is None
    tree = client.get('/api/v1/locations/tree', headers=auth_headers).json()
    nodes = {node['id']: node for node in tree}
    assert nodes[place['id']]['partner_name'] == 'Lipowa'
    assert nodes[home['id']]['partner_name'] is None


def test_a_named_null_takes_the_place_back_among_the_organizations_own(
    client, auth_headers, cafe
):
    place = _create(client, auth_headers, name='Café Lipowa', partner_id=str(cafe.id))

    response = client.put(
        f'/api/v1/locations/{place["id"]}',
        json={'partner_id': None},
        headers=auth_headers,
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['partner_id'] is None
    assert response.json()['partner_name'] is None


def test_a_place_keeps_its_partner_when_the_key_is_left_out(client, auth_headers, cafe):
    place = _create(client, auth_headers, name='Café Lipowa', partner_id=str(cafe.id))

    response = client.put(
        f'/api/v1/locations/{place["id"]}',
        json={'name': 'Café Lipowa 2'},
        headers=auth_headers,
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['partner_id'] == str(cafe.id)


def test_a_partner_of_another_organization_is_not_found(
    client, auth_headers, db_session
):
    other = Organization(name=f'Other {uuid4().hex[:6]}')
    db_session.add(other)
    db_session.flush()
    foreign = Partner(organization_id=other.id, name='Elsewhere', type='CUSTOMER')
    db_session.add(foreign)
    db_session.commit()

    response = client.post(
        '/api/v1/locations',
        json={'name': 'Café', 'partner_id': str(foreign.id)},
        headers=auth_headers,
    )

    assert response.status_code == status.HTTP_404_NOT_FOUND
    home = _create(client, auth_headers, name='Shelf A')
    response = client.put(
        f'/api/v1/locations/{home["id"]}',
        json={'partner_id': str(foreign.id)},
        headers=auth_headers,
    )
    assert response.status_code == status.HTTP_404_NOT_FOUND


def test_the_partners_page_reads_what_stands_at_their_places(
    client, auth_headers, db_session, test_user, cafe
):
    jam = ProductTemplate(name='Plum jam', organization_id=test_user.organization_id)
    honey = ProductTemplate(name='Honey', organization_id=test_user.organization_id)
    db_session.add_all([jam, honey])
    db_session.commit()
    place = _create(client, auth_headers, name='Café Lipowa', partner_id=str(cafe.id))
    counter = _create(client, auth_headers, name='Counter', parent_id=place['id'])
    home = _create(client, auth_headers, name='Shelf A')
    post_on_shelf(client, auth_headers, jam, place['id'], 4, purchase_price='2.50')
    post_on_shelf(client, auth_headers, jam, counter['id'], 2, purchase_price='2.50')
    post_on_shelf(client, auth_headers, honey, home['id'], 9, purchase_price='7.00')

    response = client.get(f'/api/v1/partners/{cafe.id}/stock', headers=auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    assert {p['id'] for p in body['places']} == {place['id'], counter['id']}
    assert [
        (line['product_name'], Decimal(line['quantity']), Decimal(line['value']))
        for line in body['lines']
    ] == [('Plum jam', Decimal('6'), Decimal('15.00'))]
    assert Decimal(body['total_value']) == Decimal('15.00')


def test_a_partner_with_no_place_has_nothing_at_their_places(
    client, auth_headers, cafe
):
    response = client.get(f'/api/v1/partners/{cafe.id}/stock', headers=auth_headers)

    assert response.status_code == status.HTTP_200_OK
    assert response.json()['places'] == []
    assert response.json()['lines'] == []


def test_a_place_the_system_keeps_cannot_stand_at_a_partner(
    client, auth_headers, db_session, test_user, cafe
):
    from app.models.storage_location import LocationUsage, StorageLocation

    consumed = StorageLocation(
        organization_id=test_user.organization_id,
        created_by=test_user.id,
        name='Consumed',
        usage=LocationUsage.CUSTOMER,
    )
    db_session.add(consumed)
    db_session.commit()

    response = client.put(
        f'/api/v1/locations/{consumed.id}',
        json={'partner_id': str(cafe.id)},
        headers=auth_headers,
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['field'] == 'partner_id'
