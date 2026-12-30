"""A price of goods sold by the gram or by the piece multiplies as it was given."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ..conftest import stock_of
from ._scene import API, DOCUMENTS, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


@pytest.fixture
def screws(
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    sales_org: Organization,
    shelf: StorageLocation,
    priced: dict[str, Any],
) -> ProductTemplate:
    template = h.create_template(sales_org, name='Screw 4x40', sku='SCREW-4X40')
    stock_of(async_engine_fixture, db_session, sales_org, template, shelf, '20000')
    return template


class TestAPriceFinerThanACentCountsInFull:
    @pytest.mark.parametrize(
        ('quantity', 'price', 'net'),
        [
            ('2000', '0.025', '50.00'),
            ('2000', '0.004', '8.00'),
            ('1000', '0.0149', '14.90'),
            ('100', '0.125', '12.50'),
            ('5000', '0.013', '65.00'),
        ],
    )
    def test_the_order_its_goods_issue_and_its_invoice_record_agree(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        screws: ProductTemplate,
        quantity: str,
        price: str,
        net: str,
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(screws, quantity, unit_price=price)],
        )

        [line] = order['lines']
        assert (line['unit_price'], line['line_net']) == (price, net)
        assert order['money']['total_net'] == net

        [dispatch] = order['documents']
        issue = client.get(
            f'{DOCUMENTS}/{dispatch["document_id"]}', headers=headers
        ).json()
        assert Decimal(issue['total_net']) == Decimal(net)

        ship(client, headers, order)
        [record] = read(client, headers, order['id'])['invoice_records']
        [billed] = record['record']['lines']
        assert (billed['unit_price_net'], billed['net']) == (price, net)
        assert record['record']['total_net'] == net

    def test_the_base_price_is_taken_as_finely_as_it_is_stored(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        screws: ProductTemplate,
    ) -> None:
        put = client.put(
            f'{API}/prices/base/{screws.id}',
            headers=headers,
            json={'price': '0.013'},
        )
        assert put.status_code == 200, put.text

        order = order_of(client, headers, customer, [stock_line(screws, '5000')])

        [line] = order['lines']
        assert (line['unit_price'], line['line_net']) == ('0.013', '65.00')

    def test_a_discount_is_rounded_with_the_line_and_not_the_price_of_one(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        screws: ProductTemplate,
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(screws, '6', unit_price='9.99', discount_percent='10')],
        )

        [line] = order['lines']
        assert (line['unit_price'], line['line_net']) == ('8.991', '53.95')

    def test_a_whole_cent_price_still_reads_with_two_decimals(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        screws: ProductTemplate,
    ) -> None:
        order = order_of(
            client, headers, customer, [stock_line(screws, '10', unit_price='25')]
        )

        assert order['lines'][0]['unit_price'] == '25.00'
