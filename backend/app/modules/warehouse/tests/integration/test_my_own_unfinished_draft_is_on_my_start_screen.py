"""A person's own unfinished draft is on their start screen until it is done.

A receipt or issue saved but not confirmed is still the work of the person
who typed it: To do shows it to them with the way to continue and to discard
it, and hides it from every other member. Confirming it or throwing it away
takes it off the list.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)

DOCUMENTS = '/api/v1/warehouse/documents'

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _todo(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get(
        '/api/v1/warehouse/todo',
        headers=headers,
        params={'date_to': date.today().isoformat(), 'limit': 50},
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


def _draft_task(section: dict[str, Any], document_id: str) -> dict[str, Any] | None:
    for item in section['items']:
        if item['source_kind'] == 'document' and item['source_id'] == document_id:
            if item['kind'] == 'draft':
                return cast(dict[str, Any], item)
    return None


def _draft_receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    target: StorageLocation,
    template: ProductTemplate,
) -> dict[str, Any]:
    return create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'scheduled_date': date.today().isoformat(),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': '4',
                }
            ],
        },
    )


@pytest.mark.integration
class TestMyOwnDraftIsOnMyStartScreen:
    def test_an_unconfirmed_receipt_is_my_task_until_i_confirm_it(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_user: Any,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        draft = _draft_receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
        )

        todo = _todo(client, doc_auth_headers)
        item = _draft_task(todo['work_items'], draft['id'])
        assert item is not None, todo
        assert item['state'] == 'todo'
        assert item['next_action'] == 'continue_draft'
        assert item['document_type'] == 'IN'
        assert item['document_status'] == 'DRAFT'
        assert item['number'] == draft['number']
        assert Decimal(item['count']) == Decimal('1')
        assert item['assignee_id'] == str(doc_user.id)

        colleague = h.create_user(doc_org, email='colleague@example.com', role='user')
        h.grant_permissions(colleague, ['warehouse:read', 'warehouse:write'])
        theirs = _todo(client, h.get_auth_headers(colleague))
        assert _draft_task(theirs['work_items'], draft['id']) is None
        assert theirs['work_items']['total'] == 0

        confirm_document(client, doc_auth_headers, draft['id'])

        after = _todo(client, doc_auth_headers)
        assert _draft_task(after['work_items'], draft['id']) is None
        assert all(
            task['next_action'] != 'continue_draft'
            for task in after['work_items']['items']
        )
        confirmed = next(
            task
            for task in after['work_items']['items']
            if task['source_id'] == draft['id']
        )
        assert confirmed['next_action'] == 'receive'

    def test_a_member_discards_their_own_draft_and_never_anothers(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        author = h.create_user(doc_org, email='drafter@example.com', role='user')
        h.grant_permissions(author, ['warehouse:read', 'warehouse:write'])
        authored = h.get_auth_headers(author)
        other = h.create_user(doc_org, email='other@example.com', role='user')
        h.grant_permissions(other, ['warehouse:read', 'warehouse:write'])
        others = h.get_auth_headers(other)

        draft = _draft_receipt(
            client,
            authored,
            doc_partner,
            doc_target_location,
            doc_template,
        )

        assert _draft_task(_todo(client, authored)['work_items'], draft['id'])
        assert _draft_task(_todo(client, others)['work_items'], draft['id']) is None

        refused = client.delete(f'{DOCUMENTS}/{draft["id"]}', headers=others)
        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text

        discarded = client.delete(f'{DOCUMENTS}/{draft["id"]}', headers=authored)
        assert discarded.status_code == status.HTTP_204_NO_CONTENT, discarded.text

        after = _todo(client, authored)
        assert _draft_task(after['work_items'], draft['id']) is None
        assert all(
            task['next_action'] != 'continue_draft'
            for task in after['work_items']['items']
        )
