"""What a module may ask on one customer's behalf: the offer, a basket, sending and reading."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.module_sdk import EntityNotFoundError, ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.sales.sales_api import sales_api
from app.modules.sales.schemas import Basket, CustomerOffer, OrderLineInput

from ._customer_door import call, lines_of, orders_of, submit
from ._scene import API, order_of, read, stock_line

pytestmark = pytest.mark.integration


@pytest.fixture
def jam(h: ModuleTestHelper, sales_org: Organization) -> ProductTemplate:
    return h.create_template(
        sales_org, name='Cherry jam', sku='JAM-1', barcode='5901234123464'
    )


@pytest.fixture
def jar(h: ModuleTestHelper, sales_org: Organization) -> ProductTemplate:
    return h.create_template(
        sales_org, name='Empty jar', sku='JAR-1', barcode='5901234123471'
    )


@pytest.fixture
def other_customer(
    h: ModuleTestHelper, sales_org: Organization, sales_user: User
) -> Partner:
    return h.create_partner(sales_org, sales_user, name='Deli Corner', type='CUSTOMER')


def _cheaper_from_twelve(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    product: ProductTemplate,
) -> None:
    """The customer's list takes 10% off the base price, and more from 12 pieces."""
    made = client.post(
        f'{API}/price-lists',
        headers=headers,
        json={'name': 'Cafes', 'rule_percent': '-10'},
    )
    assert made.status_code == 201, made.text
    row = client.post(
        f'{API}/price-lists/{made.json()["id"]}/rows',
        headers=headers,
        json={
            'product_template_id': str(product.id),
            'min_quantity': '12',
            'price': '9.00',
        },
    )
    assert row.status_code == 201, row.text
    terms = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': made.json()['id']},
    )
    assert terms.status_code == 200, terms.text


def _offer(engine: AsyncEngine, org: Organization, customer: Partner) -> CustomerOffer:
    async def _go(session: AsyncSession) -> CustomerOffer:
        return await sales_api.customer_offer_async(session, org.id, customer.id)

    return call(engine, _go)


def _basket(
    engine: AsyncEngine,
    org: Organization,
    customer: Partner,
    *wanted: tuple[Any, str],
) -> Basket:
    async def _go(session: AsyncSession) -> Basket:
        return await sales_api.price_basket_async(
            session, org.id, customer.id, lines_of(*wanted)
        )

    return call(engine, _go)


class TestTheOfferIsTheCustomersOwn:
    def test_it_lists_what_has_a_price_for_this_customer_at_that_price(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        other_customer: Partner,
        syrup: ProductTemplate,
        jam: ProductTemplate,
        jar: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        _cheaper_from_twelve(client, headers, customer, syrup)
        own = client.put(
            f'{API}/prices/customers/{customer.id}/{jam.id}',
            headers=headers,
            json={'price': '7.25'},
        )
        assert own.status_code == 200, own.text

        offer = _offer(async_engine_fixture, sales_org, customer)
        theirs = _offer(async_engine_fixture, sales_org, other_customer)

        by_name = {p.name: p for p in offer.products}
        assert sorted(by_name) == ['Cherry jam', 'Raspberry syrup']
        assert [p.name for p in theirs.products] == ['Raspberry syrup']
        syrup_offer = by_name['Raspberry syrup'].model_dump(mode='json')
        assert syrup_offer['net_price'] == '10.35'
        assert syrup_offer['gross_price'] == '10.35'
        assert syrup_offer['breaks'] == [
            {'min_quantity': '12.000', 'net_price': '9.00', 'gross_price': '9.00'}
        ]
        assert syrup_offer['free_quantity'] == '100.000'
        assert by_name['Cherry jam'].model_dump(mode='json')['net_price'] == '7.25'
        assert by_name['Cherry jam'].free_quantity == 0
        assert theirs.products[0].model_dump(mode='json')['net_price'] == '11.50'

    def test_free_stock_leaves_out_what_an_order_holds(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order_of(client, headers, customer, [stock_line(syrup, '30')])

        offer = _offer(async_engine_fixture, sales_org, customer)

        assert offer.products[0].free_quantity == 70

    def test_a_price_that_starts_at_a_quantity_says_from_which(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        jam: ProductTemplate,
        shelf: StorageLocation,
        trading: dict[str, Any],
    ) -> None:
        made = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Bulk'}
        ).json()
        client.post(
            f'{API}/price-lists/{made["id"]}/rows',
            headers=headers,
            json={
                'product_template_id': str(jam.id),
                'min_quantity': '6',
                'price': '5.00',
            },
        )
        client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': made['id']},
        )

        offer = _offer(async_engine_fixture, sales_org, customer)

        jam_offer = {p.name: p for p in offer.products}['Cherry jam']
        assert jam_offer.min_quantity == 6
        assert jam_offer.breaks == []


class TestABasketIsPricedAsTheOrderWillBe:
    def test_a_line_across_a_break_has_one_value_on_all_three(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        _cheaper_from_twelve(client, headers, customer, syrup)

        basket = _basket(
            async_engine_fixture, sales_org, customer, (syrup, '13')
        ).model_dump(mode='json')
        written = submit(async_engine_fixture, sales_org, customer, (syrup, '13'))
        waiting = read(client, headers, str(written.id))
        confirmed = client.post(
            f'{API}/orders/{written.id}/confirm', headers=headers, json={}
        ).json()

        assert basket['lines'][0]['unit_price'] == '9.00'
        assert basket['total_net'] == '117.00'
        assert basket['total_gross'] == waiting['money']['total_gross']
        assert basket['total_gross'] == confirmed['money']['total_gross']
        assert basket['lines'][0]['gross'] == confirmed['lines'][0]['line_gross']

    def test_a_typed_price_is_not_read(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        async def _go(session: AsyncSession) -> Basket:
            return await sales_api.price_basket_async(
                session,
                sales_org.id,
                customer.id,
                [
                    OrderLineInput(
                        product_template_id=syrup.id, quantity='2', unit_price='0.01'
                    )
                ],
            )

        assert call(async_engine_fixture, _go).total_net == 23

    def test_a_product_without_a_price_is_refused(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        jar: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        with pytest.raises(ServiceRejectionError) as refused:
            _basket(async_engine_fixture, sales_org, customer, (jar, '1'))
        assert refused.value.key == 'sales_price_missing'

    def test_an_order_in_the_lists_currency_waits_for_a_rate(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        made = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Dollar', 'currency': 'USD'},
        ).json()
        client.post(
            f'{API}/price-lists/{made["id"]}/rows',
            headers=headers,
            json={'product_template_id': str(syrup.id), 'price': '14.00'},
        )
        client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': made['id']},
        )

        written = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))
        early = client.post(
            f'{API}/orders/{written.id}/confirm', headers=headers, json={}
        )

        waiting = read(client, headers, str(written.id))
        assert (waiting['currency'], waiting['exchange_rate']) == ('USD', None)
        assert early.json()['detail']['code'] == 'SALES_CURRENCY_RATE_REQUIRED'
        rated = client.patch(
            f'{API}/orders/{written.id}',
            headers=headers,
            json={'version': waiting['version'], 'exchange_rate': '0.9'},
        )
        assert rated.status_code == 200, rated.text
        confirmed = client.post(
            f'{API}/orders/{written.id}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text


class TestSendingAndReadingBack:
    def test_one_key_sent_twice_writes_one_order(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        other_customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        engine = async_engine_fixture
        first = submit(engine, sales_org, customer, (syrup, '2'), key='form-1')
        again = submit(engine, sales_org, customer, (syrup, '2'), key='form-1')
        theirs = submit(engine, sales_org, other_customer, (syrup, '2'), key='form-1')

        assert again.id == first.id
        assert theirs.id != first.id
        assert len(orders_of(engine, sales_org, customer.id)) == 1

    def test_one_key_with_changed_contents_is_refused(
        self,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        engine = async_engine_fixture
        first = submit(engine, sales_org, customer, (syrup, '2'), key='form-1')
        with pytest.raises(ServiceRejectionError) as refused:
            submit(engine, sales_org, customer, (syrup, '3'), key='form-1')

        assert refused.value.key == 'sales_order_key_changed'
        assert refused.value.status_code == 409
        assert [o.id for o in orders_of(engine, sales_org, customer.id)] == [first.id]

    def test_a_waiting_order_withdraws_and_a_confirmed_one_refuses_to(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        other_customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        engine = async_engine_fixture
        waiting = submit(engine, sales_org, customer, (syrup, '2'))
        confirmed = submit(engine, sales_org, customer, (syrup, '3'))
        client.post(f'{API}/orders/{confirmed.id}/confirm', headers=headers, json={})

        def withdraw(order_id: Any, partner: Partner) -> None:
            async def _go(session: AsyncSession) -> None:
                await sales_api.withdraw_order_async(
                    session, sales_org.id, order_id, partner_id=partner.id
                )

            call(engine, _go)

        with pytest.raises(EntityNotFoundError):
            withdraw(waiting.id, other_customer)
        with pytest.raises(ServiceRejectionError) as refused:
            withdraw(confirmed.id, customer)
        assert refused.value.key == 'sales_state_forbids'
        withdraw(waiting.id, customer)
        states = {o.id: o.state for o in orders_of(engine, sales_org, customer.id)}
        assert states == {waiting.id: 'withdrawn', confirmed.id: 'confirmed'}

    def test_the_customer_reads_states_values_and_no_internal_field(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        engine = async_engine_fixture
        written = submit(
            engine, sales_org, customer, (syrup, '2'), note='Before nine, please'
        )
        waiting = read(client, headers, str(written.id))
        noted = client.patch(
            f'{API}/orders/{written.id}',
            headers=headers,
            json={'version': waiting['version'], 'note': 'Slow payer'},
        )
        assert noted.status_code == 200, noted.text
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)

        orders = orders_of(engine, sales_org, customer.id)

        assert [o.id for o in orders] == [written.id], offer['number']
        answer = orders[0].model_dump(mode='json')
        assert set(answer) == {
            'id',
            'number',
            'state',
            'sent_at',
            'currency',
            'total_gross',
            'asked_total_gross',
            'wanted_date',
            'promised_date',
            'confirmed_at',
            'ended_at',
            'shipped_on',
            'payment_state',
            'paid',
            'owed_now',
            'balance_to_return',
            'due_on',
            'overpaid',
            'customer_reference',
            'note',
            'reason',
            'lines',
            'packing_lists',
        }
        assert set(answer['lines'][0]) == {
            'product_template_id',
            'name',
            'quantity',
            'asked_quantity',
            'unit_price',
            'line_gross',
            'expected_on',
        }
        assert answer['state'] == 'waiting'
        assert answer['note'] == 'Before nine, please'
        assert answer['total_gross'] == '23.00'

    def test_as_last_time_reads_the_last_confirmed_order_only(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        engine = async_engine_fixture
        confirmed = submit(
            engine,
            sales_org,
            customer,
            (syrup, '4'),
            note='Before nine, please',
        )
        client.post(f'{API}/orders/{confirmed.id}/confirm', headers=headers, json={})
        submit(engine, sales_org, customer, (syrup, '9'))

        async def _go(session: AsyncSession) -> list[Any]:
            return await sales_api.last_confirmed_lines_async(
                session, sales_org.id, customer.id
            )

        assert [
            (line.name, line.quantity, line.note) for line in call(engine, _go)
        ] == [('Raspberry syrup', 4, 'Before nine, please')]

        async def _nobody(session: AsyncSession) -> list[Any]:
            return await sales_api.last_confirmed_lines_async(
                session, sales_org.id, uuid4()
            )

        assert call(engine, _nobody) == []
