"""An empty default rate still says which rate documents are taxed at."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.organization import Organization

pytestmark = pytest.mark.integration


def test_the_profile_carries_the_country_rate_beside_the_empty_one(
    client: TestClient,
    db_session: Session,
    doc_org: Organization,
    doc_auth_headers: dict[str, str],
) -> None:
    doc_org.country = 'PL'
    db_session.commit()

    response = client.get('/api/v1/warehouse/profile', headers=doc_auth_headers)

    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile['default_tax_rate'] is None
    assert Decimal(profile['country_tax_rate']) == Decimal('23')
