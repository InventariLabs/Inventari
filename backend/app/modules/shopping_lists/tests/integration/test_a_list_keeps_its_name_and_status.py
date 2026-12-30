"""A list's or a line's required field sent as ``null`` is refused by name."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

LISTS = '/api/v1/shopping-lists'


@pytest.mark.parametrize('field', ['name', 'status'])
def test_a_list_keeps_its_required_field(
    client: TestClient, auth_headers: dict[str, str], field: str
) -> None:
    created = client.post(LISTS, headers=auth_headers, json={'name': 'Market'})
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{LISTS}/{created.json()["id"]}'

    response = client.put(url, headers=auth_headers, json={field: None})

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
    assert client.get(url, headers=auth_headers).json()[field] == created.json()[field]


@pytest.mark.parametrize('field', ['name', 'quantity', 'priority'])
def test_a_line_keeps_its_required_field(
    client: TestClient, auth_headers: dict[str, str], field: str
) -> None:
    shopping_list = client.post(LISTS, headers=auth_headers, json={'name': 'Market'})
    assert shopping_list.status_code == status.HTTP_201_CREATED, shopping_list.text
    lines = f'{LISTS}/{shopping_list.json()["id"]}/items'
    line = client.post(lines, headers=auth_headers, json={'name': 'Milk'})
    assert line.status_code == status.HTTP_201_CREATED, line.text

    response = client.put(
        f'{lines}/{line.json()["id"]}', headers=auth_headers, json={field: None}
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
