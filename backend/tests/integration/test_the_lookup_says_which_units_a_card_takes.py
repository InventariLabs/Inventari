"""The product lookup says which units a card takes besides its own kind.

A form asks before it promises to convert an amount on saving, so the answer
has to be the one the save will give: a unit the lookup leaves out is refused.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.storage_location import StorageLocation
from app.models.uom import Uom

pytestmark = pytest.mark.integration

ITEMS_URL = '/api/v1/items'
TEMPLATES_URL = '/api/v1/items/product-templates'
LOOKUP_URL = f'{TEMPLATES_URL}/lookup'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f"'{symbol}' is not in the seeded catalogue"
    return uom


@pytest.mark.parametrize(
    ('card_unit', 'measure', 'bridged'),
    [
        ('kg', None, []),
        ('kg', ('weight', 'g'), ['pcs']),
        ('kg', ('weight', 'ml'), []),
        ('l', ('volume', 'ml'), ['pcs']),
        ('pcs', None, []),
        ('pcs', ('weight', 'g'), ['g']),
        ('pcs', ('volume', 'ml'), ['ml']),
    ],
)
def test_the_lookup_and_the_save_agree_on_every_unit(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    db_session: Session,
    card_unit: str,
    measure: tuple[str, str] | None,
    bridged: list[str],
) -> None:
    body: dict[str, object] = {
        'name': 'Bananas',
        'uom_id': str(_uom(db_session, card_unit).id),
    }
    if measure:
        kind, unit = measure
        body[f'{kind}_value'] = 200
        body[f'{kind}_uom_id'] = str(_uom(db_session, unit).id)
    created = client.post(TEMPLATES_URL, headers=auth_headers, json=body)
    assert created.status_code == 201, created.text

    found = client.get(LOOKUP_URL, params={'name': 'Bananas'}, headers=auth_headers)

    assert found.status_code == 200, found.text
    answered = set(found.json()['bridged_uom_category_ids'])
    assert answered == {str(_uom(db_session, s).category_id) for s in bridged}
    own = _uom(db_session, card_unit).category_id
    for symbol in ('g', 'ml', 'pcs', 'pack', 'm'):
        unit = _uom(db_session, symbol)
        saved = client.post(
            ITEMS_URL,
            headers=auth_headers,
            json={
                'name': 'Bananas',
                'location_id': str(test_storage_location.id),
                'quantity': 1000,
                'uom_id': str(unit.id),
                'unit_confirmed_over_template': True,
            },
        )
        takes = unit.category_id == own or str(unit.category_id) in answered
        assert (saved.status_code == 201) is takes, f'{symbol}: {saved.text}'
