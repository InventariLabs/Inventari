"""A take smaller than the recipe asks leaves the ingredient partly picked.

A recipe asking 200 g can meet a record holding 50 g. The pick takes those
50 g, the checklist says how much came off the shelf and how much the recipe
still needs, and the rest can come off another record — before or after the
session is resumed. The session reads as complete only when the requirement
is met.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import post_on_shelf

from .test_picking_unit_mismatch import RECIPE_URL, _recipe_in_grams, _uom_id

pytestmark = pytest.mark.integration


def _flour(db: Session, user: User) -> ProductTemplate:
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name='Partial Flour',
        uom_id=_uom_id(db, 'g'),
    )
    db.add(template)
    db.commit()
    return template


def _record(
    client: TestClient,
    headers: dict[str, str],
    template: ProductTemplate,
    location: StorageLocation,
    grams: str,
) -> str:
    return str(post_on_shelf(client, headers, template, location.id, grams)['id'])


def _start(
    client: TestClient, headers: dict[str, str], recipe_id: str
) -> dict[str, Any]:
    response = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/start',
        json={'servings': 1},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _scan(
    client: TestClient,
    headers: dict[str, str],
    recipe_id: str,
    session_id: str,
    item_id: str,
) -> dict[str, Any]:
    response = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
        json={'item_id': item_id},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


class TestAPartialTake:
    def test_the_resumed_checklist_carries_what_was_taken(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """50 g taken for a 200 g line: the session stays open and says 50 g."""
        template = _flour(db_session, test_user)
        item_id = _record(client, auth_headers, template, test_storage_location, '50')
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )

        started = _start(client, auth_headers, recipe_id)
        scan = _scan(
            client,
            auth_headers,
            recipe_id,
            started['picking_session_id'],
            item_id,
        )

        assert scan['status'] == 'picked', scan
        assert Decimal(scan['quantity_consumed']) == Decimal('50')
        assert Decimal(scan['ingredient_remaining_quantity']) == Decimal('150')
        assert scan['session_complete'] is False

        resumed = _start(client, auth_headers, recipe_id)

        assert resumed['resumed'] is True
        row = resumed['items_to_pick'][0]
        assert row['status'] == 'picked'
        assert float(row['quantity_to_pick']) == 200.0
        assert float(row['quantity_picked']) == 50.0

    def test_the_missing_part_is_taken_from_the_next_record(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """Resume after 50 of 200 g, then take the 150 g left from another record."""
        template = _flour(db_session, test_user)
        first_id = _record(client, auth_headers, template, test_storage_location, '50')
        second_id = _record(
            client, auth_headers, template, test_storage_location, '150'
        )
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )

        started = _start(client, auth_headers, recipe_id)
        session_id = started['picking_session_id']
        _scan(client, auth_headers, recipe_id, session_id, first_id)
        started = _start(client, auth_headers, recipe_id)
        assert float(started['items_to_pick'][0]['quantity_picked']) == 50.0

        finished = _scan(client, auth_headers, recipe_id, session_id, second_id)

        assert finished['status'] == 'picked', finished
        assert Decimal(finished['quantity_consumed']) == Decimal('150')
        assert finished['ingredient_remaining_quantity'] is None
        assert finished['session_complete'] is True

        # The sheet now carries the whole requirement as collected.
        reopened = client.get(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}',
            headers=auth_headers,
        )
        assert reopened.status_code == 200, reopened.text
        row = reopened.json()['items_to_pick'][0]
        assert row['status'] == 'picked'
        assert float(row['quantity_picked']) == 200.0
