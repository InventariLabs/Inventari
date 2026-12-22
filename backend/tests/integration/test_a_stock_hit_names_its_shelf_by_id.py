"""A stock search row names the shelf it stands on by id, not only by name.

A form that takes goods off a shelf compares the row a line was picked from
with the place the document takes from. Names repeat across a tree ("Shelf
B" in two rooms), so the comparison needs the id; the service had it, and
the response model dropped it.
"""

from __future__ import annotations

import pytest

SEARCH_URL = '/api/v1/warehouse/product-search'


@pytest.mark.integration
class TestAStockHitNamesItsShelfById:
    def test_an_organization_wide_stock_row_carries_its_shelf_id(
        self, client, auth_headers, test_storage_location
    ) -> None:
        template = client.post(
            '/api/v1/items/product-templates',
            headers=auth_headers,
            json={'name': 'Shelved pesto'},
        )
        assert template.status_code == 201, template.text
        record = client.post(
            '/api/v1/items',
            headers=auth_headers,
            json={
                'name': 'Shelved pesto',
                'quantity': 2,
                'location_id': str(test_storage_location.id),
                'template_id': template.json()['id'],
            },
        )
        assert record.status_code == 201, record.text

        # No location: the search a write-off makes before its place is chosen.
        response = client.get(
            SEARCH_URL,
            headers=auth_headers,
            params={'q': 'Shelved pesto', 'stock': True},
        )

        assert response.status_code == 200, response.text
        [hit] = response.json()
        assert hit['item_id'] == record.json()['id']
        assert hit['location_id'] == str(test_storage_location.id)
        assert hit['location_name'] == test_storage_location.name
