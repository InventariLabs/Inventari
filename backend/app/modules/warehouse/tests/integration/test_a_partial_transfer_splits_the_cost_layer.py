"""A partial transfer leaves each record its own share of the receipt's cost.

A record received as one lot can be split between two shelves: part moves and
the rest stays as a new record with the same purchase price. Both records
share the open cost layer of that receipt, so correcting one record's price
must move only the stock that record holds, not the share the other record
still shows at the old price.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.stock_valuation_layer import StockValuationLayer
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


def _receive_and_split_3_of_10(
    client: TestClient,
    headers: dict[str, str],
    source_location_id: UUID,
    target_location_id: UUID,
    db: Session,
    *,
    layer_names_its_record: bool = True,
) -> tuple[str, str, str]:
    quantity = '10'
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': f'Transfer oil {source_location_id.hex[:6]}',
            'location_id': str(source_location_id),
            'quantity': quantity,
            'purchase_price': '0.16',
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    received: dict[str, Any] = response.json()
    original_id = str(received['id'])
    template_id = str(received['template_id'])
    if not layer_names_its_record:
        db.execute(
            update(StockValuationLayer)
            .where(StockValuationLayer.product_template_id == UUID(template_id))
            .values(item_id=None)
        )
        db.commit()

    created = create_document(
        client,
        headers,
        {
            'type': 'INT',
            'source_location_id': str(source_location_id),
            'target_location_id': str(target_location_id),
            'lines': [{'item_id': original_id, 'expected_quantity': 3}],
        },
    )
    document_id = created['id']
    confirm_document(client, headers, document_id)
    complete_document(client, headers, document_id)

    db.expire_all()
    remainder = db.scalars(
        select(Item).where(
            Item.template_id == UUID(template_id),
            Item.storage_location_id == source_location_id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert str(remainder.id) != original_id
    return original_id, str(remainder.id), template_id


def _layers(db: Session, template_id: str) -> dict[str, StockValuationLayer]:
    db.expire_all()
    rows = db.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.product_template_id == UUID(template_id),
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.remaining_qty > 0,
        )
    ).all()
    return {str(row.item_id): row for row in rows}


def _footer_value(client: TestClient, headers: dict[str, str]) -> float:
    response = client.get('/api/v1/items/aggregates', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return float(response.json()['total_value'])


@pytest.mark.parametrize('layer_names_its_record', [True, False])
def test_correcting_the_remainder_restates_only_its_seven_units(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: Any,
    doc_target_location: Any,
    db_session: Session,
    layer_names_its_record: bool,
) -> None:
    original_id, remainder_id, template_id = _receive_and_split_3_of_10(
        client,
        doc_auth_headers,
        doc_source_location.id,
        doc_target_location.id,
        db_session,
        layer_names_its_record=layer_names_its_record,
    )
    layers = _layers(db_session, template_id)
    assert layers[original_id].remaining_qty == 3
    assert layers[original_id].unit_cost == Decimal('0.16')
    assert layers[original_id].total_value == Decimal('0.48')
    assert layers[remainder_id].remaining_qty == 7
    assert layers[remainder_id].unit_cost == Decimal('0.16')
    assert layers[remainder_id].total_value == Decimal('1.12')

    response = client.put(
        f'/api/v1/items/{remainder_id}',
        headers=doc_auth_headers,
        json={'purchase_price': '160'},
    )
    assert response.status_code == status.HTTP_200_OK, response.text

    layers = _layers(db_session, template_id)
    assert layers[remainder_id].unit_cost == Decimal('160.00')
    assert layers[remainder_id].total_value == Decimal('1120.00')
    assert layers[original_id].unit_cost == Decimal('0.16')
    assert layers[original_id].total_value == Decimal('0.48')
    assert _footer_value(client, doc_auth_headers) == pytest.approx(1120.48)


def test_correcting_the_moved_three_units_leaves_the_remainder_at_its_price(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: Any,
    doc_target_location: Any,
    db_session: Session,
) -> None:
    original_id, remainder_id, template_id = _receive_and_split_3_of_10(
        client,
        doc_auth_headers,
        doc_source_location.id,
        doc_target_location.id,
        db_session,
    )

    response = client.put(
        f'/api/v1/items/{original_id}',
        headers=doc_auth_headers,
        json={'purchase_price': '160'},
    )
    assert response.status_code == status.HTTP_200_OK, response.text

    layers = _layers(db_session, template_id)
    assert layers[original_id].unit_cost == Decimal('160.00')
    assert layers[original_id].total_value == Decimal('480.00')
    assert layers[remainder_id].unit_cost == Decimal('0.16')
    assert layers[remainder_id].total_value == Decimal('1.12')
    assert _footer_value(client, doc_auth_headers) == pytest.approx(481.12)


def test_the_audit_entry_names_the_split_in_quantities_with_their_unit(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: Any,
    doc_target_location: Any,
    db_session: Session,
) -> None:
    original_id, remainder_id, _ = _receive_and_split_3_of_10(
        client,
        doc_auth_headers,
        doc_source_location.id,
        doc_target_location.id,
        db_session,
    )

    entries = db_session.scalars(
        select(AuditLog).where(AuditLog.target_id == UUID(original_id))
    ).all()
    snapshots = [
        entry.snapshot
        for entry in entries
        if entry.snapshot and 'cost_layers_split' in entry.snapshot
    ]
    assert len(snapshots) == 1
    snapshot = snapshots[0]
    original = db_session.get_one(Item, UUID(original_id))
    remainder = db_session.get_one(Item, UUID(remainder_id))
    assert original.uom is not None
    assert snapshot['name'] == original.name
    assert snapshot['cost_layers_split'] is True
    assert Decimal(snapshot['kept_quantity']) == 3
    assert Decimal(snapshot['whole_quantity']) == 10
    assert snapshot['quantity_unit'] == original.uom.symbol
    assert snapshot['remainder_item_id'] == remainder_id
    assert snapshot['remainder_item_name'] == remainder.name
