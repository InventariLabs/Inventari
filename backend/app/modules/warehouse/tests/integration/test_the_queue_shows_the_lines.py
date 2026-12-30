"""A document waiting for approval shows its lines beside the decision."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    ask_to_confirm,
    create_document,
)


@pytest.mark.integration
class TestTheQueueShowsTheLinesOfADocument:
    def test_one_request_carries_quantities_and_prices(
        self,
        client: TestClient,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: Any,
    ) -> None:
        document = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'scheduled_date': '2026-01-08',
                'lines': [
                    {
                        'item_id': str(doc_item.id),
                        'expected_quantity': 10,
                        'unit_price': '75.00',
                    }
                ],
            },
        )
        confirmed = ask_to_confirm(client, doc_auth_headers, document['id'])
        assert confirmed.json()['status'] == 'PENDING_APPROVAL', confirmed.text
        listed = client.get(
            '/api/v1/approvals/requests?target_type=document', headers=doc_auth_headers
        ).json()['items'][0]

        one = client.get(
            f'/api/v1/approvals/requests/{listed["id"]}', headers=doc_auth_headers
        ).json()

        (line,) = one['target_lines']
        assert line['name']
        assert Decimal(line['quantity']) == 10
        assert Decimal(line['unit_price']) == Decimal('75')
        assert one['target_summary']['scheduled_date'] == '2026-01-08'
        assert listed['target_lines'] is None
