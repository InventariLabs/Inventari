"""A process step the database cannot store is refused with a reason."""

from __future__ import annotations

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    'step', ['mix\x00 well', {'text': 'mix\x00 well'}], ids=['bare', 'object']
)
def test_a_step_holding_a_null_character(
    client: TestClient,
    h: ModuleTestHelper,
    mk_org: Organization,
    mk_auth_headers: dict[str, str],
    step: object,
) -> None:
    product = h.create_template(mk_org, name='Bread')

    response = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(product.id),
            'name': 'Bread',
            'process_steps': [step],
        },
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'TEXT_HAS_A_NULL_CHARACTER'
