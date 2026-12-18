"""A customer's terms carry the currency their price list prices in."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner

from ._scene import API

pytestmark = pytest.mark.integration


class TestTheTermsNameTheCurrencyOfTheCustomersPrices:
    def test_with_a_foreign_list_the_terms_and_partner_tab_read_its_currency(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        price_list = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Dollars', 'currency': 'USD'},
        )
        assert price_list.status_code == 201, price_list.text

        saved = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': price_list.json()['id']},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()['currency'] == 'USD'
        read = client.get(f'{API}/partners/{customer.id}/terms', headers=headers)
        assert read.status_code == 200, read.text
        assert read.json()['currency'] == 'USD'
        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers)
        assert tab.status_code == 200, tab.text
        assert tab.json()['terms']['currency'] == 'USD'

    def test_without_a_list_the_terms_name_the_organizations_currency(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        saved = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'payment_terms_days': 14},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()['currency'] == 'EUR'
