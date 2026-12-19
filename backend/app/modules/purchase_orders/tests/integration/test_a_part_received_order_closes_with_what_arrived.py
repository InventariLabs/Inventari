"""A part-received order can be closed with what arrived.

The receipts that brought the goods stay posted, the remainder stops being
expected anywhere (deliveries to do, what is on its way, the receive screen),
and the journal records who closed the order and what never arrived.
"""

from __future__ import annotations

from datetime import date
from io import BytesIO
from typing import Any
from uuid import UUID

import pypdf
import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.audit_log import AuditLog
from app.modules.warehouse.tests.integration._documents import complete_document
from tests.integration._shelf import run_in_async_session

PO_URL = '/api/v1/purchase-orders'

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _create_order(
    client: TestClient,
    headers: dict[str, str],
    *,
    partner_id: Any,
    template_id: Any,
    quantity: int = 100,
    name: str = 'Widget',
) -> dict[str, Any]:
    created = client.post(
        PO_URL,
        headers=headers,
        json={
            'partner_id': str(partner_id),
            'lines': [
                {
                    'product_template_id': str(template_id),
                    'name': name,
                    'quantity_ordered': quantity,
                    'unit_price': '10.00',
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    body: dict[str, Any] = created.json()
    return body


def _confirm(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> dict[str, Any]:
    confirmed = client.post(f'{PO_URL}/{order["id"]}/confirm', headers=headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    body: dict[str, Any] = confirmed.json()
    return body


def _receive(
    client: TestClient,
    headers: dict[str, str],
    *,
    order: dict[str, Any],
    location_id: Any,
    quantity: int,
    complete: bool = True,
) -> dict[str, Any]:
    line_id = order['lines'][0]['id']
    receipt = client.post(
        f'{PO_URL}/{order["id"]}/create-receipt',
        headers=headers,
        json={
            'target_location_id': str(location_id),
            'lines': [{'po_line_id': line_id, 'quantity': quantity}],
        },
    )
    assert receipt.status_code == status.HTTP_201_CREATED, receipt.text
    body: dict[str, Any] = receipt.json()
    if complete:
        complete_document(client, headers, body['id'])
    return body


def _read_delivery_state(
    engine: AsyncEngine,
    *,
    org_id: UUID,
    user_id: UUID,
    po_id: UUID,
    line_id: UUID,
    template_id: UUID,
) -> dict[str, Any]:
    async def _read(session: Any) -> dict[str, Any]:
        from app.core.contracts import WorkItemQueryDTO
        from app.modules.purchase_orders.purchase_orders_api import (
            purchase_orders_api,
        )

        open_supply = await purchase_orders_api.open_supply_async(
            session, org_id, [template_id]
        )
        outstanding = await purchase_orders_api.outstanding_ordered_quantities_async(
            session, org_id, [template_id]
        )
        open_lines = await purchase_orders_api.list_open_order_lines_async(
            session, org_id, [template_id]
        )
        supply = await purchase_orders_api.line_supply_async(
            session, org_id, line_ids=[line_id]
        )
        items, _ = await purchase_orders_api.list_work_items_async(
            session,
            org_id,
            WorkItemQueryDTO(date_to=date.today(), limit=50, user_id=user_id),
        )
        return {
            'open_supply': open_supply,
            'outstanding': outstanding,
            'open_lines': open_lines,
            'supply': supply,
            'work_items': [
                item
                for item in items
                if item.source_kind == 'purchase_order' and item.source_id == po_id
            ],
        }

    state: dict[str, Any] = run_in_async_session(engine, _read)
    return state


@pytest.mark.integration
class TestAPartReceivedOrderCloses:
    def test_closing_keeps_its_receipts_and_marks_the_order_closed(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=60,
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=30,
        )

        closed = client.post(f'{PO_URL}/{order["id"]}/close', headers=po_auth_headers)

        assert closed.status_code == status.HTTP_200_OK, closed.text
        body = closed.json()
        assert body['status'] == 'CLOSED'
        assert float(body['lines'][0]['quantity_ordered']) == 100
        assert float(body['lines'][0]['quantity_received']) == 90

        linked = client.get(
            f'{PO_URL}/{order["id"]}/linked-receipts', headers=po_auth_headers
        )
        assert linked.status_code == status.HTTP_200_OK, linked.text
        receipts = linked.json()['items']
        assert len(receipts) == 2
        assert {receipt['status'] for receipt in receipts} == {'COMPLETED'}

        listed = client.get(
            PO_URL, headers=po_auth_headers, params={'status': 'CLOSED'}
        )
        assert listed.status_code == status.HTTP_200_OK, listed.text
        assert [row['id'] for row in listed.json()['items']] == [order['id']]

    def test_the_remainder_leaves_deliveries_and_the_todo_list(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_org: Any,
        po_user: Any,
        po_partner: Any,
        po_template: Any,
        po_location: Any,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=60,
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=30,
        )
        line_id = UUID(order['lines'][0]['id'])
        common = {
            'org_id': po_org.id,
            'user_id': po_user.id,
            'po_id': UUID(order['id']),
            'line_id': line_id,
            'template_id': po_template.id,
        }

        before = _read_delivery_state(async_engine_fixture, **common)
        assert len(before['open_supply']) == 1
        assert len(before['work_items']) == 1
        assert before['work_items'][0].kind == 'expected_delivery'

        closed = client.post(f'{PO_URL}/{order["id"]}/close', headers=po_auth_headers)
        assert closed.status_code == status.HTTP_200_OK, closed.text

        after = _read_delivery_state(async_engine_fixture, **common)
        assert after['open_supply'] == []
        assert after['outstanding'] == {}
        assert after['open_lines'] == []
        assert after['work_items'] == []
        (supply,) = after['supply']
        assert supply.state == 'cancelled'
        assert float(supply.planned) == 100
        assert float(supply.arrived) == 90
        assert supply.expected == 0

    def test_the_journal_names_who_closed_it_and_what_did_not_arrive(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_org: Any,
        po_user: Any,
        po_partner: Any,
        po_template: Any,
        po_location: Any,
        db_session: Session,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
                name='Widget',
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=60,
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=30,
        )

        closed = client.post(f'{PO_URL}/{order["id"]}/close', headers=po_auth_headers)
        assert closed.status_code == status.HTTP_200_OK, closed.text

        db_session.expire_all()
        entries = db_session.scalars(
            select(AuditLog).where(
                AuditLog.organization_id == po_org.id,
                AuditLog.target_type == 'purchase_order',
                AuditLog.target_id == UUID(order['id']),
                AuditLog.action == 'UPDATE',
            )
        ).all()
        (entry,) = [
            row
            for row in entries
            if (row.snapshot or {}).get('after', {}).get('status') == 'CLOSED'
        ]
        assert entry.user_id == po_user.id
        assert entry.snapshot is not None
        snapshot = entry.snapshot
        assert snapshot['number'] == order['number']
        assert snapshot['before'] == {'status': 'CONFIRMED'}
        assert snapshot['after'] == {'status': 'CLOSED'}
        assert snapshot['not_delivered'] == [{'name': 'Widget', 'quantity': '10'}]

    def test_a_closed_order_still_prints_and_says_it_is_closed(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=60,
        )
        closed = client.post(f'{PO_URL}/{order["id"]}/close', headers=po_auth_headers)
        assert closed.status_code == status.HTTP_200_OK, closed.text

        pdf = client.get(
            f'{PO_URL}/{order["id"]}/pdf',
            headers=po_auth_headers,
            params={'lang': 'pl'},
        )

        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        reader = pypdf.PdfReader(BytesIO(pdf.content))
        text = ''.join(page.extract_text() for page in reader.pages)
        assert 'zamknięte' in text.casefold()

    def test_closing_is_refused_for_an_order_that_is_not_confirmed(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        draft = _create_order(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template.id,
        )
        refused = client.post(f'{PO_URL}/{draft["id"]}/close', headers=po_auth_headers)
        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        assert refused.json()['detail']['code'] == 'PO_CLOSE_INVALID_STATUS'

        completed = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
                quantity=5,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=completed,
            location_id=po_location.id,
            quantity=5,
        )
        refused_completed = client.post(
            f'{PO_URL}/{completed["id"]}/close', headers=po_auth_headers
        )
        assert refused_completed.status_code == status.HTTP_400_BAD_REQUEST, (
            refused_completed.text
        )
        assert refused_completed.json()['detail']['code'] == 'PO_CLOSE_INVALID_STATUS'

    def test_closing_is_refused_while_a_receipt_is_open(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
            ),
        )
        receipt = _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=10,
            complete=False,
        )

        refused = client.post(f'{PO_URL}/{order["id"]}/close', headers=po_auth_headers)

        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        detail = refused.json()['detail']
        assert detail['code'] == 'PO_HAS_OPEN_RECEIPTS'
        assert receipt['number'] in detail['message']

    def test_closing_answers_to_manage(
        self,
        client: TestClient,
        h: Any,
        po_auth_headers: dict[str, str],
        po_org: Any,
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        holder = h.create_user(po_org, email='po-close-writer@example.com', role='user')
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
                quantity=5,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=2,
        )

        refused = client.post(
            f'{PO_URL}/{order["id"]}/close', headers=h.get_auth_headers(holder)
        )
        assert refused.status_code == status.HTTP_403_FORBIDDEN

        manager = h.create_user(
            po_org, email='po-close-manager@example.com', role='manager'
        )
        allowed = client.post(
            f'{PO_URL}/{order["id"]}/close', headers=h.get_auth_headers(manager)
        )
        assert allowed.status_code == status.HTTP_200_OK, allowed.text
        assert allowed.json()['status'] == 'CLOSED'

    def test_cancel_still_refuses_a_part_received_order_and_names_closing(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
        po_location: Any,
    ) -> None:
        order = _confirm(
            client,
            po_auth_headers,
            _create_order(
                client,
                po_auth_headers,
                partner_id=po_partner.id,
                template_id=po_template.id,
            ),
        )
        _receive(
            client,
            po_auth_headers,
            order=order,
            location_id=po_location.id,
            quantity=60,
        )

        refused = client.post(f'{PO_URL}/{order["id"]}/cancel', headers=po_auth_headers)

        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        detail = refused.json()['detail']
        assert detail['code'] == 'PO_CANCEL_RECEIVED_QUANTITIES'
        assert 'close' in detail['message'].lower()
