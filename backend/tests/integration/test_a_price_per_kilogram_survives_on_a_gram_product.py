"""A price per kilogram survives on a product kept in grams.

A record's price and its cost layer are a rate per the card's stock unit.
For a card kept in grams or millilitres that rate is a thousandth of the price
people know: 6.99 a kilogram is 0.00699 a gram. The rate keeps six decimal
places, a thousandth of a grosz or cent per kilogram, so a kilogram bought for
6.99 is valued at 6.99 and reads back as 6.99 a kilogram, not 7.00.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom

pytestmark = pytest.mark.integration

#: 6.99 for a kilogram, per gram.
PER_GRAM = Decimal('0.00699')


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f"'{symbol}' is not in the seeded catalogue"
    return uom


def _gram_card(client: TestClient, headers: dict[str, str], gram: Uom) -> str:
    response = client.post(
        '/api/v1/items/product-templates',
        headers=headers,
        json={'name': 'Curing salt', 'uom_id': str(gram.id)},
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()['id']


def _priced(db: Session, item_id: str) -> tuple[Decimal | None, StockValuationLayer]:
    db.expire_all()
    record = db.get(Item, item_id)
    assert record is not None
    layer = db.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.product_template_id == record.template_id,
            StockValuationLayer.direction == 'IN',
        )
    ).one()
    return record.purchase_price, layer


def test_a_rate_per_gram_keeps_the_grosz_of_its_kilogram(
    client: TestClient,
    db_session: Session,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
) -> None:
    """1000 g at 0.00699 a gram is 6.99, not 7.00."""
    gram = _uom(db_session, 'g')
    _gram_card(client, auth_headers, gram)

    response = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': 'Curing salt',
            'location_id': str(test_storage_location.id),
            'quantity': '1000',
            'uom_id': str(gram.id),
            'purchase_price': str(PER_GRAM),
        },
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    price, layer = _priced(db_session, response.json()['id'])
    assert price == PER_GRAM
    assert layer.unit_cost == PER_GRAM
    assert layer.total_value == Decimal('6.99')


def test_a_kilogram_price_restated_per_gram_keeps_its_grosz(
    client: TestClient,
    db_session: Session,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
) -> None:
    """A kilogram typed at 6.99 onto a card kept in grams is 0.00699 a gram."""
    gram, kg = _uom(db_session, 'g'), _uom(db_session, 'kg')
    _gram_card(client, auth_headers, gram)

    response = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': 'Curing salt',
            'location_id': str(test_storage_location.id),
            'quantity': '1',
            'uom_id': str(kg.id),
            'unit_confirmed_over_template': True,
            'purchase_price': '6.99',
        },
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    price, layer = _priced(db_session, response.json()['id'])
    assert price == PER_GRAM
    assert layer.unit_cost == PER_GRAM
    assert layer.total_value == Decimal('6.99')
