"""A profile setting that cannot be empty is refused by name when sent as ``null``."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

PROFILE = '/api/v1/warehouse/profile'


@pytest.mark.parametrize(
    'field',
    [
        'name',
        'value_tracking_enabled',
        'tax_handling',
        'require_unit_price',
        'confirm_shelf_by_scan',
        'numbering_format',
        'number_padding',
        'default_unit',
        'print_template',
    ],
)
def test_a_required_setting_cannot_be_cleared(
    client: TestClient, doc_auth_headers: dict[str, str], field: str
) -> None:
    before = client.get(PROFILE, headers=doc_auth_headers).json()

    response = client.put(PROFILE, headers=doc_auth_headers, json={field: None})

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
    assert client.get(PROFILE, headers=doc_auth_headers).json() == before


def test_an_optional_setting_still_clears(
    client: TestClient, doc_auth_headers: dict[str, str]
) -> None:
    stated = client.put(
        PROFILE, headers=doc_auth_headers, json={'require_partner_tax_id': True}
    )
    assert stated.status_code == status.HTTP_200_OK, stated.text

    cleared = client.put(
        PROFILE, headers=doc_auth_headers, json={'require_partner_tax_id': None}
    )

    assert cleared.status_code == status.HTTP_200_OK, cleared.text
    assert cleared.json()['require_partner_tax_id'] is None
