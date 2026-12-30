"""Each shipment is written down once, to be invoiced, and followed until it is.

The record is made from the order (its prices, its services, its customer) with only the
shipped quantities read from the WZ, and is never rewritten. It waits, is sent, comes back
invoiced or failed, or is settled by a person who types the number.
"""

from __future__ import annotations

import csv
import hashlib
import hmac
import io
import json
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any

import httpx
import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

import app.database
from app.core.contracts import WorkItemDTO, WorkItemQueryDTO
from app.core.contracts.events import EventPayload
from app.core.events import event_bus
from app.core.module_identity import module_scope
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales._invoice import CSV_COLUMNS
from app.modules.sales._work_items import list_work_items_async
from app.modules.webhooks.models import WebhookEndpoint
from app.modules.webhooks.module import WebhooksModule
from app.modules.webhooks.schemas import valid_event_types
from tests.integration._shelf import run_in_async_session

from ._scene import API, order_of, read, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RECORDS = f'{API}/invoice-records'
DELIVERY_FEE = {
    'name': 'Delivery',
    'quantity': '1',
    'unit_price': '15',
    'tax_rate': '0',
}


@pytest.fixture
def announced() -> Iterator[list[dict[str, Any]]]:
    """Every ``sales.invoice_ready`` the bus delivers while the test runs."""
    seen: list[dict[str, Any]] = []

    async def _take(payload: EventPayload) -> None:
        seen.append(payload.model_dump())

    event_bus.subscribe('sales.invoice_ready', _take)
    yield seen
    event_bus._listeners['sales.invoice_ready'] = [
        entry
        for entry in event_bus._listeners.get('sales.invoice_ready', [])
        if entry[0] is not _take
    ]


def _records(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = read(client, headers, order['id'])[
        'invoice_records'
    ]
    return records


def _report(
    client: TestClient,
    headers: dict[str, str],
    record_id: str,
    outcome: str,
    **facts: Any,
) -> Any:
    return client.post(
        f'{RECORDS}/{record_id}/outcome',
        headers=headers,
        json={'outcome': outcome, **facts},
    )


def _shipped_order(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    **extra: Any,
) -> dict[str, Any]:
    order = order_of(client, headers, customer, [stock_line(syrup, '2')], **extra)
    ship(client, headers, order)
    return order


class TestEachShipmentIsOneFrozenRecord:
    def test_the_record_says_what_the_shipment_makes_ready_to_invoice(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Any,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', discount_percent='7'), DELIVERY_FEE],
            customer_reference='PO-77',
            payment_terms_days=14,
        )
        assert _records(client, headers, order) == []

        ship(client, headers, order, quantity='12')
        (first,) = _records(client, headers, order)
        record = first['record']
        wz = order['documents'][0]['number']

        assert first['state'] == 'ready'
        assert record['version'] == 1
        assert record['order_number'] == order['number']
        assert record['customer_order_number'] == 'PO-77'
        assert record['shipment'] == wz
        assert record['shipment_date'] == date.today().isoformat()
        assert record['currency'] == 'EUR'
        assert record['payment_terms_days'] == 14
        assert record['customer'] == {
            'name': 'Café Aroma',
            'tax_id': 'PL5252525252',
            'email': 'cafe@example.com',
            'street': 'Kawowa 1',
            'postal_code': '30-001',
            'city': 'Kraków',
            'country': None,
            'is_private_person': False,
            'delivery_address': 'Kawowa 1\n30-001 Kraków',
        }
        goods, fee = record['lines']
        assert goods['shipment'] == fee['shipment'] == wz
        assert goods['product_code'] == 'SYR-1'
        assert goods['name'] == 'Raspberry syrup'
        assert goods['quantity'] == '12.000'
        assert goods['unit_price_net'] == '10.695'
        assert goods['tax_rate_percent'] == '23.00'
        assert goods['tax_zero_reason'] is None
        assert (goods['net'], goods['tax'], goods['gross']) == (
            '128.34',
            '29.52',
            '157.86',
        )
        assert fee['is_service'] is True
        assert fee['tax_rate_percent'] == '0.00'
        assert fee['tax_zero_reason'] == 'zero_rate'
        assert record['total_gross'] == '172.86'

        customer.name = 'Renamed later'
        db_session.commit()
        later = read(client, headers, order['id'])
        reserved = client.post(
            f'{API}/orders/{order["id"]}/reserve',
            headers=headers,
            json={'version': later['version']},
        )
        assert reserved.status_code == 200, reserved.text
        # Records are listed oldest first, so the second needs a later moment.
        frozen_clock.shift(timedelta(minutes=1))
        ship(client, headers, reserved.json())

        first_again, second = _records(client, headers, order)
        assert first_again['record'] == record
        # The fee went with the first shipment; the second carries the rest only.
        assert [line['quantity'] for line in second['record']['lines']] == ['18.000']
        assert second['record']['shipment'] != wz
        assert second['record']['customer']['name'] == 'Renamed later'

    def test_services_no_shipment_carries_are_written_when_the_order_is_closed(
        self,
        client: TestClient,
        headers: dict[str, str],
        announced: list[dict[str, Any]],
        customer: Partner,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [DELIVERY_FEE])
        assert _records(client, headers, order) == []

        closed = client.post(
            f'{API}/orders/{order["id"]}/close',
            headers=headers,
            json={'version': order['version']},
        )
        assert closed.status_code == 200, closed.text

        (record,) = closed.json()['invoice_records']
        assert record['record']['shipment'] is None
        assert record['record']['shipment_document_id'] is None
        assert [line['name'] for line in record['record']['lines']] == ['Delivery']
        assert [event['record_id'] for event in announced] == [record['id']]

    def test_an_order_cancelled_before_anything_shipped_owes_no_record(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [DELIVERY_FEE])

        cancelled = client.post(
            f'{API}/orders/{order["id"]}/cancel',
            headers=headers,
            json={'version': order['version']},
        )

        assert cancelled.status_code == 200, cancelled.text
        assert cancelled.json()['invoice_records'] == []


class TestARecordMovesThroughItsStates:
    def test_a_repeated_report_changes_nothing_and_a_number_stays_until_reopened(
        self,
        client: TestClient,
        headers: dict[str, str],
        announced: list[dict[str, Any]],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)
        (record,) = _records(client, headers, order)
        record_id = record['id']

        assert _report(client, headers, record_id, 'sent').json()['state'] == 'sent'
        invoiced = _report(
            client,
            headers,
            record_id,
            'invoiced',
            invoice_number='FV 1/2026',
            invoice_url='https://invoices.example.com/1',
            invoice_id='abc-1',
        ).json()
        assert invoiced['state'] == 'invoiced'
        assert invoiced['invoice_url'] == 'https://invoices.example.com/1'
        assert invoiced['invoice_id'] == 'abc-1'

        repeated = _report(
            client, headers, record_id, 'invoiced', invoice_number='FV 1/2026'
        )
        assert repeated.status_code == 200, repeated.text
        assert repeated.json() == invoiced

        for outcome, facts in (
            ('invoiced', {'invoice_number': 'FV 2/2026'}),
            ('sent', {}),
            ('failed', {'reason': 'late answer'}),
        ):
            refused = _report(client, headers, record_id, outcome, **facts)
            assert refused.status_code == 409, refused.text
            assert refused.json()['detail']['code'] == 'SALES_INVOICE_ALREADY_INVOICED'

        reopened = client.post(f'{RECORDS}/{record_id}/reopen', headers=headers)
        assert reopened.status_code == 200, reopened.text
        assert reopened.json()['state'] == 'ready'
        assert reopened.json()['invoice_number'] is None
        assert [event['record_id'] for event in announced] == [record_id, record_id]
        again = _report(
            client, headers, record_id, 'invoiced', invoice_number='FV 2/2026'
        )
        assert again.json()['invoice_number'] == 'FV 2/2026'

    def test_a_report_names_its_number_or_its_reason_and_a_web_link(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)
        (record,) = _records(client, headers, order)

        no_number = _report(client, headers, record['id'], 'invoiced')
        no_reason = _report(client, headers, record['id'], 'failed', reason='  ')
        script = _report(
            client,
            headers,
            record['id'],
            'invoiced',
            invoice_number='1',
            invoice_url='javascript:alert(1)',
        )

        assert no_number.json()['detail']['code'] == 'SALES_INVOICE_NUMBER_REQUIRED'
        assert no_reason.json()['detail']['code'] == 'SALES_INVOICE_REASON_REQUIRED'
        assert script.status_code == 422, script.text
        assert _records(client, headers, order)[0]['state'] == 'ready'

    def test_a_failure_that_needs_a_person_is_work_on_start(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)
        (record,) = _records(client, headers, order)

        def _failures() -> tuple[list[str], list[WorkItemDTO]]:
            start = client.get(f'{API}/start', headers=headers).json()

            async def _read(session: AsyncSession) -> list[WorkItemDTO]:
                query = WorkItemQueryDTO(
                    date_to=date.today() + timedelta(days=1),
                    limit=50,
                    user_id=sales_user.id,
                )
                items, _ = await list_work_items_async(session, sales_org.id, query)
                return items

            return (
                [t['kind'] for t in start['todo'] if t['kind'] == 'invoice_failed'],
                [
                    item
                    for item in run_in_async_session(async_engine_fixture, _read)
                    if item.kind == 'sales_invoice_failed'
                ],
            )

        failed = _report(
            client,
            headers,
            record['id'],
            'failed',
            reason='Unknown tax rate',
            retry_may_help=False,
        ).json()
        assert failed['state'] == 'failed'
        assert failed['failure_reason'] == 'Unknown tax rate'
        assert failed['retry_may_help'] is False
        todo, items = _failures()
        assert todo == ['invoice_failed']
        assert [(i.number, str(i.source_id)) for i in items] == [
            (order['number'], record['id'])
        ]
        assert items[0].action_href == f'/sales/orders/{order["id"]}'
        assert client.get(RECORDS, headers=headers).json()['items'] == []

        _report(
            client,
            headers,
            record['id'],
            'failed',
            reason='Rate limit',
            retry_may_help=True,
        )
        assert _failures() == ([], [])
        listed = client.get(RECORDS, headers=headers).json()['items']
        assert [r['id'] for r in listed] == [record['id']]

    def test_a_typed_number_settles_what_nothing_has_answered_for(
        self,
        client: TestClient,
        headers: dict[str, str],
        announced: list[dict[str, Any]],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)

        current = read(client, headers, order['id'])
        saved = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': current['version'], 'external_invoice_number': ' FV 9 '},
        )

        assert saved.status_code == 200, saved.text
        (record,) = saved.json()['invoice_records']
        assert (record['state'], record['invoice_number']) == ('settled', 'FV 9')
        refused = _report(
            client, headers, record['id'], 'invoiced', invoice_number='FV 10'
        )
        assert refused.status_code == 409, refused.text

    def test_a_number_typed_before_the_shipment_settles_its_record_unannounced(
        self,
        client: TestClient,
        headers: dict[str, str],
        announced: list[dict[str, Any]],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        saved = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': order['version'], 'external_invoice_number': 'PRO 3'},
        )
        ship(client, headers, saved.json())

        (record,) = _records(client, headers, order)

        assert (record['state'], record['invoice_number']) == ('settled', 'PRO 3')
        assert announced == []


class TestARecordLeavesAsAFile:
    def test_the_csv_is_the_record_in_its_documented_columns(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)
        (record,) = _records(client, headers, order)

        response = client.get(f'{RECORDS}/{record["id"]}/csv', headers=headers)

        assert response.status_code == 200, response.text
        assert response.headers['content-type'].startswith('text/csv')
        wz = record['record']['shipment'].replace('/', '-')
        assert f'{wz}.csv' in response.headers['content-disposition']
        rows = list(csv.DictReader(io.StringIO(response.text.lstrip('﻿'))))
        assert list(rows[0]) == list(CSV_COLUMNS)
        assert rows[0]['shipment'] == record['record']['shipment']
        assert rows[0]['quantity'] == '2.000'
        assert rows[0]['unit_price_net'] == '11.50'
        assert rows[0]['customer_tax_id'] == 'PL5252525252'
        assert 'Raspberry syrup' in record['text']
        assert record['record']['shipment'] in record['text']

        # A program reads it, so a German request gets the same bytes.
        german = client.get(
            f'{RECORDS}/{record["id"]}/csv',
            headers={**headers, 'Accept-Language': 'de'},
        )
        assert german.content == response.content
        # The record replaced the order-wide export.
        for gone in ('invoice-data', 'invoice-data.csv'):
            old = client.get(f'{API}/orders/{order["id"]}/{gone}', headers=headers)
            assert old.status_code == 404


class TestAnAutomationToolInvoices:
    def test_a_key_scoped_to_invoicing_reads_lists_and_reports_and_nothing_else(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Any,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        sales_org.enabled_modules = [*sales_org.enabled_modules, 'api_keys']
        db_session.commit()
        first = _shipped_order(client, headers, customer, syrup)
        second = _shipped_order(client, headers, customer, syrup)
        issued = client.post(
            '/api/v1/api-keys',
            headers=headers,
            json={'name': 'n8n', 'scopes': ['sales_invoicing']},
        )
        assert issued.status_code == 201, issued.text
        assert issued.json()['permissions'] == ['sales:invoicing']
        key = {'X-API-Key': issued.json()['raw_key']}

        page = client.get(f'{RECORDS}?limit=1', headers=key)
        assert page.status_code == 200, page.text
        rest = client.get(
            f'{RECORDS}?limit=1&cursor={page.json()["next_cursor"]}', headers=key
        ).json()
        listed = [*page.json()['items'], *rest['items']]
        assert {r['order_id'] for r in listed} == {first['id'], second['id']}
        assert page.json()['total'] == 2
        record_id = listed[0]['id']
        assert client.get(f'{RECORDS}/{record_id}', headers=key).status_code == 200
        reported = _report(
            client, key, record_id, 'invoiced', invoice_number='FV 5/2026'
        )
        assert reported.status_code == 200, reported.text
        assert client.get(RECORDS, headers=key).json()['total'] == 1

        for refused in (
            client.get(f'{API}/orders', headers=key),
            client.get(f'{API}/orders/{first["id"]}', headers=key),
            client.post(f'{RECORDS}/{record_id}/reopen', headers=key),
        ):
            assert refused.status_code == 403, refused.text

    def test_a_viewer_reads_records_and_reports_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped_order(client, headers, customer, syrup)
        (record,) = _records(client, headers, order)
        viewer = h.create_user(sales_org, email='viewer@example.com', role='viewer')
        as_viewer = h.get_auth_headers(viewer)

        assert client.get(RECORDS, headers=as_viewer).status_code == 200
        refused = _report(
            client, as_viewer, record['id'], 'settled', invoice_number='1'
        )
        assert refused.status_code == 403, refused.text

    def test_the_webhooks_module_delivers_the_event_signed(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Any,
        async_engine_fixture: AsyncEngine,
        monkeypatch: pytest.MonkeyPatch,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        sales_org.enabled_modules = [*sales_org.enabled_modules, 'webhooks']
        db_session.add(
            WebhookEndpoint(
                organization_id=sales_org.id,
                name='n8n',
                url='https://n8n.example.com/hook',
                secret=core_api.secrets.encrypt_for_module('webhooks', 'shared'),
                event_types=['sales.invoice_ready'],
                max_retries=0,
                retry_backoff_seconds=10,
                timeout_seconds=5,
                is_active=True,
            )
        )
        db_session.commit()
        # The dispatcher opens sessions of its own, and the address is not resolved.
        monkeypatch.setattr(
            app.database,
            'AsyncSessionLocal',
            async_sessionmaker(async_engine_fixture, expire_on_commit=False),
        )
        monkeypatch.setattr(
            'app.modules.webhooks._webhook_delivery.validate_webhook_url',
            lambda url, **_: '203.0.113.7',
        )
        sent: list[httpx.Request] = []

        # Faked at the transport: whichever client method delivers, it ends here.
        async def _receive(_: object, request: httpx.Request) -> httpx.Response:
            sent.append(request)
            return httpx.Response(200, stream=httpx.ByteStream(b'OK'))

        monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', _receive)
        # The catalogue offers the event, so the module subscribes to it at startup.
        assert 'sales.invoice_ready' in valid_event_types()
        deliver = WebhooksModule()._make_event_handler('sales.invoice_ready')
        with module_scope('webhooks'):
            event_bus.subscribe('sales.invoice_ready', deliver)

        try:
            order = _shipped_order(client, headers, customer, syrup)
        finally:
            event_bus._listeners['sales.invoice_ready'] = [
                entry
                for entry in event_bus._listeners['sales.invoice_ready']
                if entry[0] is not deliver
            ]

        (record,) = _records(client, headers, order)
        (delivery,) = sent
        body = json.loads(delivery.content)
        assert body['event'] == 'sales.invoice_ready'
        assert body['data'] == {
            'record_id': record['id'],
            'order_id': order['id'],
            'order_number': order['number'],
        }
        signature = hmac.new(b'shared', delivery.content, hashlib.sha256)
        assert delivery.headers['X-Inventari-Signature-256'] == (
            f'sha256={signature.hexdigest()}'
        )
