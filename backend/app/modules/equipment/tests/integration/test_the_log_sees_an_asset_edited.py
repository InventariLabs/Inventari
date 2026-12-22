"""An edit of one column of an asset is journaled as the asset's.

The record lives in the product ledger, so its entries are written as
``item``. An entry that changed only a column carries no equipment block, and
read as a product's: the Assets filter left it out.
"""

from __future__ import annotations

import pytest
from starlette.testclient import TestClient

from app.models.item import Item


@pytest.mark.integration
def test_a_serial_edit_and_an_archiving_are_listed_under_assets(
    client: TestClient,
    eq_auth_headers: dict[str, str],
    eq_item: Item,
) -> None:
    edited = client.put(
        f'/api/v1/items/{eq_item.id}',
        headers=eq_auth_headers,
        json={'serial_number': 'SN-CORRECTED'},
    )
    assert edited.status_code == 200, edited.text
    archived = client.delete(f'/api/v1/items/{eq_item.id}', headers=eq_auth_headers)
    assert archived.status_code in (200, 204), archived.text

    def listed(kind: str) -> list[str]:
        response = client.get(
            '/api/v1/audit-log',
            params={'target_type': kind},
            headers=eq_auth_headers,
        )
        assert response.status_code == 200, response.text
        return [
            entry['action']
            for entry in response.json()['items']
            if entry['target_id'] == str(eq_item.id)
        ]

    assert set(listed('equipment_asset')) == {'SOFT_DELETE', 'UPDATE'}
