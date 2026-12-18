"""A document keeps the currency its prices were written in.

Changing the organization's currency converts nothing: a draft written before
the change carries amounts in the currency it was written in. Copying it, or
saving its lines, must not stamp those numbers with the organization's new
code — the amounts would then say something the goods never cost.
"""

from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import create_document

API = '/api/v1/warehouse'


def _draft_priced_in_usd(
    client: TestClient,
    headers: dict[str, str],
    target: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
) -> dict[str, Any]:
    """Five units at 8,90 in the currency the organization used then."""
    body = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': '5',
                    'unit_price': '8.90',
                }
            ],
        },
    )
    assert body['currency'] == 'USD'
    assert Decimal(body['total_net']) == Decimal('44.50')
    return body


@pytest.mark.integration
def test_a_duplicate_keeps_the_currency_its_prices_were_written_in(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    doc_org: Organization,
    db_session: Session,
) -> None:
    original = _draft_priced_in_usd(
        client, doc_auth_headers, doc_target_location, doc_partner, doc_template
    )

    doc_org.currency = 'PLN'
    db_session.commit()

    copy = client.post(
        f'{API}/documents/{original["id"]}/duplicate',
        headers=doc_auth_headers,
    )

    assert copy.status_code == status.HTTP_201_CREATED, copy.text
    body = copy.json()
    assert body['currency'] == 'USD'
    assert body['lines'][0]['currency'] == 'USD'
    assert Decimal(body['lines'][0]['unit_price']) == Decimal('8.90')
    assert Decimal(body['total_net']) == Decimal('44.50')


@pytest.mark.integration
def test_saving_the_lines_of_a_former_currency_draft_keeps_its_currency(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    doc_org: Organization,
    db_session: Session,
) -> None:
    draft = _draft_priced_in_usd(
        client, doc_auth_headers, doc_target_location, doc_partner, doc_template
    )

    doc_org.currency = 'PLN'
    db_session.commit()

    saved = client.put(
        f'{API}/documents/{draft["id"]}',
        headers=doc_auth_headers,
        json={
            'lines': [
                {
                    'product_template_id': str(doc_template.id),
                    'expected_quantity': '5',
                    'unit_price': '8.90',
                }
            ]
        },
    )

    assert saved.status_code == status.HTTP_200_OK, saved.text
    body = saved.json()
    assert body['currency'] == 'USD'
    assert body['lines'][0]['currency'] == 'USD'
    assert Decimal(body['lines'][0]['unit_price']) == Decimal('8.90')
    assert Decimal(body['total_net']) == Decimal('44.50')
