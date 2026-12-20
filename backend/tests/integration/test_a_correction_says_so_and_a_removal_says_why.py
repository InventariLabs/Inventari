"""A hand correction is a correction, and a removal says why it left.

Changing a quantity in a record's edit form posts a movement in the ledger.
That movement used to name the record like any other hand write and carry a
destination with no origin, so the register read it as goods arriving from
outside. A quantity typed into the form corrects the shelf instead, and the
register has a source word for that.

Removing stock by hand used to leave the same row for a use and a disposal:
both named the record and nothing said why it left. The move now carries the
reason the removal was booked under — used or disposed — beside its source.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.stock_move import StockMove

pytestmark = pytest.mark.integration


def _create(
    client: TestClient,
    headers: dict[str, str],
    location_id: UUID,
    *,
    name: str,
    quantity: str = '1',
) -> dict[str, Any]:
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': name,
            'quantity': quantity,
            'location_id': str(location_id),
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


class TestAnEditQuantityIsACorrection:
    def test_the_edit_form_records_a_correction(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location,
    ) -> None:
        created = _create(
            client,
            auth_headers,
            test_storage_location.id,
            name='Mistyped flour',
            quantity='1',
        )
        item_id = UUID(created['id'])

        edited = client.put(
            f'/api/v1/items/{item_id}',
            headers=auth_headers,
            json={'quantity': '2'},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text

        db_session.expire_all()
        moves = list(
            db_session.scalars(
                select(StockMove).where(
                    StockMove.reference_id == item_id,
                    StockMove.reference_type == 'correction',
                )
            ).all()
        )
        assert len(moves) == 1
        move = moves[0]
        assert move.quantity == Decimal('1')
        assert move.from_location_id is None
        assert move.to_location_id == test_storage_location.id

    def test_a_correction_is_not_listed_as_a_receipt(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location,
    ) -> None:
        created = _create(
            client,
            auth_headers,
            test_storage_location.id,
            name='Not a purchase',
            quantity='1',
        )
        item_id = UUID(created['id'])
        edited = client.put(
            f'/api/v1/items/{item_id}',
            headers=auth_headers,
            json={'quantity': '2'},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text

        db_session.expire_all()
        correction = db_session.scalar(
            select(StockMove).where(
                StockMove.reference_id == item_id,
                StockMove.reference_type == 'correction',
            )
        )
        assert correction is not None

        receipts = client.get(
            '/api/v1/stock-moves',
            params={'product_template_id': created['template_id'], 'direction': 'in'},
            headers=auth_headers,
        )
        assert receipts.status_code == status.HTTP_200_OK, receipts.text
        receipt_ids = {row['id'] for row in receipts.json()['items']}
        assert str(correction.id) not in receipt_ids

        every = client.get(
            '/api/v1/stock-moves',
            params={'product_template_id': created['template_id']},
            headers=auth_headers,
        )
        assert every.status_code == status.HTTP_200_OK, every.text
        assert str(correction.id) in {row['id'] for row in every.json()['items']}

    def test_a_bulk_edit_records_a_correction(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location,
    ) -> None:
        created = _create(
            client,
            auth_headers,
            test_storage_location.id,
            name='Bulk corrected',
            quantity='1',
        )
        item_id = UUID(created['id'])
        edited = client.patch(
            '/api/v1/items/bulk',
            headers=auth_headers,
            json={'item_ids': [str(item_id)], 'update_data': {'quantity': '3'}},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text

        db_session.expire_all()
        moves = list(
            db_session.scalars(
                select(StockMove).where(
                    StockMove.reference_id == item_id,
                    StockMove.reference_type == 'correction',
                )
            ).all()
        )
        assert len(moves) == 1
        assert moves[0].quantity == Decimal('2')


class TestARemovalSaysWhyItLeft:
    def test_a_use_records_used_on_the_movement(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location,
    ) -> None:
        created = _create(
            client,
            auth_headers,
            test_storage_location.id,
            name='Used yoghurt',
            quantity='5',
        )
        item_id = UUID(created['id'])
        used = client.patch(
            f'/api/v1/items/{item_id}/consume',
            headers=auth_headers,
            json={'quantity': 2, 'reason': 'USED'},
        )
        assert used.status_code == status.HTTP_200_OK, used.text

        db_session.expire_all()
        move = db_session.scalar(
            select(StockMove).where(
                StockMove.reference_id == item_id,
                StockMove.from_location_id.is_not(None),
            )
        )
        assert move is not None
        assert move.reason == 'USED'

        rows = client.get(
            '/api/v1/stock-moves',
            params={'product_template_id': created['template_id']},
            headers=auth_headers,
        )
        assert rows.status_code == status.HTTP_200_OK, rows.text
        row = next(row for row in rows.json()['items'] if row['id'] == str(move.id))
        assert row['reason'] == 'USED'

    def test_a_disposal_records_disposed_on_the_movement(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location,
    ) -> None:
        created = _create(
            client,
            auth_headers,
            test_storage_location.id,
            name='Thrown out yoghurt',
            quantity='5',
        )
        item_id = UUID(created['id'])
        discarded = client.patch(
            f'/api/v1/items/{item_id}/discard',
            headers=auth_headers,
            json={'quantity': 2, 'reason': 'EXPIRED'},
        )
        assert discarded.status_code == status.HTTP_200_OK, discarded.text

        db_session.expire_all()
        move = db_session.scalar(
            select(StockMove).where(
                StockMove.reference_id == item_id,
                StockMove.from_location_id.is_not(None),
            )
        )
        assert move is not None
        assert move.reason == 'DISPOSED'
