"""A count records an opened package as it stands, and closes clean.

A bag opened while cooking holds what is left of one piece as a fraction of
it — 0.8 pcs after 200 g of a kilogram went into a pot. That remainder is
stock, so a count of the shelf records the number it holds and finishes with
no difference.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.uom import Uom

pytestmark = pytest.mark.integration


def _pcs(db: Session) -> Uom:
    uom = db.scalar(
        select(Uom).where(Uom.symbol == 'pcs', Uom.organization_id.is_(None))
    )
    assert uom is not None, 'the seeded catalogue has pcs'
    return uom


def _open_a_pack(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    db: Session,
) -> dict[str, Any]:
    """One piece on the shelf, opened and left holding 0.8 of it."""
    created = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': 'Sugar',
            'quantity': '1',
            'location_id': str(location.id),
            'uom_id': str(_pcs(db).id),
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    item_id = created.json()['id']

    opened = client.post(
        f'/api/v1/items/{item_id}/use-partially',
        headers=headers,
        json={'left': '0.8'},
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text
    assert Decimal(opened.json()['quantity']) == Decimal('0.8')
    return cast(dict[str, Any], opened.json())


def _open_a_count(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
) -> dict[str, Any]:
    created = client.post(
        '/api/v1/stock-takes',
        headers=headers,
        json={
            'name': 'The shelf with the opened pack',
            'location_id': str(location.id),
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    detail = client.get(f'/api/v1/stock-takes/{created.json()["id"]}', headers=headers)
    assert detail.status_code == status.HTTP_200_OK, detail.text
    return cast(dict[str, Any], detail.json())


def test_an_unchanged_count_of_an_opened_pack_records_it_and_closes(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    db_session: Session,
) -> None:
    opened = _open_a_pack(client, auth_headers, test_storage_location, db_session)
    stock_take = _open_a_count(client, auth_headers, test_storage_location)

    row = next(r for r in stock_take['items'] if r['item_id'] == opened['id'])
    assert row['uom_symbol'] == 'pcs'
    assert Decimal(row['system_quantity']) == Decimal('0.8')

    counted = client.patch(
        f'/api/v1/stock-takes/{stock_take["id"]}/items/{row["id"]}/count',
        headers=auth_headers,
        json={'counted_quantity': '0.8'},
    )

    assert counted.status_code == status.HTTP_200_OK, counted.text
    answer = counted.json()
    assert Decimal(answer['counted_quantity']) == Decimal('0.8')
    assert answer['is_discrepancy'] == 0

    finished = client.post(
        f'/api/v1/stock-takes/{stock_take["id"]}/complete',
        headers=auth_headers,
        json={'apply_adjustments': True},
    )

    assert finished.status_code == status.HTTP_200_OK, finished.text
    db_session.expire_all()
    record = db_session.get(Item, UUID(opened['id']))
    assert record is not None
    assert record.quantity == Decimal('0.800')
