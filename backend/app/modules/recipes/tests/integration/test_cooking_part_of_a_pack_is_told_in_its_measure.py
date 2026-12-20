"""Cooking 30 g from a 200 g pack is told in grams wherever it is recorded.

The stock keeps a pack as one piece, so the 30 g the recipe took is 0.15 of a
piece. The list reads that as "170 g of 200 g"; the movement ledger and the
journal have to say what the list says, so each carries the measure one piece
holds beside the fraction it stores.
"""

import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import anchor_pending_records

RECIPE_URL = '/api/v1/recipes'
BARCODE = '5900000000031'

pytestmark = pytest.mark.integration


def _uom_id(db: Session, symbol: str) -> uuid.UUID:
    row = db.execute(
        text('SELECT id FROM uoms WHERE symbol = :s'), {'s': symbol}
    ).fetchone()
    assert row is not None, f'UOM {symbol!r} is not seeded'
    return uuid.UUID(str(row[0]))


def _butter(db: Session, user: User, shelf: StorageLocation) -> ProductTemplate:
    """One sealed pack of butter on a 200 g card, counted in pieces."""
    pcs = _uom_id(db, 'pcs')
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name='Butter',
        barcode=BARCODE,
        uom_id=pcs,
        weight_value=Decimal('200'),
        weight_uom_id=_uom_id(db, 'g'),
    )
    db.add(template)
    db.flush()
    db.add(
        Item(
            id=uuid.uuid4(),
            organization_id=user.organization_id,
            storage_location_id=shelf.id,
            name='Butter',
            template_id=template.id,
            uom_id=pcs,
            quantity=Decimal('1'),
        )
    )
    anchor_pending_records(db)
    db.commit()
    return template


def _cook_thirty_grams(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    template: ProductTemplate,
) -> None:
    recipe = client.post(
        RECIPE_URL,
        json={
            'name': 'Toast',
            'servings': 1,
            'instructions': 'Spread.',
            'ingredients': [
                {
                    'name': 'Butter',
                    'template_id': str(template.id),
                    'quantity': '30',
                    'uom_id': str(_uom_id(db, 'g')),
                    'is_optional': False,
                }
            ],
        },
        headers=headers,
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    start = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/start',
        json={'servings': 1},
        headers=headers,
    )
    assert start.status_code == 201, start.text
    session_id = start.json()['picking_session_id']
    scan = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
        json={'barcode': BARCODE},
        headers=headers,
    )
    assert scan.status_code == 200, scan.text
    assert scan.json()['status'] == 'picked'


class TestAPartOfAPackIsToldInItsMeasure:
    def test_the_movement_names_what_one_piece_holds(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        template = _butter(db_session, test_user, test_storage_location)
        _cook_thirty_grams(client, auth_headers, db_session, template)

        response = client.get(
            '/api/v1/stock-moves',
            params={'product_template_id': str(template.id)},
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        move: dict[str, Any] = response.json()['items'][0]
        assert Decimal(move['quantity']) == Decimal('0.15')
        assert move['uom_category_name'] == 'Unit'
        assert Decimal(str(move['piece_measure_value'])) == Decimal('200')
        assert move['piece_measure_symbol'] == 'g'

    def test_the_journal_names_what_one_piece_holds(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        template = _butter(db_session, test_user, test_storage_location)
        _cook_thirty_grams(client, auth_headers, db_session, template)

        response = client.get(
            '/api/v1/audit-log',
            params={'target_type': 'item'},
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        taken = [
            entry['snapshot']
            for entry in response.json()['items']
            if (entry['snapshot'].get('after') or {}).get('quantity') is not None
            and Decimal(entry['snapshot']['after']['quantity']) == Decimal('0.85')
        ]
        assert len(taken) == 1, response.json()
        assert taken[0]['piece_measure'] == '200'
        assert taken[0]['piece_measure_unit'] == 'g'
        assert taken[0]['quantity_unit'] == 'pcs'
