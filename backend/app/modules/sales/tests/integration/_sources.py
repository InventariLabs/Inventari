"""What the promise tests share: a maker's run and a purchase order, over the API."""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.maker.models import BoMLine, MakerRecipe
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)
from tests.integration._shelf import post_on_shelf

#: The ISO date so many days after today; the ``in_days`` fixture.
InDays = Callable[[int], str]

RUNS = '/api/v1/maker/production/orders'
PURCHASES = '/api/v1/purchase-orders'


def a_recipe_for(
    h: ModuleTestHelper,
    org: Organization,
    client: TestClient,
    headers: dict[str, str],
    product: ProductTemplate,
    shelf: StorageLocation,
) -> None:
    """One sugar per bottle, with plenty of sugar on the shelf."""
    sugar = h.create_template(org, name='Sugar', sku='SUG-1', barcode='5900000000017')
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=product.id,
        name='Syrup',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    h.db.add(recipe)
    h.db.commit()
    h.db.add(
        BoMLine(
            organization_id=org.id,
            recipe_id=recipe.id,
            parent_template_id=product.id,
            child_template_id=sugar.id,
            qty_per_batch=Decimal('1'),
            unit='pcs',
        )
    )
    h.db.commit()
    post_on_shelf(client, headers, sugar, shelf.id, 1000, purchase_price='1.00')


def planned_run(
    client: TestClient,
    headers: dict[str, str],
    product: ProductTemplate,
    shelf: StorageLocation,
    quantity: str,
    day: str | None,
) -> str:
    response = client.post(
        RUNS,
        headers=headers,
        json={
            'output_template_id': str(product.id),
            'planned_qty': quantity,
            'output_location_id': str(shelf.id),
            'production_date': day,
            'confirm_shortage': True,
        },
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


def finish_run(
    client: TestClient, headers: dict[str, str], run_id: str, made: str
) -> None:
    response = client.post(
        f'{RUNS}/{run_id}/complete', headers=headers, json={'actual_qty': made}
    )
    assert response.status_code == 200, response.text


def confirmed_purchase(
    client: TestClient,
    headers: dict[str, str],
    supplier: Partner,
    product: ProductTemplate,
    quantity: str,
    day: str | None,
) -> tuple[str, str]:
    """``(order id, line id)`` of a confirmed purchase order."""
    created = client.post(
        PURCHASES,
        headers=headers,
        json={
            'partner_id': str(supplier.id),
            'scheduled_date': day,
            'lines': [
                {
                    'product_template_id': str(product.id),
                    'quantity_ordered': quantity,
                    'unit_price': '2.00',
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    order_id = created.json()['id']
    confirmed = client.post(f'{PURCHASES}/{order_id}/confirm', headers=headers)
    assert confirmed.status_code == 200, confirmed.text
    return str(order_id), str(confirmed.json()['lines'][0]['id'])


def receive(
    client: TestClient,
    headers: dict[str, str],
    supplier: Partner,
    product: ProductTemplate,
    shelf: StorageLocation,
    line_id: str,
    ordered: str,
    arrived: str,
) -> None:
    """A receipt of the purchase line, completed with what really arrived."""
    document: dict[str, Any] = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(supplier.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(product.id),
                    'name': product.name,
                    'expected_quantity': ordered,
                    'source_po_line_id': line_id,
                }
            ],
        },
    )
    confirmed = confirm_document(client, headers, document['id'])
    line: dict[str, Any] = {
        'line_id': confirmed['lines'][0]['id'],
        'done_quantity': arrived,
    }
    if Decimal(arrived) < Decimal(ordered):
        line['discrepancy_code'] = 'SHORTAGE'
    complete_document(client, headers, document['id'], {'lines': [line]})
