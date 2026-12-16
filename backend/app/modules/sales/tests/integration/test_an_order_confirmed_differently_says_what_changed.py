"""What the customer asked stays beside what the seller confirms, and the customer is told."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales import _documents
from app.modules.sales.sales_api import ConfirmationOrder, sales_api

from ._customer_door import call, mails, orders_of, submit
from ._scene import API, order_of, read, stock_line
from ._sources import InDays

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _change(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], quantity: str
) -> dict[str, Any]:
    changed = client.patch(
        f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
        headers=headers,
        json={'version': order['version'], 'quantity': quantity},
    )
    assert changed.status_code == 200, changed.text
    body: dict[str, Any] = changed.json()
    return body


def _confirm(
    client: TestClient, headers: dict[str, str], order_id: Any
) -> dict[str, Any]:
    confirmed = client.post(
        f'{API}/orders/{order_id}/confirm', headers=headers, json={}
    )
    assert confirmed.status_code == 200, confirmed.text
    body: dict[str, Any] = confirmed.json()
    return body


@pytest.fixture
def block() -> Any:
    """A module's block on the confirmation, taken off again after the test."""
    seen: list[ConfirmationOrder] = []

    async def _provider(
        db: AsyncSession, org_id: UUID, order: ConfirmationOrder, lang: str
    ) -> str:
        seen.append(order)
        return f'<p>Order again: {lang}</p>'

    # A module the test organization has switched on stands for the asking one.
    sales_api.register_confirmation_block('items', _provider)
    yield seen
    _documents._BLOCKS.pop('items', None)


class TestWhatWasAskedIsKept:
    def test_confirming_other_quantities_leaves_what_the_customer_sent(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        in_days: InDays,
    ) -> None:
        written = submit(
            async_engine_fixture,
            sales_org,
            customer,
            (syrup, '24'),
            wanted_date=in_days(14),
        )
        waiting = read(client, headers, str(written.id))
        _change(client, headers, waiting, '12')
        confirmed = _confirm(client, headers, written.id)

        assert confirmed['asked'] == waiting['asked']
        assert confirmed['asked']['lines'][0]['quantity'] == '24.000'
        assert confirmed['asked']['total_gross'] == '276.00'
        theirs = orders_of(async_engine_fixture, sales_org, customer.id)[0]
        line = theirs.model_dump(mode='json')['lines'][0]
        assert (line['asked_quantity'], line['quantity']) == ('24.000', '12.000')
        assert theirs.model_dump(mode='json')['asked_total_gross'] == '276.00'
        assert theirs.total_gross == 138

    def test_a_line_taken_off_stays_among_what_was_asked(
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
        written = submit(
            async_engine_fixture, sales_org, customer, (syrup, '2'), (syrup, '3')
        )
        waiting = read(client, headers, str(written.id))
        removed = client.delete(
            f'{API}/orders/{written.id}/lines/{waiting["lines"][1]["id"]}',
            headers=headers,
            params={'version': waiting['version']},
        )
        assert removed.status_code == 200, removed.text

        theirs = orders_of(async_engine_fixture, sales_org, customer.id)[0]

        assert [(x.asked_quantity, x.quantity) for x in theirs.lines] == [
            (2, 2),
            (3, 0),
        ]


class TestTheCustomerIsToldWhatChanged:
    def test_the_mail_and_the_pdf_say_the_day_and_the_quantities(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        in_days: InDays,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        sent = mails(monkeypatch)
        printed: list[dict[str, Any]] = []
        render = _documents._svc.render_filesystem_template

        def _render(name: str, context: dict[str, Any]) -> str:
            printed.append(context)
            return render(name, context)

        monkeypatch.setattr(_documents._svc, 'render_filesystem_template', _render)
        written = submit(
            async_engine_fixture,
            sales_org,
            customer,
            (syrup, '24'),
            wanted_date=in_days(14),
        )
        waiting = read(client, headers, str(written.id))
        _change(client, headers, waiting, '12')
        later = client.patch(
            f'{API}/orders/{written.id}',
            headers=headers,
            json={'version': waiting['version'] + 1, 'promised_date': in_days(15)},
        )
        assert later.status_code == 200, later.text
        assert sent == []

        _confirm(client, headers, written.id)

        assert [m['to_email'] for m in sent] == ['cafe@example.com']
        content = sent[0]['html_content']
        assert 'Changed at confirmation' in content
        assert '<s>24</s> → <b>12</b>' in content.replace(' pcs', '')
        changes = printed[-1]['changes']
        assert [c.label for c in changes] == ['Day', 'Raspberry syrup']
        assert 'Changed at confirmation' in render(
            'order_confirmation.html', printed[-1]
        )

    def test_the_changes_speak_the_orders_language(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        in_days: InDays,
        monkeypatch: pytest.MonkeyPatch,
        h: ModuleTestHelper,
    ) -> None:
        sent = mails(monkeypatch)
        printed: list[dict[str, Any]] = []
        render = _documents._svc.render_filesystem_template

        def _render(name: str, context: dict[str, Any]) -> str:
            printed.append(context)
            return render(name, context)

        monkeypatch.setattr(_documents._svc, 'render_filesystem_template', _render)
        syrup.uom_id = h.get_uom('pcs').id
        h.db.commit()
        written = submit(
            async_engine_fixture,
            sales_org,
            customer,
            (syrup, '12'),
            wanted_date=in_days(14),
            language='pl',
        )
        waiting = read(client, headers, str(written.id))
        _change(client, headers, waiting, '10')
        _confirm(client, headers, written.id)

        changes = printed[-1]['changes']
        assert [(c.before, c.after) for c in changes] == [('12 szt.', '10 szt.')]
        content = sent[0]['html_content']
        assert '12 szt.' in content and '10 szt.' in content
        assert 'pcs' not in content
        rendered = render('order_confirmation.html', printed[-1])
        assert '12 szt.' in rendered and '10 szt.' in rendered
        assert 'pcs' not in rendered

    def test_the_changes_write_the_readers_decimal_mark(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        in_days: InDays,
        monkeypatch: pytest.MonkeyPatch,
        h: ModuleTestHelper,
    ) -> None:
        sent = mails(monkeypatch)
        syrup.uom_id = h.get_uom('kg').id
        h.db.commit()
        written = submit(
            async_engine_fixture,
            sales_org,
            customer,
            (syrup, '12.5'),
            wanted_date=in_days(14),
            language='pl',
        )
        waiting = read(client, headers, str(written.id))
        _change(client, headers, waiting, '10.5')
        _confirm(client, headers, written.id)

        content = sent[0]['html_content']
        assert '<s>12,5 kg</s> → <b>10,5 kg</b>' in content
        assert '12.5' not in content and '10.5' not in content

    def test_an_order_confirmed_as_asked_has_no_such_block(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        sent = mails(monkeypatch)
        written = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))

        _confirm(client, headers, written.id)
        _confirm(client, headers, written.id)

        assert len(sent) == 1
        assert 'Changed at confirmation' not in sent[0]['html_content']
        assert 'Order again' not in sent[0]['html_content']

    def test_a_module_adds_a_block_at_the_end(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        monkeypatch: pytest.MonkeyPatch,
        block: list[ConfirmationOrder],
    ) -> None:
        sent = mails(monkeypatch)
        order = order_of(client, headers, customer, [stock_line(syrup, '1')])

        response = client.post(f'{API}/orders/{order["id"]}/send', headers=headers)

        assert response.status_code == 204, response.text
        assert sent[0]['html_content'].endswith(
            '<p>Order again: en</p></div></body></html>'
        )
        assert [b.partner_id for b in block] == [customer.id]


class TestARefusalIsToldToTheCustomer:
    def test_cancelling_a_customers_waiting_order_needs_the_reason_they_read(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        sent = mails(monkeypatch)
        written = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))
        silent = client.post(
            f'{API}/orders/{written.id}/cancel', headers=headers, json={}
        )
        assert silent.json()['detail']['code'] == 'SALES_REFUSAL_NEEDS_REASON'
        assert sent == []

        refused = client.post(
            f'{API}/orders/{written.id}/refuse',
            headers=headers,
            json={'reason': 'It came <twice>'},
        )

        assert refused.status_code == 200, refused.text
        body = refused.json()
        assert body['documents'] == []
        assert body['ended_by'] == 'seller'
        assert body['ended_by_name']
        assert [m['to_email'] for m in sent] == ['cafe@example.com']
        assert 'It came &lt;twice&gt;' in sent[0]['html_content']
        theirs = orders_of(async_engine_fixture, sales_org, customer.id)[0]
        assert (theirs.state, theirs.reason) == ('refused', 'It came <twice>')


class TestTheOrderKeepsItsHistory:
    def test_the_submitting_module_adds_to_it_without_making_the_order_stale(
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
        written = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))
        before = read(client, headers, str(written.id))

        async def _tell(session: AsyncSession) -> None:
            await sales_api.add_order_history_async(
                session,
                sales_org.id,
                written.id,
                kind='team_notified',
                email='orders@example.com',
                names=['Dorota'],
            )

        call(async_engine_fixture, _tell)

        after = read(client, headers, str(written.id))
        assert after['version'] == before['version']
        assert [(h['kind'], h['names'], h['email']) for h in after['history']] == [
            ('team_notified', ['Dorota'], 'orders@example.com')
        ]

    def test_a_second_order_asking_the_same_names_the_first(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        frozen_clock: Any,
    ) -> None:
        first = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))
        frozen_clock.shift(60)
        second = submit(async_engine_fixture, sales_org, customer, (syrup, '2'))
        other = submit(async_engine_fixture, sales_org, customer, (syrup, '3'))

        assert read(client, headers, str(second.id))['same_as']['number'] == (
            first.number
        )
        assert read(client, headers, str(first.id))['same_as'] is None
        assert read(client, headers, str(other.id))['same_as'] is None


class TestStartSaysAnOrderCameFromACustomer:
    def test_it_is_counted_and_first_to_do_with_what_is_short(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        in_days: InDays,
    ) -> None:
        order_of(client, headers, customer, [stock_line(syrup, '1')])
        quiet = client.get(f'{API}/start', headers=headers).json()
        assert quiet['counts']['to_confirm'] == 0
        assert [t['kind'] for t in quiet['todo']] == ['ready']

        written = submit(
            async_engine_fixture,
            sales_org,
            customer,
            (syrup, '120'),
            wanted_date=in_days(14),
        )

        start = client.get(f'{API}/start', headers=headers).json()
        assert start['counts']['to_confirm'] == 1
        first = start['todo'][0]
        assert first['kind'] == 'confirm'
        assert first['order_id'] == str(written.id)
        assert first['wanted_date'] == in_days(14)
        assert first['line_count'] == 1
        assert first['short_lines'] == ['Raspberry syrup']
