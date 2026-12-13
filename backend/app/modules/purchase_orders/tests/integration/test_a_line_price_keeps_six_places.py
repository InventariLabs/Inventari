"""A document or order line keeps the six places a cost layer keeps.

A product kept in grams or millilitres is priced per gram on a receipt: a
20 g bag for 2.50 is 0.125 a gram, a 500 ml bottle for 9.99 is 0.01998 a
millilitre. The line keeps the same six places a record's price and a cost
layer keep, so the price passes from the order to the receipt to the layer
unchanged, and a price with more than six places is refused.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.contracts import PurchaseOrderLineInput, ReceiptLineFromPODTO
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.stock_valuation_layer import StockValuationLayer
from app.modules.purchase_orders.models import PurchaseOrderLine
from app.modules.warehouse.partner_settlement import PartnerSettlementLine

pytestmark = pytest.mark.integration

ORDERS_URL = '/api/v1/purchase-orders'
DOCUMENTS_URL = '/api/v1/warehouse/documents'

#: Seven places: one more than a record's price and a cost layer keep.
SEVEN_PLACES = '0.0199801'


def _receipt(
    location_id: Any, template_id: Any, price: str, quantity: str = '200'
) -> dict[str, Any]:
    return {
        'type': 'IN',
        'target_location_id': str(location_id),
        'lines': [
            {
                'product_template_id': str(template_id),
                'expected_quantity': quantity,
                'unit_price': price,
            }
        ],
    }


def _order(template_id: Any, price: str) -> dict[str, Any]:
    return {
        'lines': [
            {
                'product_template_id': str(template_id),
                'quantity_ordered': '1',
                'unit_price': price,
            }
        ]
    }


def _names_the_price(response: Any) -> bool:
    return any('unit_price' in error['loc'] for error in response.json()['detail'])


def test_a_receipt_line_keeps_a_price_per_gram(
    client: TestClient,
    po_auth_headers: dict[str, str],
    db_session: Session,
    po_org: Organization,
    po_location: Any,
    po_partner: Any,
    h: ModuleTestHelper,
) -> None:
    """200 g of allspice at 0.125 a gram is worth 25.00, not 26.00."""
    card = h.create_template(po_org, name='Allspice', uom_id=h.get_uom('g').id)
    payload = _receipt(po_location.id, card.id, '0.125')
    payload['partner_id'] = str(po_partner.id)

    created = client.post(DOCUMENTS_URL, headers=po_auth_headers, json=payload)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    document = created.json()
    assert Decimal(document['lines'][0]['unit_price']) == Decimal('0.125')

    document_id = document['id']
    confirmed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/confirm', headers=po_auth_headers
    )
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    completed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/complete',
        headers=po_auth_headers,
        json={'complete_as_planned': True},
    )
    assert completed.status_code == status.HTTP_200_OK, completed.text

    line = completed.json()['lines'][0]
    assert Decimal(line['line_value']) == Decimal('25.00')
    layer = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.document_line_id == line['id']
        )
    ).one()
    assert layer.unit_cost == Decimal('0.125')
    assert layer.total_value == Decimal('25.00')
    record = db_session.get(Item, line['item_id'])
    assert record is not None
    assert record.purchase_price == Decimal('0.125')


def test_a_receipt_of_millilitres_books_every_amount_from_the_full_price(
    client: TestClient,
    po_auth_headers: dict[str, str],
    db_session: Session,
    po_org: Organization,
    po_location: Any,
    po_partner: Any,
    h: ModuleTestHelper,
) -> None:
    """6000 ml at 0.01998 a millilitre is 119.88 net, not 120.00."""
    card = h.create_template(po_org, name='Rapeseed oil', uom_id=h.get_uom('ml').id)
    payload = _receipt(po_location.id, card.id, '0.01998', quantity='6000')
    payload['partner_id'] = str(po_partner.id)
    payload['lines'][0]['tax_rate'] = '23'

    created = client.post(DOCUMENTS_URL, headers=po_auth_headers, json=payload)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    document_id = created.json()['id']
    confirmed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/confirm', headers=po_auth_headers
    )
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    completed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/complete',
        headers=po_auth_headers,
        json={'complete_as_planned': True},
    )
    assert completed.status_code == status.HTTP_200_OK, completed.text

    document = completed.json()
    assert (
        Decimal(document['total_net']),
        Decimal(document['total_tax']),
        Decimal(document['total_gross']),
    ) == (Decimal('119.88'), Decimal('27.57'), Decimal('147.45'))
    line = document['lines'][0]
    assert (
        Decimal(line['line_value']),
        Decimal(line['line_tax']),
        Decimal(line['line_gross']),
    ) == (Decimal('119.88'), Decimal('27.57'), Decimal('147.45'))

    layer = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.document_line_id == line['id']
        )
    ).one()
    assert layer.unit_cost == Decimal('0.01998')
    assert layer.total_value == Decimal('119.88')
    record = db_session.get(Item, line['item_id'])
    assert record is not None
    assert record.purchase_price == Decimal('0.01998')


def test_an_order_line_keeps_a_price_per_millilitre(
    client: TestClient,
    po_auth_headers: dict[str, str],
    db_session: Session,
    po_template: Any,
) -> None:
    """A 500 ml bottle for 9.99 is 0.01998 a millilitre."""
    created = client.post(
        ORDERS_URL,
        headers=po_auth_headers,
        json=_order(po_template.id, '0.01998'),
    )

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert Decimal(created.json()['lines'][0]['unit_price']) == Decimal('0.01998')
    line = db_session.scalars(select(PurchaseOrderLine)).one()
    assert line.unit_price == Decimal('0.01998')


def test_a_receipt_from_an_order_carries_the_price_digit_for_digit(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_location: Any,
    po_partner: Any,
    po_template: Any,
) -> None:
    order = client.post(
        ORDERS_URL,
        headers=po_auth_headers,
        json={'partner_id': str(po_partner.id), **_order(po_template.id, '0.01998')},
    )
    assert order.status_code == status.HTTP_201_CREATED, order.text
    order_url = f'{ORDERS_URL}/{order.json()["id"]}'
    confirmed = client.post(f'{order_url}/confirm', headers=po_auth_headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text

    receipt = client.post(
        f'{order_url}/create-receipt',
        headers=po_auth_headers,
        json={'target_location_id': str(po_location.id)},
    )

    assert receipt.status_code == status.HTTP_201_CREATED, receipt.text
    assert Decimal(receipt.json()['lines'][0]['unit_price']) == Decimal('0.01998')


def test_a_kilogram_bought_for_6_99_reaches_the_shelf_at_6_99(
    client: TestClient,
    po_auth_headers: dict[str, str],
    db_session: Session,
    po_org: Organization,
    po_location: Any,
    po_partner: Any,
    h: ModuleTestHelper,
) -> None:
    """The price a product's record pre-fills keeps its 0.00699 a gram.

    A line taking two places refuses the product's raw 6.99-a-kilogram rate,
    and the buyer's rounded 0.01 a gram values the shelf at 10.00.
    """
    gram = h.get_uom('g')
    card = h.create_template(po_org, name='Sea salt', uom_id=gram.id)
    order = client.post(
        ORDERS_URL,
        headers=po_auth_headers,
        json={
            'partner_id': str(po_partner.id),
            'lines': [
                {
                    'product_template_id': str(card.id),
                    'quantity_ordered': '1000',
                    'unit_price': '0.00699',
                    'uom_id': str(gram.id),
                }
            ],
        },
    )
    assert order.status_code == status.HTTP_201_CREATED, order.text
    assert Decimal(order.json()['lines'][0]['unit_price']) == Decimal('0.00699')
    line = db_session.scalars(select(PurchaseOrderLine)).one()
    assert line.unit_price == Decimal('0.00699')

    order_url = f'{ORDERS_URL}/{order.json()["id"]}'
    confirmed = client.post(f'{order_url}/confirm', headers=po_auth_headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    receipt = client.post(
        f'{order_url}/create-receipt',
        headers=po_auth_headers,
        json={'target_location_id': str(po_location.id)},
    )
    assert receipt.status_code == status.HTTP_201_CREATED, receipt.text
    assert Decimal(receipt.json()['lines'][0]['unit_price']) == Decimal('0.00699')

    document_id = receipt.json()['id']
    confirmed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/confirm', headers=po_auth_headers
    )
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    completed = client.patch(
        f'{DOCUMENTS_URL}/{document_id}/complete',
        headers=po_auth_headers,
        json={'complete_as_planned': True},
    )
    assert completed.status_code == status.HTTP_200_OK, completed.text

    line = completed.json()['lines'][0]
    assert Decimal(line['line_value']) == Decimal('6.99')
    layer = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.document_line_id == line['id']
        )
    ).one()
    assert layer.unit_cost == Decimal('0.00699')
    assert layer.total_value == Decimal('6.99')
    record = db_session.get(Item, line['item_id'])
    assert record is not None
    assert record.purchase_price == Decimal('0.00699')


def test_a_seven_place_price_is_refused_on_both_lines(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_location: Any,
    po_template: Any,
) -> None:
    receipt = client.post(
        DOCUMENTS_URL,
        headers=po_auth_headers,
        json=_receipt(po_location.id, po_template.id, SEVEN_PLACES),
    )
    order = client.post(
        ORDERS_URL,
        headers=po_auth_headers,
        json=_order(po_template.id, SEVEN_PLACES),
    )

    assert receipt.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, receipt.text
    assert _names_the_price(receipt), receipt.text
    assert order.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, order.text
    assert _names_the_price(order), order.text


def test_the_module_contracts_take_the_same_six_places() -> None:
    """Another module writes these lines through its own input, not the API."""
    price = Decimal('0.01998')

    order_line = PurchaseOrderLineInput(
        name='Oil', quantity_ordered=Decimal('1'), unit_price=price
    )
    receipt_line = ReceiptLineFromPODTO(
        name='Oil', quantity=Decimal('1'), unit_price=price
    )
    settlement_line = PartnerSettlementLine(
        product_template_id=uuid.uuid4(),
        sold_quantity=Decimal('1'),
        unit_price=price,
    )

    assert order_line.unit_price == price
    assert receipt_line.unit_price == price
    assert settlement_line.unit_price == price
