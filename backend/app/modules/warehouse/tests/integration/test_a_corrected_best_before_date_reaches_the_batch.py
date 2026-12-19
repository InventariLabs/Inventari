"""Correcting a best-before date on a record restates its batch.

A batch owns the date stock rules read first: FEFO orders by it and the draw
refuses a batch past it. A record of a batch carries a copy, so editing that
copy restates the batch through the same path a receipt's conflicting date
uses and journals the choice. When stock cannot be issued because its batch
is past its date, the refusal says that instead of reporting nothing there.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

DOCUMENTS = '/api/v1/warehouse/documents'
ITEMS = '/api/v1/items'


def _today() -> date:
    return datetime.now(UTC).date()


def _receive_batch(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    shelf: StorageLocation,
    template: ProductTemplate,
    expiry: date,
) -> None:
    response = client.post(
        f'{DOCUMENTS}/post',
        headers=headers,
        json={
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': 8,
                    'batch_number': 'L-077',
                    'expiry_date': expiry.isoformat(),
                }
            ],
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text


def _record(db: Session, template: ProductTemplate) -> Item:
    db.expire_all()
    item = db.scalars(
        select(Item).where(
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    return item


def _issue_one(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    template: ProductTemplate,
    record_id: Any,
) -> Any:
    return client.post(
        f'{DOCUMENTS}/post',
        headers=headers,
        json={
            'type': 'INTERNAL_OUT',
            'source_location_id': str(shelf.id),
            'lines': [
                {
                    'item_id': str(record_id),
                    'product_template_id': str(template.id),
                    'expected_quantity': 1,
                }
            ],
        },
    )


@pytest.fixture
def fefo_template(
    db_session: Session, doc_template: ProductTemplate
) -> ProductTemplate:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    return doc_template


class TestCorrectingTheRecordDate:
    def test_the_corrected_date_reaches_the_batch_and_the_issue_succeeds(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_source_location: StorageLocation,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        past = _today() - timedelta(days=30)
        corrected = _today() + timedelta(days=90)
        _receive_batch(
            client,
            doc_auth_headers,
            doc_partner,
            doc_source_location,
            fefo_template,
            past,
        )
        record = _record(db_session, fefo_template)
        record_id, lot_id = record.id, record.lot_id
        assert lot_id is not None

        edited = client.put(
            f'{ITEMS}/{record_id}',
            headers=doc_auth_headers,
            json={'expiry_date': corrected.isoformat()},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text
        assert edited.json()['expiry_date'] == corrected.isoformat()

        db_session.expire_all()
        lot = db_session.get(StockLot, lot_id)
        assert lot is not None and lot.expiry_date == corrected
        stored = db_session.get(Item, record_id)
        assert stored is not None and stored.expiry_date == corrected
        [logged] = db_session.scalars(
            select(AuditLog).where(
                AuditLog.target_id == lot_id,
                AuditLog.reason == 'lot_expiry_chosen',
            )
        ).all()
        assert logged.snapshot == {
            'lot_name': 'L-077',
            'previous_expiry_date': past.isoformat(),
            'expiry_date': corrected.isoformat(),
            'rejected_expiry_date': None,
            'document_number': None,
        }

        issued = _issue_one(
            client, doc_auth_headers, doc_source_location, fefo_template, record_id
        )
        assert issued.status_code == status.HTTP_201_CREATED, issued.text
        db_session.expire_all()
        stored = db_session.get(Item, record_id)
        assert stored is not None and stored.quantity == Decimal('7')

    def test_a_bulk_corrected_date_reaches_the_batch_too(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_source_location: StorageLocation,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        _receive_batch(
            client,
            doc_auth_headers,
            doc_partner,
            doc_source_location,
            fefo_template,
            _today() - timedelta(days=30),
        )
        record = _record(db_session, fefo_template)
        record_id, lot_id = record.id, record.lot_id
        assert lot_id is not None
        corrected = _today() + timedelta(days=90)

        edited = client.patch(
            f'{ITEMS}/bulk',
            headers=doc_auth_headers,
            json={
                'item_ids': [str(record_id)],
                'update_data': {'expiry_date': corrected.isoformat()},
            },
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text

        db_session.expire_all()
        lot = db_session.get(StockLot, lot_id)
        assert lot is not None and lot.expiry_date == corrected
        issued = _issue_one(
            client, doc_auth_headers, doc_source_location, fefo_template, record_id
        )
        assert issued.status_code == status.HTTP_201_CREATED, issued.text

    def test_clearing_the_records_date_clears_the_batchs_date_too(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_source_location: StorageLocation,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        _receive_batch(
            client,
            doc_auth_headers,
            doc_partner,
            doc_source_location,
            fefo_template,
            _today() + timedelta(days=30),
        )
        record = _record(db_session, fefo_template)
        record_id, lot_id = record.id, record.lot_id
        assert lot_id is not None

        edited = client.put(
            f'{ITEMS}/{record_id}',
            headers=doc_auth_headers,
            json={'expiry_date': None},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text
        assert edited.json()['expiry_date'] is None

        db_session.expire_all()
        lot = db_session.get(StockLot, lot_id)
        assert lot is not None and lot.expiry_date is None
        stored = db_session.get(Item, record_id)
        assert stored is not None and stored.expiry_date is None

    def test_a_record_with_its_own_date_keeps_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_org: Organization,
        doc_partner: Partner,
        doc_source_location: StorageLocation,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        past = _today() - timedelta(days=30)
        corrected = _today() + timedelta(days=90)
        _receive_batch(
            client,
            doc_auth_headers,
            doc_partner,
            doc_source_location,
            fefo_template,
            past,
        )
        record = _record(db_session, fefo_template)
        record_id, lot_id = record.id, record.lot_id
        assert lot_id is not None
        own_date = _today() + timedelta(days=5)
        own = Item(
            organization_id=doc_org.id,
            storage_location_id=doc_source_location.id,
            template_id=fefo_template.id,
            name=fefo_template.name,
            quantity=Decimal('1'),
            lot_id=lot_id,
            expiry_date=own_date,
        )
        db_session.add(own)
        db_session.commit()
        own_id = own.id

        edited = client.put(
            f'{ITEMS}/{record_id}',
            headers=doc_auth_headers,
            json={'expiry_date': corrected.isoformat()},
        )
        assert edited.status_code == status.HTTP_200_OK, edited.text

        db_session.expire_all()
        lot = db_session.get(StockLot, lot_id)
        assert lot is not None and lot.expiry_date == corrected
        stored = db_session.get(Item, own_id)
        assert stored is not None and stored.expiry_date == own_date


class TestARefusalCausedByExpiredStock:
    def test_it_says_the_stock_is_past_its_date(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_source_location: StorageLocation,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        _receive_batch(
            client,
            doc_auth_headers,
            doc_partner,
            doc_source_location,
            fefo_template,
            _today() - timedelta(days=30),
        )
        record = _record(db_session, fefo_template)
        record_id = record.id

        refused = _issue_one(
            client, doc_auth_headers, doc_source_location, fefo_template, record_id
        )

        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        detail = cast(dict[str, Any], refused.json()['detail'])
        assert detail['code'] == 'DOCUMENT_INSUFFICIENT_STOCK_EXPIRED'
        assert 'past its date' in cast(str, detail['message'])
        assert fefo_template.name in cast(str, detail['message'])
        db_session.expire_all()
        stored = db_session.get(Item, record_id)
        assert stored is not None and stored.quantity == Decimal('8')
