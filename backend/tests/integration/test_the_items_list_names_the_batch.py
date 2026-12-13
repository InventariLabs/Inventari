"""The items list names the batch each record holds.

Two records of one product on one shelf differ by their batch, and a list
that leaves it out shows them as the same row.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import anchor_pending_records

pytestmark = pytest.mark.integration


def test_each_record_carries_the_name_of_its_batch(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=test_user.organization_id,
        name='Smoked sausage',
    )
    db_session.add(template)
    lots = [
        StockLot(
            id=uuid.uuid4(),
            organization_id=test_user.organization_id,
            product_template_id=template.id,
            name=name,
        )
        for name in ('B-1', 'B-2')
    ]
    db_session.add_all(lots)
    # The batches are written first: a record names its batch by id alone.
    db_session.flush()
    for lot_id in (lots[0].id, lots[1].id, None):
        db_session.add(
            Item(
                id=uuid.uuid4(),
                organization_id=test_user.organization_id,
                storage_location_id=test_storage_location.id,
                name=template.name,
                template_id=template.id,
                lot_id=lot_id,
                quantity=Decimal('1'),
            )
        )
    anchor_pending_records(db_session)
    db_session.commit()

    response = client.get(
        '/api/v1/items', params={'search': 'Smoked sausage'}, headers=auth_headers
    )

    assert response.status_code == 200, response.text
    names = [row['lot_name'] for row in response.json()['items']]
    assert sorted(names, key=str) == ['B-1', 'B-2', None]
