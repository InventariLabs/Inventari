"""A link opens one customer of one organization, at that customer's prices."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link.models import OrderLink
from app.modules.order_link.tests.conftest import API, PUBLIC, issue

from ._page import bearer, code_of, read, send, sent, wanted

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

SALES = '/api/v1/sales'


@pytest.fixture
def deli(h: ModuleTestHelper, sales_org: Organization, sales_user: User) -> Partner:
    return h.create_partner(
        sales_org,
        sales_user,
        name='Corner Deli',
        type='CUSTOMER',
        email='deli@example.com',
    )


def _products(client: TestClient, token: str) -> dict[str, dict[str, Any]]:
    return {p['name']: p for p in read(client, token)['content']['products']}


class TestEachLinkShowsItsOwnPrices:
    def test_two_customers_read_their_own_price_and_breaks_of_one_product(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        deli: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        other = issue(client, headers, deli)
        only_cafe = h.create_template(sales_org, name='Ginger syrup', sku='GIN-1')
        h.create_template(sales_org, name='Empty jar', sku='JAR-1')
        listed = client.post(
            f'{SALES}/price-lists', headers=headers, json={'name': 'Cafés'}
        ).json()
        for minimum, price in (('1', '10.00'), ('12', '9.00')):
            row = client.post(
                f'{SALES}/price-lists/{listed["id"]}/rows',
                headers=headers,
                json={
                    'product_template_id': str(syrup.id),
                    'min_quantity': minimum,
                    'price': price,
                },
            )
            assert row.status_code in (200, 201), row.text
        terms = client.put(
            f'{SALES}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': listed['id']},
        )
        assert terms.status_code == 200, terms.text
        own = client.put(
            f'{SALES}/prices/customers/{customer.id}/{only_cafe.id}',
            headers=headers,
            json={'price': '21.50'},
        )
        assert own.status_code in (200, 201), own.text

        cafe, shop = _products(client, token), _products(client, other)

        assert cafe['Raspberry syrup']['net_price'] == '10.00'
        assert cafe['Raspberry syrup']['gross_price'] == '10.00'
        assert cafe['Raspberry syrup']['breaks'] == [
            {'min_quantity': '12.000', 'net_price': '9.00', 'gross_price': '9.00'}
        ]
        assert shop['Raspberry syrup']['net_price'] == '11.50'
        assert shop['Raspberry syrup']['gross_price'] == '11.50'
        assert shop['Raspberry syrup']['breaks'] == []
        assert set(cafe) == {'Raspberry syrup', 'Ginger syrup'}
        # Priced for the café alone, and the jar has no selling price at all.
        assert set(shop) == {'Raspberry syrup'}

    def test_the_offer_and_the_basket_show_gross_beside_net_at_a_vat_rate(
        self,
        client: TestClient,
        headers: dict[str, str],
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        profile = client.put(
            '/api/v1/warehouse/profile',
            headers=headers,
            json={'tax_handling': 'PER_LINE_RATE'},
        )
        assert profile.status_code == 200, profile.text
        rate = client.post(
            '/api/v1/warehouse/tax-rates',
            headers=headers,
            json={'name': 'Reduced', 'rate': '5.00'},
        )
        assert rate.status_code == 201, rate.text
        named = client.put(
            f'/api/v1/warehouse/tax-rates/products/{syrup.id}',
            headers=headers,
            json={'tax_rate_id': rate.json()['id']},
        )
        assert named.status_code == 200, named.text
        listed = client.post(
            f'{SALES}/price-lists', headers=headers, json={'name': 'Cafés'}
        )
        assert listed.status_code == 201, listed.text
        for minimum, price in (('1', '90.00'), ('12', '85.00')):
            row = client.post(
                f'{SALES}/price-lists/{listed.json()["id"]}/rows',
                headers=headers,
                json={
                    'product_template_id': str(syrup.id),
                    'min_quantity': minimum,
                    'price': price,
                },
            )
            assert row.status_code in (200, 201), row.text
        terms = client.put(
            f'{SALES}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': listed.json()['id']},
        )
        assert terms.status_code == 200, terms.text

        product = _products(client, token)['Raspberry syrup']
        assert (product['net_price'], product['gross_price']) == ('90.00', '94.50')
        assert product['breaks'] == [
            {
                'min_quantity': '12.000',
                'net_price': '85.00',
                'gross_price': '89.25',
            }
        ]

        response = client.post(
            f'{PUBLIC}/basket',
            headers=bearer(token),
            json={'lines': wanted((syrup, '2'))},
        )
        assert response.status_code == 200, response.text
        basket = response.json()
        line = basket['lines'][0]
        assert line['unit_price'] == '90.00'
        assert (line['net'], line['gross']) == ('180.00', '189.00')
        assert (basket['total_net'], basket['total_tax'], basket['total_gross']) == (
            '180.00',
            '9.00',
            '189.00',
        )
        assert line['gross'] == basket['total_gross']

    def test_an_untaxed_profile_keeps_the_offer_and_basket_without_tax(
        self,
        client: TestClient,
        headers: dict[str, str],
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        profile = client.put(
            '/api/v1/warehouse/profile',
            headers=headers,
            json={'tax_handling': 'NONE'},
        )
        assert profile.status_code == 200, profile.text
        rate = client.post(
            '/api/v1/warehouse/tax-rates',
            headers=headers,
            json={'name': 'Reduced', 'rate': '5.00'},
        )
        assert rate.status_code == 201, rate.text
        named = client.put(
            f'/api/v1/warehouse/tax-rates/products/{syrup.id}',
            headers=headers,
            json={'tax_rate_id': rate.json()['id']},
        )
        assert named.status_code == 200, named.text
        listed = client.post(
            f'{SALES}/price-lists', headers=headers, json={'name': 'Cafés'}
        )
        assert listed.status_code == 201, listed.text
        for minimum, price in (('1', '90.00'), ('12', '85.00')):
            row = client.post(
                f'{SALES}/price-lists/{listed.json()["id"]}/rows',
                headers=headers,
                json={
                    'product_template_id': str(syrup.id),
                    'min_quantity': minimum,
                    'price': price,
                },
            )
            assert row.status_code in (200, 201), row.text
        terms = client.put(
            f'{SALES}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': listed.json()['id']},
        )
        assert terms.status_code == 200, terms.text

        product = _products(client, token)['Raspberry syrup']
        assert (product['net_price'], product['gross_price']) == ('90.00', '90.00')
        assert product['breaks'] == [
            {
                'min_quantity': '12.000',
                'net_price': '85.00',
                'gross_price': '85.00',
            }
        ]

        response = client.post(
            f'{PUBLIC}/basket',
            headers=bearer(token),
            json={'lines': wanted((syrup, '2'))},
        )
        assert response.status_code == 200, response.text
        basket = response.json()
        assert basket['total_tax'] == '0.00'
        assert basket['total_gross'] == basket['total_net'] == '180.00'

    def test_a_quantity_is_never_shown_where_availability_is_in_words(
        self, client: TestClient, headers: dict[str, str], token: str
    ) -> None:
        product = _products(client, token)['Raspberry syrup']
        assert (product['in_stock'], product['free_quantity']) == (True, None)

        saved = client.put(
            f'{API}/settings', headers=headers, json={'availability': 'exact'}
        )
        assert saved.status_code == 200, saved.text

        product = _products(client, token)['Raspberry syrup']
        assert product['free_quantity'] == '100.000'

    def test_stock_is_offered_when_no_dispatch_place_is_set(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        cleared = client.put(
            f'{SALES}/settings',
            headers=headers,
            json={'dispatch_location_id': None},
        )
        assert cleared.status_code == 200, cleared.text
        seller = client.get(
            f'{SALES}/supply',
            headers=headers,
            params={'product_template_id': str(syrup.id)},
        ).json()
        assert seller['available'] == '100.000'

        product = _products(client, token)['Raspberry syrup']
        assert product['in_stock'] is True

        saved = client.put(
            f'{API}/settings', headers=headers, json={'availability': 'exact'}
        )
        assert saved.status_code == 200, saved.text
        assert _products(client, token)['Raspberry syrup']['free_quantity'] == '100.000'

    def test_more_than_is_free_is_only_said_when_availability_is_exact(
        self,
        client: TestClient,
        headers: dict[str, str],
        token: str,
        syrup: ProductTemplate,
    ) -> None:
        def basket(quantity: str) -> Any:
            response = client.post(
                f'{PUBLIC}/basket',
                headers=bearer(token),
                json={'lines': wanted((syrup, quantity))},
            )
            assert response.status_code == 200, response.text
            return response

        # Neither at the stock figure nor above it can the words setting tell.
        in_words = [basket(quantity) for quantity in ('100', '101')]
        assert [r.json()['lines'][0]['short'] for r in in_words] == [False, False]
        assert '100.000' not in in_words[1].text

        saved = client.put(
            f'{API}/settings', headers=headers, json={'availability': 'exact'}
        )
        assert saved.status_code == 200, saved.text

        assert basket('100').json()['lines'][0]['short'] is False
        assert basket('101').json()['lines'][0]['short'] is True

    def test_goods_with_none_in_stock_are_made_to_order_and_carry_no_warning(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        token: str,
    ) -> None:
        cake = h.create_template(
            sales_org, name='Birthday cake', sku='CAKE-1', barcode='5900000000024'
        )
        price = client.put(
            f'{SALES}/prices/base/{cake.id}', headers=headers, json={'price': '200'}
        )
        assert price.status_code == 200, price.text
        for availability in ('words', 'exact'):
            saved = client.put(
                f'{API}/settings', headers=headers, json={'availability': availability}
            )
            assert saved.status_code == 200, saved.text
            basket = client.post(
                f'{PUBLIC}/basket',
                headers=bearer(token),
                json={'lines': wanted((cake, '1'))},
            )
            assert basket.status_code == 200, basket.text
            assert basket.json()['lines'][0]['short'] is False


class TestTheOfferIsGroupedByCategory:
    def test_a_product_is_listed_under_the_category_it_is_filed_in(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        stocked: Item,
        token: str,
    ) -> None:
        preserves = Category(
            name='Preserves', code='PRESERVES', organization_id=sales_org.id
        )
        h.db.add(preserves)
        h.db.flush()
        stocked.category_id = preserves.id
        h.db.commit()

        assert _products(client, token)['Raspberry syrup']['category'] == 'Preserves'
        assert (
            _products(client, token)['Raspberry syrup']['category_code'] == 'PRESERVES'
        )


class TestAnotherCustomersOrderIsNoOrder:
    def test_another_customers_link_neither_reads_nor_withdraws_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        deli: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        other = issue(client, headers, deli)
        theirs = sent(client, other, (syrup, '2'))

        assert read(client, token)['content']['orders'] == []
        unknown = client.post(
            f'{PUBLIC}/orders/00000000-0000-0000-0000-000000000000/withdraw',
            headers=bearer(token),
        )
        refused = client.post(
            f'{PUBLIC}/orders/{theirs["order_id"]}/withdraw', headers=bearer(token)
        )

        assert refused.status_code == unknown.status_code == 404
        assert refused.json() == unknown.json()
        assert read(client, other)['content']['orders'][0]['state'] == 'waiting'

    def test_a_link_of_one_organization_reads_nothing_of_another(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        elsewhere = h.create_org(
            'Another Seller',
            ['core', 'items', 'locations', 'warehouse', 'sales', 'order_link'],
        )
        boss = h.create_user(elsewhere, email='other@example.com')
        their_headers = h.get_auth_headers(boss)
        their_customer = h.create_partner(
            elsewhere, boss, name='Elsewhere Café', type='CUSTOMER'
        )
        theirs = issue(client, their_headers, their_customer)

        content = read(client, theirs)['content']
        assert content['customer_name'] == 'Elsewhere Café'
        assert content['products'] == [] and content['orders'] == []
        assert send(client, theirs, (syrup, '1')).status_code == 409


class TestThePublicPageCarriesTheSellersPalette:
    def test_the_page_carries_the_profile_palette_of_its_seller(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        token: str,
    ) -> None:
        sales_org.active_profile_id = 'food_home'
        h.db.add(sales_org)
        h.db.commit()

        page = read(client, token)

        assert page['seller']['theme']['--color-primary-700'] == '4 120 87'


class TestADeadLinkAnswersWithNoData:
    def test_a_replaced_link_names_the_seller_and_offers_the_current_one(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        token: str,
        syrup: ProductTemplate,
        outbox: list[dict[str, Any]],
    ) -> None:
        current = issue(client, headers, customer)

        dead = read(client, token)

        assert dead == {
            'status': 'replaced',
            'seller': {
                'name': 'Sales Test Org',
                'phone': None,
                'email': None,
                'theme': None,
            },
            'content': None,
        }
        refused = client.post(
            f'{PUBLIC}/basket',
            headers=bearer(token),
            json={'lines': wanted((syrup, '1'))},
        )
        assert (refused.status_code, code_of(refused)) == (410, 'ORDER_LINK_DEAD')

        first = client.post(f'{PUBLIC}/resend', headers=bearer(token))
        again = client.post(f'{PUBLIC}/resend', headers=bearer(token))

        assert first.status_code == 200, first.text
        assert code_of(again) == 'ORDER_LINK_RESEND_ONCE_A_DAY'
        assert [m['to_email'] for m in outbox] == ['cafe@example.com']
        assert current in outbox[0]['html_content']
        assert token not in outbox[0]['html_content']

    def test_an_older_or_long_replaced_link_offers_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        customer: Partner,
        token: str,
    ) -> None:
        issue(client, headers, customer)
        old = h.db.query(OrderLink).filter(OrderLink.status == 'REPLACED').one()
        old.ended_at = datetime.now(UTC) - timedelta(days=31)
        h.db.commit()
        assert read(client, token)['status'] == 'off'

        old.ended_at = datetime.now(UTC)
        h.db.commit()
        issue(client, headers, customer)
        assert read(client, token)['status'] == 'off'
        assert client.post(f'{PUBLIC}/resend', headers=bearer(token)).status_code == 409

    def test_a_switched_off_link_and_partner_offer_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        customer: Partner,
        token: str,
    ) -> None:
        off = client.delete(f'{API}/partners/{customer.id}/link', headers=headers)
        assert off.status_code == 204, off.text
        assert read(client, token)['status'] == 'off'

        fresh = issue(client, headers, customer)
        customer.is_active = False
        h.db.commit()
        dead = read(client, fresh)
        assert (dead['status'], dead['content']) == ('off', None)

    @pytest.mark.parametrize('module', ['order_link', 'sales'])
    def test_with_the_module_off_nothing_names_the_seller(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        token: str,
        module: str,
    ) -> None:
        sales_org.enabled_modules = [
            m for m in sales_org.enabled_modules or [] if m != module
        ]
        h.db.commit()

        for presented in (token, 'made-up', ''):
            answer = client.get(f'{PUBLIC}/page', headers=bearer(presented))
            assert answer.status_code == 404
            assert code_of(answer) == 'ORDER_LINK_UNKNOWN'
            assert 'Sales Test Org' not in answer.text
