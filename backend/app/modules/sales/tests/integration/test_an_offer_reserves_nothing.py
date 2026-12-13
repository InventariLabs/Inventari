"""An offer holds no goods; it is confirmed as it stands, or with a new date once it lapsed."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, place, read, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class TestAnOfferReservesNothing:
    def test_an_offer_creates_no_wz_and_takes_nothing_off_the_shelf(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        offer = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup)],
            as_offer=True,
            valid_until=(date.today() + timedelta(days=14)).isoformat(),
        )
        assert offer['status'] == 'OFFER'
        assert offer['documents'] == []
        assert offer['lines'][0]['quantity_reserved'] == '0.000'
        assert offer['lines'][0]['reserve_state'] is None

    def test_confirming_an_offer_holds_the_goods(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        confirmed = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text
        body = confirmed.json()
        assert body['status'] == 'CONFIRMED'
        assert [d['state'] for d in body['documents']] == ['reserved']

    def test_a_lapsed_offer_is_confirmed_only_with_a_new_date(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        today = date.today()
        offer = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup)],
            as_offer=True,
            valid_until=(today - timedelta(days=1)).isoformat(),
        )
        refused = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_OFFER_EXPIRED'
        assert read(client, headers, offer['id'])['status'] == 'OFFER'
        confirmed = client.post(
            f'{API}/orders/{offer["id"]}/confirm',
            headers=headers,
            json={'valid_until': (today + timedelta(days=7)).isoformat()},
        )
        assert confirmed.status_code == 200, confirmed.text
        assert confirmed.json()['status'] == 'CONFIRMED'

    def test_another_currency_needs_a_rate_and_the_next_order_starts_from_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        refused = place(
            client,
            headers,
            customer,
            [stock_line(syrup, '1', unit_price='10')],
            currency='USD',
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_CURRENCY_RATE_REQUIRED'
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1', unit_price='10')],
            currency='USD',
            exchange_rate='0.92',
        )
        rate = client.get(f'{API}/rate', params={'currency': 'USD'}, headers=headers)
        assert rate.status_code == 200, rate.text
        assert rate.json()['exchange_rate'] == '0.92000000'
