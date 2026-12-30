"""A confirmed order is edited and ended through its WZ; what has shipped stays put."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, DOCUMENTS, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


def _patch_line(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], **body: Any
) -> Any:
    return client.patch(
        f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
        headers=headers,
        json={'version': order['version'], **body},
    )


class TestAConfirmedOrderIsChangedThroughTheWarehouseDoor:
    def test_lowering_a_quantity_releases_the_goods_and_raising_it_holds_more(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '30')])
        lowered = _patch_line(client, headers, order, quantity='10')
        assert lowered.status_code == 200, lowered.text
        body = lowered.json()
        assert body['lines'][0]['quantity'] == '10.000'
        assert body['lines'][0]['quantity_reserved'] == '10.000'
        assert body['lines'][0]['line_net'] == '115.00'
        raised = _patch_line(client, headers, body, quantity='45')
        assert raised.status_code == 200, raised.text
        assert raised.json()['lines'][0]['quantity_reserved'] == '45.000'
        held = Decimal(0)
        for entry in raised.json()['documents']:
            document = client.get(
                f'{DOCUMENTS}/{entry["document_id"]}', headers=headers
            ).json()
            if document['status'] != 'CANCELLED':
                held += sum(
                    Decimal(ln['expected_quantity']) for ln in document['lines']
                )
        assert held == 45

    def test_lowering_a_quantity_and_changing_the_price_changes_both_on_the_wz(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '30')])
        changed = _patch_line(client, headers, order, quantity='20', unit_price='20')
        assert changed.status_code == 200, changed.text
        body = changed.json()
        line = body['lines'][0]
        assert line['quantity'] == '20.000'
        assert line['unit_price'] == '20.00'
        assert line['line_net'] == '400.00'
        document = client.get(
            f'{DOCUMENTS}/{order["documents"][0]["document_id"]}', headers=headers
        ).json()
        assert [
            (Decimal(wz_line['expected_quantity']), Decimal(wz_line['unit_price']))
            for wz_line in document['lines']
        ] == [(Decimal('20.000'), Decimal('20.000000'))]

    def test_a_save_made_on_an_older_copy_is_refused_with_a_conflict(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '30')])
        assert _patch_line(client, headers, order, quantity='20').status_code == 200
        stale = _patch_line(client, headers, order, quantity='25')
        assert stale.status_code == 409, stale.text
        assert stale.json()['detail']['code'] == 'SALES_ORDER_STALE'
        assert read(client, headers, order['id'])['lines'][0]['quantity'] == '20.000'

    def test_an_edit_changes_only_what_it_sends(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', discount_percent='7')],
            customer_reference='PO-77',
            note='Leave at the back door',
            delivery_address='Kawowa 1, Kraków',
        )
        saved = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': order['version'], 'note': 'Ring first'},
        )
        assert saved.status_code == 200, saved.text
        body = saved.json()
        assert body['note'] == 'Ring first'
        assert body['customer_reference'] == 'PO-77'
        assert body['delivery_address'] == 'Kawowa 1, Kraków'
        assert body['lines'][0]['unit_price'] == '10.695'
        assert body['documents'] == order['documents']

    def test_saving_the_same_customer_copies_nothing_again(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '3')],
            delivery_address='A typed address',
            payment_terms_days=45,
        )
        saved = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': order['version'], 'partner_id': str(customer.id)},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()['delivery_address'] == 'A typed address'
        assert saved.json()['payment_terms_days'] == 45

    def test_what_has_shipped_keeps_its_price_and_its_quantity(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order, quantity='6')
        order = read(client, headers, order['id'])
        repriced = _patch_line(client, headers, order, unit_price='20')
        assert repriced.status_code == 400, repriced.text
        assert repriced.json()['detail']['code'] == 'SALES_LINE_SHIPPED'
        below = _patch_line(client, headers, order, quantity='4')
        assert below.status_code == 400, below.text
        above = _patch_line(client, headers, order, quantity='12')
        assert above.status_code == 200, above.text
        assert above.json()['lines'][0]['quantity_shipped'] == '6.000'

    def test_cancelling_the_order_cancels_its_wz_and_frees_the_shelf(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '90')])
        cancelled = client.post(
            f'{API}/orders/{order["id"]}/cancel',
            headers=headers,
            json={'reason': 'Customer rang'},
        )
        assert cancelled.status_code == 200, cancelled.text
        body = cancelled.json()
        assert body['status'] == 'CANCELLED'
        assert [d['state'] for d in body['documents']] == ['cancelled']
        again = order_of(client, headers, customer, [stock_line(syrup, '90')])
        assert again['lines'][0]['reserve_state'] == 'full'

    def test_a_line_the_warehouse_is_picking_cannot_be_lowered_and_says_why(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        started = client.post(
            '/api/v1/warehouse/picking/start',
            headers=headers,
            json={'document_ids': [order['documents'][0]['document_id']]},
        )
        assert started.status_code == 201, started.text
        refused = _patch_line(client, headers, order, quantity='5')
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_LINE_IN_WAREHOUSE'
        assert 'picking' in refused.json()['detail']['message']
        assert read(client, headers, order['id'])['lines'][0]['quantity'] == '10.000'
