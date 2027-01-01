"""A record names the same unit, its kind included, whichever list sends it."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.core.contracts import ItemDTO, UomDTO
from app.schemas.item import Item

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ('symbol', 'kind'), [('pcs', 'Unit'), ('kg', 'Weight')], ids=['pieces', 'weight']
)
@pytest.mark.parametrize(
    'path', ['/api/v1/locations/{location_id}/items', '/api/v1/items/cursor-page']
)
def test_a_list_sends_the_unit_the_items_list_sends(
    client, auth_headers, test_storage_location, symbol, kind, path
):
    units = client.get('/api/v1/uoms?limit=200', headers=auth_headers).json()['items']
    unit = next(u for u in units if u['symbol'] == symbol)
    created = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': 'Crate of goods',
            'quantity': '3',
            'uom_id': unit['id'],
            'location_id': str(test_storage_location.id),
        },
    )
    assert created.status_code == 201, created.text

    def unit_of(url: str) -> dict:
        rows = client.get(url, headers=auth_headers).json()['items']
        return next(r for r in rows if r['id'] == created.json()['id'])['uom']

    listed = unit_of('/api/v1/items')
    assert listed['category_name'] == kind
    assert unit_of(path.format(location_id=test_storage_location.id)) == listed


def test_a_unit_kind_nobody_loaded_is_sent_as_unknown():
    stored = datetime(2027, 1, 1, tzinfo=UTC)
    record = ItemDTO(
        id=uuid4(),
        organization_id=uuid4(),
        location_id=uuid4(),
        name='Crate of goods',
        quantity=3,
        uom=UomDTO(id=uuid4(), category_id=uuid4(), name='Piece', symbol='pcs'),
        added_date=stored.date(),
        is_deleted=False,
        created_at=stored,
        updated_at=stored,
        version=1,
    )

    assert Item.model_validate(record).uom.category_name is None
