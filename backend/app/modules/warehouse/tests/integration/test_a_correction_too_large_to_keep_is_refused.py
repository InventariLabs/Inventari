"""A correction past what the stock columns hold is refused at the door."""

from __future__ import annotations

from typing import Any, cast

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('delta', ['1e12', '-1e12'])
def test_the_correction_is_refused(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    delta: str,
) -> None:
    receipt = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'IN',
            'partner_id': str(doc_partner.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'product_template_id': str(doc_template.id),
                    'expected_quantity': '5',
                }
            ],
        },
    )
    confirm_document(client, doc_auth_headers, receipt['id'])
    received = cast(
        dict[str, Any], complete_document(client, doc_auth_headers, receipt['id'])
    )

    response = client.post(
        '/api/v1/warehouse/corrections',
        headers=doc_auth_headers,
        json={
            'corrects_document_id': receipt['id'],
            'reason_code': 'DATA_ENTRY_ERROR',
            'lines': [
                {
                    'original_line_number': received['lines'][0]['line_number'],
                    'quantity_delta': delta,
                }
            ],
        },
    )

    assert 400 <= response.status_code < 500, response.text
