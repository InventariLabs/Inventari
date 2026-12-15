"""A link refuses an order past its bounds by name, never with a server error.

The page lets a quantity be typed, so a holder can send more than a sales
order column holds, or more than one self-service order should carry. A
wanted day has no calendar limit in the wire shape either. Both bounds are
checked before anything is written, and the basket answers the same refusal
the send does.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.product_template import ProductTemplate
from app.modules.order_link.models import OrderLinkOrder
from app.modules.order_link.tests.conftest import PUBLIC
from app.modules.sales.models import SalesOrder

from ._page import bearer, code_of, earliest, read, send, wanted

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

SALES = '/api/v1/sales'


def _set_price(
    client: TestClient,
    headers: dict[str, str],
    product: ProductTemplate,
    price: str,
) -> None:
    response = client.put(
        f'{SALES}/prices/base/{product.id}',
        headers=headers,
        json={'price': price, 'version': 1},
    )
    assert response.status_code == 200, response.text


class TestAHugeOrder:
    def test_a_huge_quantity_is_refused_by_both_basket_and_send(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        trading: dict[str, object],
        token: str,
    ) -> None:
        _set_price(client, headers, syrup, '1001.00')
        lines = wanted((syrup, '999999999'))

        basket = client.post(
            f'{PUBLIC}/basket', headers=bearer(token), json={'lines': lines}
        )
        order = send(client, token, (syrup, '999999999'))

        assert basket.status_code == 409, basket.text
        assert order.status_code == 409, order.text
        assert code_of(basket) == code_of(order) == 'ORDER_LINK_QUANTITY_TOO_LARGE'
        h.db.expire_all()
        assert h.db.query(SalesOrder).count() == 0
        assert h.db.query(OrderLinkOrder).count() == 0

    def test_an_order_past_the_amount_limit_is_refused_by_both(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        trading: dict[str, object],
        token: str,
    ) -> None:
        _set_price(client, headers, syrup, '1001.00')
        lines = wanted((syrup, '9999999'))

        basket = client.post(
            f'{PUBLIC}/basket', headers=bearer(token), json={'lines': lines}
        )
        order = send(client, token, (syrup, '9999999'))

        assert basket.status_code == 409, basket.text
        assert order.status_code == 409, order.text
        assert code_of(basket) == code_of(order) == 'ORDER_LINK_AMOUNT_TOO_LARGE'
        h.db.expire_all()
        assert h.db.query(SalesOrder).count() == 0
        assert h.db.query(OrderLinkOrder).count() == 0

    def test_the_largest_quantity_still_goes_through(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        trading: dict[str, object],
        token: str,
    ) -> None:
        _set_price(client, headers, syrup, '1.00')

        response = send(client, token, (syrup, '9999999.999'))

        assert response.status_code == 201, response.text


class TestTheWantedDayIsBounded:
    def test_the_page_names_the_last_day_it_offers(
        self, client: TestClient, token: str
    ) -> None:
        content = read(client, token)['content']
        first = date.fromisoformat(content['earliest_day'])

        assert content['latest_day'] == (first + timedelta(days=365)).isoformat()

    def test_a_day_in_year_9999_is_refused_with_the_latest_day(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        trading: dict[str, object],
        token: str,
    ) -> None:
        latest = earliest(client, token) + timedelta(days=365)

        response = send(client, token, (syrup, '1'), wanted_date='9999-12-31')

        assert response.status_code == 409, response.text
        assert code_of(response) == 'ORDER_LINK_DAY_TOO_FAR'
        assert response.json()['detail']['latest_day'] == latest.isoformat()
        h.db.expire_all()
        assert h.db.query(SalesOrder).count() == 0
        assert h.db.query(OrderLinkOrder).count() == 0

    def test_the_last_day_is_accepted_and_the_next_one_refused(
        self,
        client: TestClient,
        syrup: ProductTemplate,
        trading: dict[str, object],
        token: str,
    ) -> None:
        first = earliest(client, token)

        accepted = send(
            client,
            token,
            (syrup, '1'),
            wanted_date=(first + timedelta(days=365)).isoformat(),
        )
        refused = send(
            client,
            token,
            (syrup, '1'),
            wanted_date=(first + timedelta(days=366)).isoformat(),
        )

        assert accepted.status_code == 201, accepted.text
        assert code_of(refused) == 'ORDER_LINK_DAY_TOO_FAR'
