"""An amount the product's stock unit rounds to nothing is refused as too fine."""

from __future__ import annotations

from typing import cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    ask_to_complete,
    ask_to_confirm,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('kind', ['OUT', 'SCRAP', 'INT', 'IN', 'ADJUSTMENT'])
def test_part_of_a_gram_of_a_product_kept_in_kilograms(
    client: TestClient,
    h: ModuleTestHelper,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template_with_uom: ProductTemplate,
    kind: str,
) -> None:
    gram = h.get_uom('g')
    receipt = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'IN',
            'partner_id': str(doc_partner.id),
            'target_location_id': str(doc_source_location.id),
            'lines': [
                {
                    'product_template_id': str(doc_template_with_uom.id),
                    'expected_quantity': '1',
                }
            ],
        },
    )
    confirm_document(client, doc_auth_headers, receipt['id'])
    received = complete_document(client, doc_auth_headers, receipt['id'])
    line: dict[str, object] = {
        'product_template_id': str(doc_template_with_uom.id),
        'expected_quantity': '0.4',
        'uom_id': str(gram.id),
    }
    if kind != 'IN':
        line['item_id'] = cast(str, received['lines'][0]['item_id'])
    body: dict[str, object] = {'type': kind, 'lines': [line]}
    if kind in ('OUT', 'SCRAP', 'INT', 'ADJUSTMENT'):
        body['source_location_id'] = str(doc_source_location.id)
    if kind in ('IN', 'INT'):
        body['target_location_id'] = str(doc_target_location.id)
    if kind in ('IN', 'OUT'):
        body['partner_id'] = str(doc_partner.id)
    if kind == 'SCRAP':
        body['reason_code'] = 'DAMAGED'
    document = create_document(client, doc_auth_headers, body)

    response = ask_to_confirm(client, doc_auth_headers, document['id'])
    if response.status_code == status.HTTP_200_OK:
        response = ask_to_complete(client, doc_auth_headers, document['id'])

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'UOM_QUANTITY_TOO_MANY_DECIMAL_PLACES'


def test_a_correction_by_part_of_a_gram(
    client: TestClient,
    h: ModuleTestHelper,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template_with_uom: ProductTemplate,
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
                    'product_template_id': str(doc_template_with_uom.id),
                    'expected_quantity': '500',
                    'uom_id': str(h.get_uom('g').id),
                }
            ],
        },
    )
    confirm_document(client, doc_auth_headers, receipt['id'])
    received = complete_document(client, doc_auth_headers, receipt['id'])

    response = client.post(
        '/api/v1/warehouse/corrections',
        headers=doc_auth_headers,
        json={
            'corrects_document_id': receipt['id'],
            'reason_code': 'DATA_ENTRY_ERROR',
            'lines': [
                {
                    'original_line_number': received['lines'][0]['line_number'],
                    'quantity_delta': '0.4',
                }
            ],
        },
    )
    if response.status_code == status.HTTP_201_CREATED:
        correction = response.json()
        response = ask_to_confirm(client, doc_auth_headers, correction['id'])
        if response.status_code == status.HTTP_200_OK:
            response = ask_to_complete(client, doc_auth_headers, correction['id'])

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'UOM_QUANTITY_TOO_MANY_DECIMAL_PLACES'
