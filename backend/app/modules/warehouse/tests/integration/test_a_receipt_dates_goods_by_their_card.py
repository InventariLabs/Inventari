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

    assert _dates(db_session, doc_org, template, doc_id) == (None, None)
