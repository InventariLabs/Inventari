"""A receiving scan sent again under its ``Idempotency-Key`` counts once.

The scanner on the floor names every scan with a key of its own. A scan whose
answer was lost and is sent again under that key is answered with the first
count; the same code scanned again is a new key and a second unit.
"""

import uuid

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


def _receiving(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
) -> str:
    """The scan URL of a receiving session over a confirmed receipt of ten."""
    doc_id = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {'product_template_id': str(template.id), 'expected_quantity': 10}
            ],
        },
    )['id']
    confirm_document(client, headers, doc_id)
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start', headers=headers
    )
    assert start.status_code == 201, start.text
    return f'/api/v1/warehouse/documents/{doc_id}/receiving/{start.json()["id"]}/scan'


def test_a_scan_sent_twice_under_one_key_counts_once_and_a_new_key_counts_again(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
) -> None:
    url = _receiving(
        client, doc_auth_headers, doc_target_location, doc_partner, doc_template
    )
    scan = {'barcode': doc_template.barcode, 'quantity': '1'}
    headers = {**doc_auth_headers, 'Idempotency-Key': uuid.uuid4().hex}

    first = client.post(url, headers=headers, json=scan)
    again = client.post(url, headers=headers, json=scan)

    assert first.status_code == 200, first.text
    assert again.json() == first.json()
    assert again.json()['received_quantity'] == 1.0

    next_scan = client.post(
        url,
        headers={**doc_auth_headers, 'Idempotency-Key': uuid.uuid4().hex},
        json=scan,
    )

    assert next_scan.json()['received_quantity'] == 2.0
