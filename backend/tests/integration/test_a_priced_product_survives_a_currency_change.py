"""A price written before the organization changed currency stays editable.

Changing the organization's currency converts nothing: every amount already
recorded keeps its number and the currency it was written in. An edit of such
a product still carries the record's own currency when the client sends its
whole state, and sending the price again is how a person moves it into the
organization's current currency.
"""

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import status

pytestmark = pytest.mark.integration


@pytest.fixture
def priced_before_the_change(db_session, test_household, test_item):
    """One record priced in the currency the organization just left."""
    test_household.currency = 'PLN'
    test_item.purchase_price = Decimal('4300.000000')
    test_item.currency = 'USD'
    db_session.commit()
    db_session.refresh(test_item)
    return test_item


def test_an_edit_that_leaves_the_price_alone_is_saved(
    client, auth_headers, priced_before_the_change
):
    """A client that sends its whole state names the stored currency."""
    response = client.put(
        f'/api/v1/items/{priced_before_the_change.id}',
        headers=auth_headers,
        json={
            'brand': 'Bluewater',
            'purchase_price': 4300,
            'currency': 'USD',
        },
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    assert body['brand'] == 'Bluewater'
    assert Decimal(body['purchase_price']) == Decimal('4300')
    assert body['currency'] == 'USD'


def test_an_edit_without_a_currency_keeps_the_stored_one(
    client, auth_headers, priced_before_the_change
):
    """The sheet names no currency; the record keeps the price it holds."""
    response = client.put(
        f'/api/v1/items/{priced_before_the_change.id}',
        headers=auth_headers,
        json={'brand': 'Bluewater'},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    assert body['brand'] == 'Bluewater'
    assert Decimal(body['purchase_price']) == Decimal('4300')
    assert body['currency'] == 'USD'


def test_a_price_entered_again_is_saved_in_the_organization_currency(
    client, auth_headers, priced_before_the_change
):
    """Typing the price again states it in the currency the form shows."""
    response = client.put(
        f'/api/v1/items/{priced_before_the_change.id}',
        headers=auth_headers,
        json={'purchase_price': 17000},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    assert Decimal(body['purchase_price']) == Decimal('17000')
    assert body['currency'] == 'PLN'


def test_a_price_is_not_moved_to_a_third_currency(
    client, auth_headers, priced_before_the_change
):
    """The guard still refuses a currency that is neither the record's nor ours."""
    response = client.put(
        f'/api/v1/items/{priced_before_the_change.id}',
        headers=auth_headers,
        json={'currency': 'EUR'},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert response.json()['detail']['code'] == 'ITEM_CURRENCY_MISMATCH'


def test_a_new_record_is_still_refused_in_another_currency(
    client, auth_headers, db_session, test_household, test_item
):
    """A create states new money, so it stays in the organization's currency.

    Only a record opened *from* an existing one may carry that record's
    currency; a product typed in the form is priced in the money the form
    shows.
    """
    test_household.currency = 'PLN'
    db_session.commit()

    response = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': f'Lamp {uuid4().hex[:6]}',
            'location_id': str(test_item.storage_location_id),
            'quantity': 1,
            'purchase_price': 10,
            'currency': 'USD',
        },
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert response.json()['detail']['code'] == 'ITEM_CURRENCY_MISMATCH'
