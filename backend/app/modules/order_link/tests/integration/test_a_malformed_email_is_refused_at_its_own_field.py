"""Each e-mail field in the settings says when it is the one refused."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.modules.order_link.tests.conftest import API

pytestmark = [pytest.mark.integration]


def test_each_malformed_email_names_its_own_field(
    client: TestClient, headers: dict[str, str]
) -> None:
    response = client.put(
        f'{API}/settings',
        headers={**headers, 'Accept-Language': 'pl'},
        json={'seller_email': 'nie-adres', 'contact_email': 'tez-nie-adres'},
    )

    assert response.status_code == 422, response.text
    entries = {entry['loc'][-1]: entry for entry in response.json()['detail']}
    assert set(entries) == {'seller_email', 'contact_email'}
    for field, entry in entries.items():
        assert entry['loc'] == ['body', field]
        assert entry['msg'] == 'To nie jest poprawny adres e-mail'
        assert entry['code'] == 'VALIDATION_EMAIL'


@pytest.mark.parametrize('field', ['seller_email', 'contact_email'])
def test_only_the_malformed_address_is_refused(
    client: TestClient, headers: dict[str, str], field: str
) -> None:
    response = client.put(
        f'{API}/settings',
        headers=headers,
        json={field: 'nie-adres'},
    )

    assert response.status_code == 422, response.text
    detail = response.json()['detail']
    assert [entry['loc'] for entry in detail] == [['body', field]]
    assert detail[0]['msg'] == 'Not a valid e-mail address'


def test_valid_and_blank_addresses_are_accepted(
    client: TestClient, headers: dict[str, str]
) -> None:
    response = client.put(
        f'{API}/settings',
        headers=headers,
        json={
            'seller_email': 'orders@example.com',
            'contact_email': 'contact@example.com',
        },
    )
    assert response.status_code == 200, response.text

    cleared = client.put(
        f'{API}/settings',
        headers=headers,
        json={'seller_email': '   ', 'contact_email': ''},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()['seller_email'] is None
    assert cleared.json()['contact_email'] is None
