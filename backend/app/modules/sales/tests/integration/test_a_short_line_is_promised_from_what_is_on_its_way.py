"""A line short of goods is promised from a dated run or delivery, or a run is planned for it.

Only what nobody else was promised is offered, and without production or
purchase orders their choices are not offered at all.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import ProductionOrder
from app.modules.purchase_orders.models import PartnerPricelist

from ..conftest import stock_of
from ._scene import API, order_of, place, read, stock_line
from ._sources import PURCHASES, InDays, confirmed_purchase, planned_run

pytestmark = pytest.mark.integration


def _supply(
    client: TestClient, headers: dict[str, str], product: ProductTemplate
) -> dict[str, Any]:
    response = client.get(
        f'{API}/supply',
        headers=headers,
        params={'product_template_id': str(product.id)},
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _from(source_type: str, source_id: str, quantity: str) -> dict[str, str]:
    return {'source_type': source_type, 'source_id': source_id, 'quantity': quantity}


class TestAShortLineIsPromised:
    def test_the_dated_run_and_delivery_are_offered_with_what_is_free(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        supplier: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        stocked: Item,
        in_days: InDays,
        db_session: Session,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        planned_run(client, headers, syrup, shelf, '9', None)
        _, line = confirmed_purchase(client, headers, supplier, syrup, '25', in_days(5))

        syrup.uom = db_session.scalars(select(Uom).where(Uom.symbol == 'pcs')).one()
        db_session.commit()

        offered = _supply(client, headers, syrup)

        assert offered['available'] == '100.000'
        assert offered['unit'] == 'pcs'
        assert offered['can_plan_run'] is True
        assert [
            (s['source_type'], s['source_id'], s['day'], s['free'])
            for s in offered['sources']
        ] == [
            ('run', run, in_days(3), '40.000'),
            ('purchase', line, in_days(5), '25.000'),
        ]

    def test_a_new_order_takes_part_now_and_promises_the_rest_from_a_run(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        stocked: Item,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))

        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '130', promise=_from('run', run, '30'))],
        )

        line = order['lines'][0]
        assert line['quantity_reserved'] == '100.000'
        assert [
            (p['source_id'], p['quantity'], p['expected_date'])
            for p in line['promises']
        ] == [(run, '30.000', in_days(3))]
        assert _supply(client, headers, syrup)['sources'][0]['free'] == '10.000'

    def test_nobody_is_promised_what_another_order_was_promised(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', promise=_from('run', run, '30'))],
        )

        refused = place(
            client,
            headers,
            customer,
            [stock_line(syrup, '20', promise=_from('run', run, '20'))],
        )

        assert refused.status_code == 400, refused.text
        assert '10' in refused.json()['detail']['message']

    def test_a_line_with_no_source_plans_a_run_linked_to_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '12')])
        line = order['lines'][0]

        planned = client.post(
            f'{API}/orders/{order["id"]}/lines/{line["id"]}/promises',
            headers=headers,
            json={'source_type': 'new_run', 'quantity': '12', 'day': in_days(4)},
        )

        assert planned.status_code == 201, planned.text
        promise = planned.json()['lines'][0]['promises'][0]
        run = db_session.get(ProductionOrder, uuid.UUID(promise['source_id']))
        assert run is not None
        assert run.status == 'DRAFT'
        assert run.planned_qty == 12
        assert run.production_date is not None
        assert run.production_date.isoformat() == in_days(4)
        assert run.output_storage_location_id == shelf.id
        assert run.meta_data['sales'] == {
            'order_id': order['id'],
            'order_line_id': line['id'],
            'number': order['number'],
        }

    def test_an_offer_promises_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))

        offer = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', promise=_from('run', run, '30'))],
            as_offer=True,
        )

        assert offer['lines'][0]['promises'] == []
        assert _supply(client, headers, syrup)['sources'][0]['free'] == '40.000'

    def test_without_production_and_purchase_orders_nothing_is_offered(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        making: None,
        supplier: Partner,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        confirmed_purchase(client, headers, supplier, syrup, '25', in_days(5))
        sales_org.enabled_modules = [
            name
            for name in sales_org.enabled_modules
            if name not in ('maker', 'purchase_orders')
        ]
        db_session.commit()

        offered = _supply(client, headers, syrup)
        order = order_of(client, headers, customer, [stock_line(syrup, '30')])
        promises = (
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}/promises'
        )
        refused = [
            client.post(promises, headers=headers, json=body).status_code
            for body in (
                _from('run', run, '1'),
                {'source_type': 'new_run', 'quantity': '1', 'day': in_days(1)},
            )
        ]

        assert offered['sources'] == []
        assert offered['can_plan_run'] is False
        assert refused == [400, 400]


@pytest.mark.usefixtures('frozen_clock')
class TestAShortLineIsOrderedFromASupplier:
    def test_one_action_drafts_the_order_and_promises_the_line_from_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        making: None,
        customer: Partner,
        supplier: Partner,
        syrup: ProductTemplate,
    ) -> None:
        db_session.add(
            PartnerPricelist(
                organization_id=sales_org.id,
                partner_id=supplier.id,
                product_template_id=syrup.id,
                unit_price=Decimal('4.20'),
                currency='EUR',
                valid_from=date.today(),
            )
        )
        db_session.commit()
        order = order_of(client, headers, customer, [stock_line(syrup, '30')])
        assert order['can_order_from_supplier'] is True
        [line] = order['lines']

        response = client.post(
            f'{API}/orders/{order["id"]}/lines/{line["id"]}/supplier-order',
            headers=headers,
            json={'version': order['version']},
        )

        assert response.status_code == 201, response.text
        [promise] = response.json()['lines'][0]['promises']
        assert (promise['source_type'], promise['quantity']) == ('purchase', '30.000')
        [bought] = client.get(PURCHASES, headers=headers).json()['items']
        assert bought['number'] == promise['source_number']
        assert (bought['status'], bought['partner_id']) == ('DRAFT', str(supplier.id))

        confirmed = client.post(f'{PURCHASES}/{bought["id"]}/confirm', headers=headers)

        assert confirmed.status_code == 200, confirmed.text
        [kept] = read(client, headers, order['id'])['lines'][0]['promises']
        assert kept['quantity'] == '30.000'

        again = client.post(
            f'{API}/orders/{order["id"]}/lines/{line["id"]}/supplier-order',
            headers=headers,
            json={'version': read(client, headers, order['id'])['version']},
        )
        assert again.status_code == 400, again.text

    def test_goods_already_on_the_shelf_are_not_bought(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
    ) -> None:
        part = order_of(client, headers, customer, [stock_line(syrup, '30')])
        whole = order_of(client, headers, customer, [stock_line(syrup, '12')])
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '12')

        def _buy(order: dict[str, Any]) -> Any:
            return client.post(
                f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}/supplier-order',
                headers=headers,
                json={'version': order['version']},
            )

        refused = _buy(whole)
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_NOTHING_SHORT'

        bought = _buy(part)
        assert bought.status_code == 201, bought.text
        [promise] = bought.json()['lines'][0]['promises']
        assert promise['quantity'] == '18.000'
