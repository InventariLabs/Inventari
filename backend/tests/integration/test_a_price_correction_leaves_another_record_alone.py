"""Correcting one record's price moves its stock and not another record's.

Two records of one product are ordinary: the add form joins a same-named
product into one card, and two purchases of it can stand at different
prices. Correcting the price on one record must restate the layer that
record opened, leaving the other record's stock at what it cost.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.stock_valuation_layer import StockValuationLayer

pytestmark = pytest.mark.integration


def _create_item(client, auth_headers, storage_id, **overrides):
    payload = {
        'name': 'Shared oil',
        'quantity': 1,
        'location_id': str(storage_id),
    }
    payload.update(overrides)
    response = client.post('/api/v1/items', headers=auth_headers, json=payload)
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


def _layers(
    db: Session, organization_id: UUID, template_id: UUID
) -> dict[Decimal, StockValuationLayer]:
    rows = db.scalars(
        select(StockValuationLayer)
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.product_template_id == template_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.remaining_qty > 0,
        )
        .order_by(StockValuationLayer.unit_cost)
    ).all()
    return {row.unit_cost: row for row in rows}


def test_correcting_one_of_two_records_leaves_the_other_stocks_value_alone(
    client,
    auth_headers,
    test_storage_location,
    db_session: Session,
) -> None:
    organization_id = test_storage_location.organization_id
    dear = _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        quantity=25,
        purchase_price='17.00',
    )
    cheap = _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        quantity=10,
        purchase_price='0.02',
    )
    assert dear['template_id'] == cheap['template_id']
    template_id = UUID(dear['template_id'])

    db_session.expire_all()
    before = _layers(db_session, organization_id, template_id)
    assert before[Decimal('17.00')].total_value == Decimal('425.00')
    assert before[Decimal('0.02')].total_value == Decimal('0.20')

    response = client.put(
        f'/api/v1/items/{dear["id"]}',
        headers=auth_headers,
        json={'purchase_price': '18.00'},
    )
    assert response.status_code == status.HTTP_200_OK, response.text

    db_session.expire_all()
    after = _layers(db_session, organization_id, template_id)
    assert set(after) == {Decimal('18.00'), Decimal('0.02')}
    assert after[Decimal('18.00')].total_value == Decimal('450.00')
    # The cheap record still shows 0.02 on its page and its litre is still
    # valued at 0.02, not at 1.02 by the other record's +1.00 difference.
    assert after[Decimal('0.02')].total_value == Decimal('0.20')

    footer = client.get('/api/v1/items/aggregates', headers=auth_headers)
    assert footer.status_code == status.HTTP_200_OK, footer.text
    data = footer.json()
    assert data['value_source'] == 'valuation_layers'
    # 25 x 18.00 + 10 x 0.02 = 450.20, not 450.00 + 10.20.
    assert data['total_value'] == pytest.approx(450.20)
