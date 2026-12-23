"""Goods received without a date take the one their card's sealed days propose.

A product card may say how many days its goods keep sealed. A receipt line
that names no date is dated from the day the goods arrive plus those days,
and the line carries that date as well as the record, so the document says
what was received. A date the line names is kept; a card with no number, and
a batch already on record, propose nothing.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import DocumentLine
from app.modules.warehouse.tests.integration._documents import (
    ask_to_complete,
    confirm_document,
    create_document,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _today() -> date:
    return datetime.now(UTC).date()


def _receive(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    shelf: StorageLocation,
    template: ProductTemplate,
    **line: Any,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': 4,
                    **line,
                }
            ],
        },
    )
    doc_id = cast(str, created['id'])
    confirm_document(client, headers, doc_id)
    completed = ask_to_complete(client, headers, doc_id)
    assert completed.status_code == status.HTTP_200_OK, completed.text
    return doc_id


def _confirmed_receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    shelf: StorageLocation,
    template: ProductTemplate,
    **line: str,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': 4,
                    **line,
                }
            ],
        },
    )
    doc_id = cast(str, created['id'])
    confirm_document(client, headers, doc_id)
    return doc_id


def _dates(
    db: Session, org: Organization, template: ProductTemplate, doc_id: str
) -> tuple[date | None, date | None]:
    db.expire_all()
    record = db.scalars(
        select(Item).where(
            Item.organization_id == org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    line = db.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    return record.expiry_date, line.expiry_date


def _card(
    db: Session, h: ModuleTestHelper, org: Organization, days: int | None
) -> ProductTemplate:
    template = h.create_template(org, name='Oat milk')
    template.shelf_life_days = days
    db.commit()
    return template


@pytest.mark.parametrize(
    ('days', 'typed', 'expected'),
    [
        (30, None, 30),
        (30, 5, 5),
        (None, None, None),
    ],
    ids=['proposed-by-the-card', 'typed-on-the-line', 'no-number-on-the-card'],
)
def test_a_line_without_a_date_takes_the_cards_sealed_days(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
    days: int | None,
    typed: int | None,
    expected: int | None,
) -> None:
    template = _card(db_session, h, doc_org, days)
    line = {} if typed is None else {'expiry_date': str(_today() + timedelta(typed))}

    doc_id = _receive(
        client, doc_auth_headers, doc_partner, doc_target_location, template, **line
    )

    day = None if expected is None else _today() + timedelta(days=expected)
    assert _dates(db_session, doc_org, template, doc_id) == (day, day)


@pytest.mark.parametrize(
    ('days', 'expected'),
    [(730, 730), (None, None)],
    ids=['card-names-days', 'card-names-none'],
)
def test_the_receiving_session_offers_the_date_the_card_proposes(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
    days: int | None,
    expected: int | None,
) -> None:
    """The date the card proposes is handed to the screen, not hidden at posting."""
    template = _card(db_session, h, doc_org, days)
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text

    proposed = start.json()['lines'][0]['proposed_expiry_date']
    expected_date = (
        None if expected is None else str(_today() + timedelta(days=expected))
    )
    assert proposed == expected_date


def test_the_receiving_session_tells_a_named_date_from_a_proposed_one(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """A lot and date written on the receipt are not passed off as a proposal."""
    template = _card(db_session, h, doc_org, 730)
    named = str(_today() + timedelta(days=45))
    doc_id = _confirmed_receipt(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        template,
        batch_number='PAPER-1',
        expiry_date=named,
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text

    line = start.json()['lines'][0]
    assert line['batch_number'] == 'PAPER-1'
    assert line['expiry_date'] == named
    assert line['proposed_expiry_date'] is None


def test_a_changed_date_and_lot_typed_on_the_card_are_what_is_posted(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """A date or lot chosen on the screen reaches the document and the stock."""
    template = _card(db_session, h, doc_org, 730)
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    changed = _today() + timedelta(days=10)

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-9',
            'expiry_date': changed.isoformat(),
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'

    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    lot = db_session.get(StockLot, record.lot_id)
    assert record.expiry_date == changed
    assert lot is not None
    assert lot.name == 'B-9'
    assert lot.expiry_date == changed
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert doc_line.batch_number == 'B-9'
    assert doc_line.expiry_date == changed


def test_a_batch_already_on_record_keeps_its_own_date(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    template = _card(db_session, h, doc_org, 30)
    batch_date = _today() + timedelta(days=12)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=batch_date,
        )
    )
    db_session.commit()

    doc_id = _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        template,
        batch_number='B-7',
    )

    assert _dates(db_session, doc_org, template, doc_id) == (batch_date, None)


def test_the_receive_form_previews_the_cards_proposed_date(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    template = _card(db_session, h, doc_org, 730)
    batch_date = _today() + timedelta(days=12)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=batch_date,
        )
    )
    db_session.commit()

    def proposed(batch_number: str | None) -> str | None:
        response = client.post(
            '/api/v1/warehouse/putaway/preview',
            headers=doc_auth_headers,
            json={
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(template.id),
                        'quantity': '1',
                        **({'batch_number': batch_number} if batch_number else {}),
                    }
                ],
            },
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        return cast(str | None, response.json()[0]['proposed_expiry_date'])

    proposed_date = str(_today() + timedelta(days=730))
    assert proposed(None) == proposed_date
    assert proposed('B-9') == proposed_date
    assert proposed('B-7') is None


def test_a_cleared_date_is_saved_as_no_date(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    template = _card(db_session, h, doc_org, 730)
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    assert line['proposed_expiry_date'] == str(_today() + timedelta(days=730))

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-9',
            'expiry_date': None,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    reread = client.get(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}',
        headers=doc_auth_headers,
    )
    assert reread.status_code == status.HTTP_200_OK, reread.text
    assert reread.json()['lines'][0]['proposed_expiry_date'] is None

    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert record.expiry_date is None
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('B-9', None)
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == ('B-9', None)


def test_a_cleared_date_on_the_receipt_is_saved_as_no_date(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    template = _card(db_session, h, doc_org, 730)
    named = _today() + timedelta(days=45)
    doc_id = _confirmed_receipt(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        template,
        batch_number='PAPER-1',
        expiry_date=named.isoformat(),
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    assert (line['batch_number'], line['expiry_date']) == (
        'PAPER-1',
        named.isoformat(),
    )

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'PAPER-1',
            'expiry_date': None,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    reread = client.get(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}',
        headers=doc_auth_headers,
    )
    assert reread.status_code == status.HTTP_200_OK, reread.text
    assert reread.json()['lines'][0]['expiry_date'] is None
    assert reread.json()['lines'][0]['proposed_expiry_date'] is None

    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert record.expiry_date is None
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('PAPER-1', None)
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == ('PAPER-1', None)


def test_a_known_lot_does_not_take_the_suggested_date(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    template = _card(db_session, h, doc_org, 730)
    batch_date = _today() + timedelta(days=12)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=batch_date,
        )
    )
    db_session.commit()
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    assert line['proposed_expiry_date'] == str(_today() + timedelta(days=730))

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-7',
            'expiry_date': None,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert record.expiry_date == batch_date
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('B-7', batch_date)
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == ('B-7', None)


def test_a_suggested_date_on_a_new_lot_is_kept(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """A card's suggestion becomes the date of a new lot when confirmed."""
    template = _card(db_session, h, doc_org, 730)
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    proposed = str(_today() + timedelta(days=730))
    assert line['proposed_expiry_date'] == proposed

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-9',
            'expiry_date': proposed,
            'expiry_suggested': True,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('B-9', _today() + timedelta(days=730))
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == (
        'B-9',
        _today() + timedelta(days=730),
    )


def test_a_suggested_date_on_a_lot_already_on_record_is_ignored(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """Typing a lot already on record drops the suggestion instead of asking."""
    template = _card(db_session, h, doc_org, 730)
    batch_date = _today() + timedelta(days=12)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=batch_date,
        )
    )
    db_session.commit()
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    proposed = str(_today() + timedelta(days=730))
    assert line['proposed_expiry_date'] == proposed

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-7',
            'expiry_date': proposed,
            'expiry_suggested': True,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert record.expiry_date == batch_date
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('B-7', batch_date)
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == ('B-7', None)


def test_a_stated_date_on_a_lot_already_on_record_is_still_asked(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """Only a date marked as a suggestion is ignored for a known lot."""
    template = _card(db_session, h, doc_org, 730)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=_today() + timedelta(days=12),
        )
    )
    db_session.commit()
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    proposed = str(_today() + timedelta(days=730))

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'batch_number': 'B-7',
            'expiry_date': proposed,
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'lot_expiry_conflict'


def test_a_suggested_date_on_a_known_lot_part_is_ignored(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
) -> None:
    """A count shared out by lot ignores the suggestion for a known lot too."""
    template = _card(db_session, h, doc_org, 730)
    batch_date = _today() + timedelta(days=12)
    db_session.add(
        StockLot(
            organization_id=doc_org.id,
            product_template_id=template.id,
            name='B-7',
            expiry_date=batch_date,
        )
    )
    db_session.commit()
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_partner, doc_target_location, template
    )
    start = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/start',
        headers=doc_auth_headers,
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session = start.json()
    line = session['lines'][0]
    proposed = str(_today() + timedelta(days=730))

    booked = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session["id"]}/short-receive',
        headers=doc_auth_headers,
        json={
            'line_id': str(line['id']),
            'received_quantity': '4',
            'parts': [
                {
                    'batch_number': 'B-7',
                    'expiry_date': proposed,
                    'quantity': '4',
                    'expiry_suggested': True,
                }
            ],
        },
    )
    assert booked.status_code == status.HTTP_200_OK, booked.text
    assert booked.json()['status'] == 'short_receive_confirmed'
    complete = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete', headers=doc_auth_headers
    )
    assert complete.status_code == status.HTTP_200_OK, complete.text
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.organization_id == doc_org.id,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
        )
    ).one()
    assert record.expiry_date == batch_date
    lot = db_session.get(StockLot, record.lot_id)
    assert lot is not None
    assert (lot.name, lot.expiry_date) == ('B-7', batch_date)
    doc_line = db_session.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(doc_id))
    ).one()
    assert (doc_line.batch_number, doc_line.expiry_date) == ('B-7', None)


@pytest.mark.parametrize('dated', [True, False], ids=['dated-lot', 'undated-lot'])
def test_goods_of_a_known_lot_join_its_stock(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    h: ModuleTestHelper,
    dated: bool,
) -> None:
    """A delivery that states no date tops up the stock its lot already has.

    The undated case holds without the lot's date being read as well; it
    guards that a lot with no date is not given one.
    """
    template = _card(db_session, h, doc_org, None)
    batch_date = _today() + timedelta(days=12) if dated else None
    first = {'expiry_date': str(batch_date)} if dated else {}
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        template,
        batch_number='B-7',
        **first,
    )

    doc_id = _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        template,
        batch_number='B-7',
        expected_quantity=2,
    )

    # ``_dates`` reads the product's only record: a second one fails it.
    assert _dates(db_session, doc_org, template, doc_id) == (batch_date, None)
    record = db_session.scalars(
        select(Item).where(Item.template_id == template.id, Item.is_deleted.is_(False))
    ).one()
    assert record.quantity == 6
