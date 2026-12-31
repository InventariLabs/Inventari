"""The run list's address takes the order the Production screen opens with."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.integration


def test_the_list_takes_the_order_by_stage(
    client: TestClient, mk_auth_headers: dict[str, str]
) -> None:
    response = client.get(
        '/api/v1/maker/production/orders',
        headers=mk_auth_headers,
        params={'sort': 'stage'},
    )

    assert response.status_code == 200, response.text
