"""Confirming a dispatch holds the batch the dispatch will draw.

A line without a named batch draws by the product's removal strategy when it
is completed, and the hold made at confirmation plans by that same strategy. So a
first-expired-first-out product has the batch that expires first promised to the
dispatch, and the batch the dispatch takes is held for it, not left unprotected
for another document in between.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.stock_lot import StockLot
from app.models.stock_reservation import StockReservation
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._records import shelf_record, sow

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _lot(
    db: Session, org_id: UUID, template_id: UUID, name: str, months: int
) -> StockLot:
    lot = StockLot(
        organization_id=org_id,
        product_template_id=template_id,
        name=name,
        use_by_date=datetime.now(UTC).date() + timedelta(days=30 * months),
    )
    db.add(lot)
    db.flush()
    return lot


@pytest.mark.integration
@pytest.mark.parametrize(
    ('strategy', 'held'), [('FEFO', 'EXPIRES-SOON'), ('FIFO', 'RECEIVED-FIRST')]
)
def test_the_hold_follows_the_products_removal_strategy(
    strategy: str,
    held: str,
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    frozen_clock: time_machine.Traveller,
) -> None:
    template = ModuleTestHelper(db_session).create_template(
        doc_org, name=f'Strategy {uuid4().hex[:6]}'
    )
    template.removal_strategy = strategy
    db_session.commit()
    db_session.refresh(template)

    # Received first, expires last - then received second, expires first. The
    # held clock moves a second between them, so "first" is a fact, not a tie.
    first = _lot(db_session, doc_org.id, template.id, 'RECEIVED-FIRST', 12)
    frozen_clock.shift(timedelta(seconds=1))
    second = _lot(db_session, doc_org.id, template.id, 'EXPIRES-SOON', 3)
    for lot in (first, second):
        frozen_clock.shift(timedelta(seconds=1))
        sow(
            db_session,
            async_engine_fixture,
            doc_org.id,
            template,
            doc_source_location.id,
            Decimal('5'),
            lot_id=lot.id,
        )
    record = shelf_record(db_session, doc_org.id, template.id, doc_source_location.id)
    db_session.commit()

    created = client.post(
        '/api/v1/warehouse/documents',
        headers=doc_auth_headers,
        json={
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': str(record.id),
                    'product_template_id': str(template.id),
                    'expected_quantity': 3,
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    doc_id = UUID(created.json()['id'])
    confirmed = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
    )
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text

    db_session.expire_all()
    rows = db_session.scalars(
        select(StockReservation).where(StockReservation.document_id == doc_id)
    ).all()
    by_name = {'RECEIVED-FIRST': first.id, 'EXPIRES-SOON': second.id}
    assert {row.lot_id for row in rows} == {by_name[held]}


@pytest.mark.integration
def test_the_hold_follows_a_batch_the_line_names(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    frozen_clock: time_machine.Traveller,
) -> None:
    """A dispatch line naming a batch holds that batch, not whichever the
    removal strategy would take first, and the goods then leave that batch."""
    template = ModuleTestHelper(db_session).create_template(
        doc_org, name=f'Named hold {uuid4().hex[:6]}'
    )
    template.removal_strategy = 'FEFO'
    db_session.commit()
    db_session.refresh(template)

    soon = _lot(db_session, doc_org.id, template.id, 'SOON', 3)
    frozen_clock.shift(timedelta(seconds=1))
    late = _lot(db_session, doc_org.id, template.id, 'LATE', 12)
    for lot in (soon, late):
        frozen_clock.shift(timedelta(seconds=1))
        sow(
            db_session,
            async_engine_fixture,
            doc_org.id,
            template,
            doc_source_location.id,
            Decimal('5'),
            lot_id=lot.id,
        )
    record = shelf_record(db_session, doc_org.id, template.id, doc_source_location.id)
    db_session.commit()

    created = client.post(
        '/api/v1/warehouse/documents',
        headers=doc_auth_headers,
        json={
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': str(record.id),
                    'product_template_id': str(template.id),
                    'expected_quantity': 3,
                    'batch_number': 'LATE',
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    doc_id = UUID(created.json()['id'])
    confirmed = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
    )
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text

    db_session.expire_all()
    rows = db_session.scalars(
        select(StockReservation).where(StockReservation.document_id == doc_id)
    ).all()
    assert {row.lot_id for row in rows} == {late.id}

    completed = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete',
        headers=doc_auth_headers,
        json={'complete_as_planned': True},
    )
    assert completed.status_code == status.HTTP_200_OK, completed.text
    db_session.expire_all()
    late_records = db_session.scalars(
        select(Item).where(Item.organization_id == doc_org.id, Item.lot_id == late.id)
    ).all()
    soon_records = db_session.scalars(
        select(Item).where(Item.organization_id == doc_org.id, Item.lot_id == soon.id)
    ).all()
    assert sum(
        (row.quantity or Decimal('0') for row in late_records), Decimal('0')
    ) == Decimal('2')
    assert sum(
        (row.quantity or Decimal('0') for row in soon_records), Decimal('0')
    ) == Decimal('5')


@pytest.mark.integration
def test_a_dispatch_asking_more_than_its_named_batch_holds_is_refused(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    frozen_clock: time_machine.Traveller,
) -> None:
    """Another batch covering the rest does not let the named batch's line
    confirm; the document cannot silently draw from a batch nobody picked."""
    template = ModuleTestHelper(db_session).create_template(
        doc_org, name=f'Named short {uuid4().hex[:6]}'
    )
    template.removal_strategy = 'FEFO'
    db_session.commit()
    db_session.refresh(template)

    soon = _lot(db_session, doc_org.id, template.id, 'SOON', 3)
    frozen_clock.shift(timedelta(seconds=1))
    late = _lot(db_session, doc_org.id, template.id, 'LATE', 12)
    for lot, quantity in ((soon, Decimal('30')), (late, Decimal('20'))):
        frozen_clock.shift(timedelta(seconds=1))
        sow(
            db_session,
            async_engine_fixture,
            doc_org.id,
            template,
            doc_source_location.id,
            quantity,
            lot_id=lot.id,
        )
    record = shelf_record(db_session, doc_org.id, template.id, doc_source_location.id)
    db_session.commit()

    created = client.post(
        '/api/v1/warehouse/documents',
        headers=doc_auth_headers,
        json={
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': str(record.id),
                    'product_template_id': str(template.id),
                    'expected_quantity': 25,
                    'batch_number': 'LATE',
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    doc_id = UUID(created.json()['id'])
    confirmed = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
    )
    assert confirmed.status_code == status.HTTP_400_BAD_REQUEST, confirmed.text
