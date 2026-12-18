"""An asset somebody still holds is not used up or thrown away.

Consuming and discarding take stock off the register, as deleting does, so all
three refuse an asset with an open assignment: the assignment would otherwise
stay open on a record that holds nothing and is filed out of the lists. The
return comes first, and after it every one of them is allowed.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.i18n.service import get_error_message
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from tests.integration._shelf import anchor_pending_records

pytestmark = pytest.mark.integration


def _check_out(client: TestClient, headers: dict[str, str], item: Item) -> str:
    resp = client.post(
        '/api/v1/equipment/assignments',
        headers=headers,
        json={'item_id': str(item.id), 'assigned_to_name': 'Alex Doe'},
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()['id'])


def _exit(client: TestClient, headers: dict[str, str], item: Item, door: str) -> Any:
    return client.patch(
        f'/api/v1/items/{item.id}/{door}',
        headers=headers,
        json={'quantity': 1, 'reason': 'DAMAGED' if door == 'discard' else 'USED'},
    )


def _exits_booked(db: Session, org_id: UUID) -> int:
    return db.execute(
        select(func.count())
        .select_from(ItemHistory)
        .join(Item, Item.id == ItemHistory.item_id)
        .where(
            Item.organization_id == org_id,
            ItemHistory.action.in_([ItemAction.USED.value, ItemAction.DISPOSED.value]),
        )
    ).scalar_one()


def _assert_refused(response: Any) -> None:
    assert response.status_code == 422, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'EQUIPMENT_ASSIGNED'
    assert detail['message'] == get_error_message('equipment_still_assigned', 'en')


@pytest.mark.parametrize('door', ['consume', 'discard'])
class TestLeavingTheRegister:
    def test_a_checked_out_asset_stays_whole(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        eq_storage_location: StorageLocation,
        db_session: Session,
        door: str,
    ) -> None:
        _check_out(client, eq_auth_headers, eq_item)

        _assert_refused(_exit(client, eq_auth_headers, eq_item, door))

        db_session.expire_all()
        assert eq_item.quantity == Decimal('1')
        assert eq_item.storage_location_id == eq_storage_location.id
        assert _exits_booked(db_session, eq_item.organization_id) == 0

    def test_a_returned_asset_may_leave(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        db_session: Session,
        door: str,
    ) -> None:
        """Holds with and without the refusal: it guards only the open
        assignment, not an asset's past ones."""
        assignment_id = _check_out(client, eq_auth_headers, eq_item)
        returned = client.post(
            f'/api/v1/equipment/assignments/{assignment_id}/checkin',
            headers=eq_auth_headers,
            json={},
        )
        assert returned.status_code == 200, returned.text

        response = _exit(client, eq_auth_headers, eq_item, door)

        assert response.status_code == 200, response.text
        db_session.expire_all()
        assert eq_item.quantity == Decimal('0')


class TestOpeningOneOfSeveral:
    def test_a_unit_is_not_split_off_a_checked_out_record_and_used(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_storage_location: StorageLocation,
        db_session: Session,
    ) -> None:
        """The unit used is booked on a new record that nobody holds, so the
        record the assignment names has to be asked before the split."""
        pieces = db_session.execute(
            text("SELECT id FROM uoms WHERE symbol = 'pcs'")
        ).scalar_one()
        card = ProductTemplate(
            id=uuid4(), organization_id=eq_org.id, name='Toner', uom_id=pieces
        )
        db_session.add(card)
        db_session.flush()
        item = Item(
            id=uuid4(),
            organization_id=eq_org.id,
            storage_location_id=eq_storage_location.id,
            name=card.name,
            template_id=card.id,
            uom_id=pieces,
            quantity=Decimal('3'),
            meta_data={'equipment': {'equipment_status': 'AVAILABLE'}},
        )
        db_session.add(item)
        anchor_pending_records(db_session)
        db_session.commit()
        _check_out(client, eq_auth_headers, item)

        response = client.post(
            f'/api/v1/items/{item.id}/use-partially',
            headers=eq_auth_headers,
            json={'left': 0},
        )

        _assert_refused(response)
        db_session.expire_all()
        records = db_session.scalars(
            select(Item).where(Item.template_id == card.id)
        ).all()
        assert [(r.id, r.quantity) for r in records] == [(item.id, Decimal('3'))]
        assert _exits_booked(db_session, eq_org.id) == 0
