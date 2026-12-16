"""The journal names the customer and who acted behind every link event."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link.tests.conftest import API, PUBLIC, issue

from ._page import bearer, sent

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

CUSTOMER_ACTOR = {'type': 'customer_link'}


def _entries(h: ModuleTestHelper, org_id: UUID, target_type: str) -> list[AuditLog]:
    h.db.expire_all()
    return list(
        h.db.query(AuditLog)
        .filter(
            AuditLog.organization_id == org_id,
            AuditLog.target_type == target_type,
        )
        .order_by(AuditLog.created_at, AuditLog.id)
        .all()
    )


def _snapshot(entry: AuditLog) -> dict[str, Any]:
    assert entry.snapshot is not None
    return entry.snapshot


class TestTheJournalNamesTheCustomerAndWhoActed:
    def test_every_link_event_names_the_customer_and_the_seller(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        outbox: list[dict],
    ) -> None:
        issue(client, headers, customer, send=True)
        issue(client, headers, customer)
        switched = client.delete(f'{API}/partners/{customer.id}/link', headers=headers)
        assert switched.status_code == 204, switched.text

        entries = _entries(h, sales_org.id, 'order_link')
        by_act = {_snapshot(entry)['act']: entry for entry in entries}
        assert set(by_act) == {'issued', 'sent', 'replaced', 'switched_off'}
        for entry in entries:
            assert _snapshot(entry)['name'] == customer.name
            assert entry.user_id == sales_user.id
            assert entry.meta_data is None

    def test_customer_actions_say_they_came_through_the_customers_link(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        first = sent(client, token, (syrup, '1'))
        second = sent(client, token, (syrup, '1'))
        withdrawn = client.post(
            f'{PUBLIC}/orders/{second["order_id"]}/withdraw',
            headers=bearer(token),
        )
        assert withdrawn.status_code == 200, withdrawn.text

        entries = _entries(h, sales_org.id, 'order_link')
        received = next(
            entry
            for entry in entries
            if _snapshot(entry)['act'] == 'order_received'
            and _snapshot(entry).get('number') == first['number']
        )
        assert _snapshot(received)['name'] == customer.name
        assert received.user_id is None
        assert received.meta_data == {
            'actor': CUSTOMER_ACTOR,
            'ip': 'testclient',
        }

        taken = next(
            entry
            for entry in entries
            if _snapshot(entry)['act'] == 'order_withdrawn'
            and _snapshot(entry).get('number') == second['number']
        )
        assert _snapshot(taken)['name'] == customer.name
        assert taken.user_id is None
        assert taken.meta_data == {'actor': CUSTOMER_ACTOR}

    def test_a_customer_resend_names_the_link_and_the_customer(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        outbox: list[dict],
    ) -> None:
        previous = issue(client, headers, customer)
        issue(client, headers, customer)
        response = client.post(f'{PUBLIC}/resend', headers=bearer(previous))
        assert response.status_code == 200, response.text

        entries = _entries(h, sales_org.id, 'order_link')
        resent = next(entry for entry in entries if _snapshot(entry)['act'] == 'sent')
        assert _snapshot(resent)['name'] == customer.name
        assert resent.user_id is None
        assert resent.meta_data == {'actor': CUSTOMER_ACTOR}

    def test_saving_the_settings_names_the_person_who_saved_them(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
    ) -> None:
        saved = client.put(
            f'{API}/settings',
            headers=headers,
            json={
                'cutoff_hour': 17,
                'availability': 'exact',
                'contact_email': 'orders@example.com',
            },
        )
        assert saved.status_code == 200, saved.text

        entries = _entries(h, sales_org.id, 'module')
        entry = next(e for e in entries if _snapshot(e).get('name') == 'order_link')
        assert entry.user_id == sales_user.id
        assert entry.meta_data is None
        after = _snapshot(entry)['after']
        assert after['cutoff_hour'] == 17
        assert after['availability'] == 'exact'
        assert after['contact_email'] == 'orders@example.com'
