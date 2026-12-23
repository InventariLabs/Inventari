"""A write-off from a zone takes the record its line names, from that record's shelf.

The person writes off the goods they picked, so a zone source does not split
the line over other shelves: confirmation pins it to the shelf the record
stands on, completion takes from that shelf, and an undo returns the goods
there. A record outside the zone, or a shelf too short to cover the line, is
refused at confirmation.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    ask_to_confirm,
    complete_document,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import shelf_quant, sow


def _shelf(
    db_session: Session,
    org: Organization,
    user: User,
    parent: StorageLocation,
    name: str,
) -> StorageLocation:
    shelf = StorageLocation(
        organization_id=org.id,
        name=name,
        parent_id=parent.id,
        storage_type_id=parent.storage_type_id,
        created_by=user.id,
    )
    db_session.add(shelf)
    db_session.flush()
    return shelf


def _write_off(
    client: TestClient,
    headers: dict[str, str],
    zone: StorageLocation,
    record: Item,
    quantity: int,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'SCRAP',
            'reason_code': 'DAMAGED',
            'source_location_id': str(zone.id),
            'lines': [{'item_id': str(record.id), 'expected_quantity': quantity}],
        },
    )
    return cast(str, created['id'])


@pytest.mark.integration
class TestAWriteOffFromAZoneTakesTheRecordFromItsShelf:
    def test_the_goods_leave_the_records_shelf_and_an_undo_returns_them(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_user: User,
        doc_template: ProductTemplate,
        doc_source_location: StorageLocation,
    ) -> None:
        """An older lot on a sibling shelf stays; both dates taken come back."""
        shelf_a = _shelf(db_session, doc_org, doc_user, doc_source_location, 'Bin A1')
        shelf_b = _shelf(db_session, doc_org, doc_user, doc_source_location, 'Bin B2')
        sow(db_session, async_engine_fixture, doc_org, doc_template, shelf_b.id, '4')
        record = sow(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            shelf_a.id,
            '2',
            expiry_date=date(2099, 1, 1),
        )
        sow(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            shelf_a.id,
            '3',
            expiry_date=date(2099, 6, 1),
        )

        def on(shelf: StorageLocation) -> Decimal:
            db_session.expire_all()
            return shelf_quant(
                db_session, doc_org.id, doc_template.id, shelf.id
            ).quantity

        doc_id = _write_off(client, doc_auth_headers, doc_source_location, record, 4)
        confirmed = confirm_document(client, doc_auth_headers, doc_id)
        assert [line['source_location_id'] for line in confirmed['lines']] == [
            str(shelf_a.id)
        ]
        posted = complete_document(client, doc_auth_headers, doc_id)
        assert {line['executed_location_id'] for line in posted['lines']} == {
            str(shelf_a.id)
        }
        assert len(posted['lines']) == 2
        assert (on(shelf_a), on(shelf_b)) == (Decimal('1'), Decimal('4'))

        undone = client.post(f'{DOCUMENTS}/{doc_id}/undo', headers=doc_auth_headers)
        assert undone.status_code == status.HTTP_200_OK, undone.text
        assert (on(shelf_a), on(shelf_b)) == (Decimal('5'), Decimal('4'))

    @pytest.mark.parametrize('outside_the_zone', [False, True])
    def test_a_line_its_shelf_cannot_serve_is_refused_at_confirmation(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_user: User,
        doc_template: ProductTemplate,
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        outside_the_zone: bool,
    ) -> None:
        """A sibling shelf holding enough does not make up a short or foreign one."""
        shelf_a = _shelf(db_session, doc_org, doc_user, doc_source_location, 'Bin A1')
        shelf_b = _shelf(db_session, doc_org, doc_user, doc_source_location, 'Bin B2')
        sow(db_session, async_engine_fixture, doc_org, doc_template, shelf_b.id, '9')
        record = sow(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            doc_target_location.id if outside_the_zone else shelf_a.id,
            '2',
        )

        doc_id = _write_off(client, doc_auth_headers, doc_source_location, record, 3)
        refused = ask_to_confirm(client, doc_auth_headers, doc_id)

        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        assert (
            client.get(f'{DOCUMENTS}/{doc_id}', headers=doc_auth_headers).json()[
                'status'
            ]
            == 'DRAFT'
        )
