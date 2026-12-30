"""A list's name and status sent as ``null`` are refused by name."""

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
