"""A count that changes the stock leaves one adjustment in the register.

Closing a count corrected each record straight away and left nothing in the
documents register: the office saw stock change with no document behind it,
while every receipt, issue and move had one. The differences now go there as
one stock adjustment — numbered, completed, its lines the signed differences —
written in the same transaction as the stock it describes. The count has
already moved the goods, so the document moves nothing: the stock changes
once, by the count.

A count that changed nothing leaves no document (the report says so), and
with the warehouse module off the count closes exactly as it always did.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from typing import Any, cast
from uuid import UUID

import pytest
import time_machine
from fastapi import status
from pypdf import PdfReader
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.stock_takes.models import StockTake, StockTakeItem, StockTakeStatus
from app.modules.warehouse.models import Document
from tests.integration._shelf import post_on_shelf

_WITH_DOCUMENTS = [
    'core',
    'items',
    'locations',
    'categories',
    'stock_takes',
    'warehouse',
]


def _org(db_session: Session, modules: list[str]) -> tuple[Organization, User]:
    helper = ModuleTestHelper(db_session)
    org = helper.create_org('Counted Shop', modules)
    return org, helper.create_user(org, email='counter@example.com')


def _shelf(db_session: Session, org: Organization, user: User) -> StorageLocation:
    helper = ModuleTestHelper(db_session)
    storage_type = helper.create_storage_type('Shelf', 'SHELF', organization_id=org.id)
    return helper.create_storage_location(org, storage_type, user, name='Shelf A')


def _record(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    template: ProductTemplate,
    shelf: StorageLocation,
    quantity: int,
) -> Item:
    record = post_on_shelf(client, headers, template, shelf.id, quantity)
    db_session.expire_all()
    item = db_session.get(Item, UUID(record['id']))
    assert item is not None
    return item


def _count(
    db_session: Session,
    org: Organization,
    user: User,
    shelf: StorageLocation,
    rows: list[tuple[Item, int, int]],
) -> UUID:
    """A count of the shelf with each record held and counted as given."""
    stock_take = StockTake(
        user_id=user.id,
        organization_id=org.id,
        storage_location_id=shelf.id,
        name='Shelf A, Monday',
        status=StockTakeStatus.IN_PROGRESS,
    )
    db_session.add(stock_take)
    db_session.flush()
    for item, held, counted in rows:
        db_session.add(
            StockTakeItem(
                stock_take_id=stock_take.id,
                item_id=item.id,
                item_name=item.name,
                uom_id=item.uom_id,
                system_quantity=Decimal(held),
                counted_quantity=Decimal(counted),
                storage_location_id=shelf.id,
            )
        )
    db_session.commit()
    return stock_take.id


def _close(
    client: TestClient, headers: dict[str, str], take_id: UUID
) -> dict[str, Any]:
    response = client.post(
        f'/api/v1/stock-takes/{take_id}/complete',
        headers=headers,
        json={'apply_adjustments': True, 'force_over_tolerance': True},
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


def _held(db_session: Session, item: Item) -> Decimal:
    record = db_session.get(Item, item.id)
    assert record is not None
    return Decimal(record.quantity)


def _documents(db_session: Session, org: Organization) -> list[Document]:
    db_session.expire_all()
    return list(
        db_session.execute(select(Document).where(Document.organization_id == org.id))
        .scalars()
        .all()
    )


@pytest.mark.integration
class TestACountPostsItsDifferencesAsOneDocument:
    def test_the_record_reprints_the_company_and_shelf_of_the_day_it_was_closed(
        self, client: TestClient, db_session: Session
    ) -> None:
        org, user = _org(db_session, _WITH_DOCUMENTS)
        org.name = 'Original Company Ltd'
        org.tax_id = 'PL1234567890'
        org.address = {'street': 'Old Street 1', 'city': 'Oldtown'}
        db_session.commit()
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        rice = _record(
            client,
            headers,
            db_session,
            ModuleTestHelper(db_session).create_template(org, name='Rice'),
            shelf,
            10,
        )
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 8)])
        report = _close(client, headers, take_id)

        org.name = 'Moved Company Ltd'
        org.tax_id = 'PL9999999999'
        org.address = {'street': 'New Street 99', 'city': 'Newtown'}
        shelf.name = 'Renamed Shelf'
        db_session.commit()

        pdf = client.get(
            f'/api/v1/warehouse/documents/{report["adjustment_document_id"]}/pdf',
            headers=headers,
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        reader = PdfReader(BytesIO(pdf.content))
        text = ' '.join(
            ' '.join((page.extract_text() or '') for page in reader.pages).split()
        )
        assert 'Original Company Ltd' in text
        assert 'PL1234567890' in text
        assert 'Old Street 1' in text
        assert 'Shelf A' in text
        assert 'Moved Company Ltd' not in text
        assert 'PL9999999999' not in text
        assert 'New Street 99' not in text
        assert 'Renamed Shelf' not in text

    def test_the_differences_count_from_the_moment_the_count_was_closed(
        self,
        client: TestClient,
        db_session: Session,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        # The adjustment in the register is dated that day, but the count moved the
        # goods itself: a report about an hour before it still has what was held then.
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        template = ModuleTestHelper(db_session).create_template(org, name='Rice')
        rice = _record(client, headers, db_session, template, shelf, 10)
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 8)])
        frozen_clock.shift(timedelta(minutes=1))
        before = datetime.now(UTC)
        frozen_clock.shift(timedelta(minutes=1))

        _close(client, headers, take_id)

        def held(instant: datetime) -> Decimal:
            response = client.get(
                '/api/v1/stock-as-of',
                headers=headers,
                params={'as_of': instant.isoformat()},
            )
            assert response.status_code == status.HTTP_200_OK, response.text
            return Decimal(response.json()['items'][0]['quantity'])

        assert held(before) == Decimal('10')
        assert held(datetime.now(UTC)) == Decimal('8')

    def test_the_differences_become_one_completed_adjustment(
        self, client: TestClient, db_session: Session
    ) -> None:
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        helper = ModuleTestHelper(db_session)
        rice = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Rice'),
            shelf,
            10,
        )
        oil = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Oil'),
            shelf,
            4,
        )
        salt = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Salt'),
            shelf,
            5,
        )
        take_id = _count(
            db_session, org, user, shelf, [(rice, 10, 8), (oil, 4, 6), (salt, 5, 5)]
        )

        report = _close(client, headers, take_id)

        documents = _documents(db_session, org)
        assert len(documents) == 1
        document = documents[0]
        assert document.type == 'ADJUSTMENT'
        assert document.status == 'COMPLETED'
        assert document.stock_already_applied is True
        assert document.target_location_id == shelf.id
        assert not document.number.startswith('DRAFT')
        assert sorted((line.name, line.done_quantity) for line in document.lines) == [
            ('Oil', Decimal('2')),
            ('Rice', Decimal('-2')),
        ]
        assert report['adjustment_document_id'] == str(document.id)
        assert report['adjustment_document_number'] == document.number

        # The report read later names the same document.
        again = client.get(f'/api/v1/stock-takes/{take_id}/report', headers=headers)
        assert again.status_code == status.HTTP_200_OK, again.text
        assert again.json()['adjustment_document_number'] == document.number

        # The stock moved once — by the count, not again by the document —
        # and its movements name the document, which can show them.
        assert _held(db_session, rice) == Decimal('8')
        assert _held(db_session, oil) == Decimal('6')
        corrections = (
            db_session.execute(
                select(StockMove).where(
                    StockMove.reference_type == 'document',
                    StockMove.reference_id == document.id,
                )
            )
            .scalars()
            .all()
        )
        assert len(corrections) == 2

    def test_a_count_that_changed_nothing_leaves_no_document(
        self, client: TestClient, db_session: Session
    ) -> None:
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        rice = _record(
            client,
            headers,
            db_session,
            ModuleTestHelper(db_session).create_template(org, name='Rice'),
            shelf,
            10,
        )
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 10)])

        report = _close(client, headers, take_id)

        assert _documents(db_session, org) == []
        assert report['adjustment_document_id'] is None
        assert report['discrepancies'] == 0
        assert report['status'] == 'completed'

    def test_without_the_warehouse_module_the_count_closes_as_before(
        self, client: TestClient, db_session: Session
    ) -> None:
        org, user = _org(
            db_session, ['core', 'items', 'locations', 'categories', 'stock_takes']
        )
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        rice = _record(
            client,
            headers,
            db_session,
            ModuleTestHelper(db_session).create_template(org, name='Rice'),
            shelf,
            10,
        )
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 7)])

        report = _close(client, headers, take_id)

        assert _documents(db_session, org) == []
        assert report['adjustment_document_id'] is None
        assert _held(db_session, rice) == Decimal('7')
        # With no document, the movement names the count, as it always did.
        db_session.expire_all()
        references = {
            (move.reference_type, move.reference_id)
            for move in db_session.execute(select(StockMove)).scalars()
            if move.reference_type != 'item'
        }
        assert references == {('adjustment', take_id)}

    def test_a_line_carries_what_the_counter_wrote_not_the_reason_code(
        self, client: TestClient, db_session: Session
    ) -> None:
        # The document page prints a line's note as it stands, so a reason
        # code there reads "SYSTEM_ERROR"; the code travels under this
        # module's key, which the page names in the reader's language.
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        helper = ModuleTestHelper(db_session)
        rice = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Rice'),
            shelf,
            10,
        )
        oil = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Oil'),
            shelf,
            4,
        )
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 8), (oil, 4, 6)])
        for row in db_session.execute(
            select(StockTakeItem).where(StockTakeItem.stock_take_id == take_id)
        ).scalars():
            row.discrepancy_reason_code = 'SYSTEM_ERROR'
            if row.item_id == oil.id:
                row.discrepancy_reason = 'Two boxes behind the bin'
                row.notes = 'Bruised apples'
            else:
                row.notes = 'Dented box'
        db_session.commit()

        _close(client, headers, take_id)

        (document,) = _documents(db_session, org)
        assert sorted((line.name, line.notes) for line in document.lines) == [
            ('Oil', 'Two boxes behind the bin — Bruised apples'),
            ('Rice', 'Dented box'),
        ]
        picked = {'stock_takes': {'discrepancy_reason_code': 'SYSTEM_ERROR'}}
        assert [line.meta_data for line in document.lines] == [picked, picked]

    @pytest.mark.usefixtures('frozen_clock')
    def test_a_line_carries_the_expiry_date_of_the_record_it_corrects(
        self, client: TestClient, db_session: Session
    ) -> None:
        # Records of one product differ by their dates, so without it the
        # lines of one product read alike.
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        milk = _record(
            client,
            headers,
            db_session,
            ModuleTestHelper(db_session).create_template(org, name='Oat drink'),
            shelf,
            10,
        )
        expiry = date.today() + timedelta(days=90)
        milk.expiry_date = expiry
        db_session.commit()
        take_id = _count(db_session, org, user, shelf, [(milk, 10, 8)])

        _close(client, headers, take_id)

        (document,) = _documents(db_session, org)
        assert [(line.expiry_date, line.meta_data) for line in document.lines] == [
            (expiry, None)
        ]

    def test_a_line_names_the_location_the_difference_was_counted_on(
        self, client: TestClient, db_session: Session
    ) -> None:
        # A count covers its location and everything below it. The line has to
        # say where the stock it corrects stands — the shelf below, not the
        # rack the count was opened on — or the document's location and its
        # movements tell two stories.
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        rack = _shelf(db_session, org, user)
        helper = ModuleTestHelper(db_session)
        storage_type = helper.create_storage_type('Bin', 'BIN', organization_id=org.id)
        below = helper.create_storage_location(org, storage_type, user, name='Bin 1')
        below.parent_id = rack.id
        db_session.commit()
        rice = _record(
            client,
            headers,
            db_session,
            helper.create_template(org, name='Rice'),
            below,
            10,
        )
        take_id = _count(db_session, org, user, rack, [(rice, 10, 8)])
        db_session.execute(
            update(StockTakeItem)
            .where(StockTakeItem.stock_take_id == take_id)
            .values(storage_location_id=below.id)
        )
        db_session.commit()

        _close(client, headers, take_id)

        (document,) = _documents(db_session, org)
        assert document.target_location_id == rack.id
        assert [line.target_location_id for line in document.lines] == [below.id]

    def test_the_register_copy_journals_no_machine_key(
        self, client: TestClient, db_session: Session
    ) -> None:
        # The adjustment keeps ``stock_take:<id>`` as its reference so the
        # register can find the count; the journal row is read by people, and
        # an id nobody can follow says nothing they came for.
        org, user = _org(db_session, _WITH_DOCUMENTS)
        headers = ModuleTestHelper(db_session).get_auth_headers(user)
        shelf = _shelf(db_session, org, user)
        rice = _record(
            client,
            headers,
            db_session,
            ModuleTestHelper(db_session).create_template(org, name='Rice'),
            shelf,
            10,
        )
        take_id = _count(db_session, org, user, shelf, [(rice, 10, 8)])

        report = _close(client, headers, take_id)

        db_session.expire_all()
        entry = db_session.scalars(
            select(AuditLog).where(
                AuditLog.organization_id == org.id,
                AuditLog.target_type == 'document',
                AuditLog.target_id == UUID(report['adjustment_document_id']),
            )
        ).one()
        snapshot = entry.snapshot or {}
        assert 'external_reference' not in snapshot
        assert f'stock_take:{take_id}' not in str(snapshot)
