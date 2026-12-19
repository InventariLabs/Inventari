"""An order line names its unit, the Waiting tile and filter agree, a cancelled order prints as cancelled."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales import _documents

from ._scene import API, order_of, read, stock_line

pytestmark = pytest.mark.integration


class TestAnOrderStatesItsUnitItsShortageAndItsEnd:
    def test_a_stock_line_carries_the_symbol_of_its_unit(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        syrup.uom_id = h.get_uom('kg').id
        db_session.commit()
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        assert [
            line['unit'] for line in read(client, headers, order['id'])['lines']
        ] == ['kg']

    def test_an_order_with_part_of_its_goods_held_is_a_waiting_one_in_the_list_too(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        whole = order_of(client, headers, customer, [stock_line(syrup, '10')])
        partly = order_of(client, headers, customer, [stock_line(syrup, '150')])
        body = client.get(f'{API}/start', headers=headers).json()
        waiting = {t['number'] for t in body['todo'] if t['waiting']}
        assert partly['number'] in waiting
        assert whole['number'] not in waiting
        assert body['counts']['waiting_for_goods'] == len(waiting)

    def test_a_cancelled_order_prints_with_its_status(
        self,
        client: TestClient,
        headers: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        pages: list[str] = []
        render = _documents._svc.render_to_pdf

        def _capture(page: str) -> bytes:
            pages.append(page)
            return render(page)

        monkeypatch.setattr(_documents._svc, 'render_to_pdf', _capture)
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        client.get(f'{API}/orders/{order["id"]}/pdf', headers=headers)
        cancelled = client.post(
            f'{API}/orders/{order["id"]}/cancel', headers=headers, json={}
        )
        assert cancelled.status_code == 200, cancelled.text
        client.get(f'{API}/orders/{order["id"]}/pdf', headers=headers)
        assert 'Cancelled' not in pages[0]
        assert 'Cancelled' in pages[1]
