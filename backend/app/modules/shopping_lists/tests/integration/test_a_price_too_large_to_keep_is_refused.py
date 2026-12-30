"""A price past what a shopping list line holds is refused at the door."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

LISTS = '/api/v1/shopping-lists'
TOO_MUCH = '1e12'


def test_a_line_cannot_be_priced_past_the_column(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    created = client.post(LISTS, headers=auth_headers, json={'name': 'Market'})
    assert created.status_code == status.HTTP_201_CREATED, created.text
    items = f'{LISTS}/{created.json()["id"]}/items'
    line = {'name': 'Flour', 'quantity': 1}

    refused = client.post(
        items, headers=auth_headers, json=line | {'estimated_price': TOO_MUCH}
    )
    assert refused.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, refused.text
    added = client.post(items, headers=auth_headers, json=line)
    assert added.status_code == status.HTTP_201_CREATED, added.text
    patched = client.put(
        f'{items}/{added.json()["id"]}',
        headers=auth_headers,
        json={'estimated_price': TOO_MUCH},
    )

    assert patched.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, patched.text
