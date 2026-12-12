"""What the sales tests share: placing an order and shipping its WZ the way a person does."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate

API = '/api/v1/sales'
DOCUMENTS = '/api/v1/warehouse/documents'


def stock_line(
    product: ProductTemplate, quantity: str = '30', **extra: Any
) -> dict[str, Any]:
    return {
        'product_template_id': str(product.id),
        'quantity': quantity,
        'tax_rate': '23',
        **extra,
    }


def place(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    lines: list[dict[str, Any]],
    **extra: Any,
) -> Any:
    """POST an order; the response as it came, so a test may assert a refusal."""
    return client.post(
        f'{API}/orders',
        headers=headers,
        json={'partner_id': str(customer.id), 'lines': lines, **extra},
    )


def order_of(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    lines: list[dict[str, Any]],
    **extra: Any,
) -> dict[str, Any]:
    response = place(client, headers, customer, lines, **extra)
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def read(client: TestClient, headers: dict[str, str], order_id: str) -> dict[str, Any]:
    response = client.get(f'{API}/orders/{order_id}', headers=headers)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def ship(
    client: TestClient,
    headers: dict[str, str],
    order: dict[str, Any],
    quantity: str | None = None,
) -> None:
    """Complete the order's open WZ: in full, or with *quantity* on its one line."""
    open_documents = [d for d in order['documents'] if d['state'] == 'reserved']
    assert len(open_documents) == 1, order['documents']
    document_id = open_documents[0]['document_id']
    if quantity is None:
        body: dict[str, Any] = {'complete_as_planned': True}
    else:
        document = client.get(f'{DOCUMENTS}/{document_id}', headers=headers).json()
        body = {
            'lines': [
                {
                    'line_id': document['lines'][0]['id'],
                    'done_quantity': quantity,
                    'discrepancy_code': 'SHORTAGE',
                }
            ]
        }
    response = client.patch(
        f'{DOCUMENTS}/{document_id}/complete', headers=headers, json=body
    )
    assert response.status_code == 200, response.text
