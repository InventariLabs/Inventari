"""A transfer of stock priced before the organization changed currency moves.

Changing the organization's currency converts nothing: a record priced
earlier keeps its amount and the currency it was written in. A partial
transfer leaves a remainder behind, and that remainder is the same goods —
the price and the currency it carries are read off the record, not typed in
the organization's new money, so the create behind the split must not refuse
them. The same holds when the transfer waits for an approval and the
approval is what posts it.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.modules.warehouse.models import Document, DocumentStatus
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow as _sow

pytestmark = pytest.mark.integration

#: The amount the record was priced at while the organization still used USD.
PRICE = Decimal('8.90')


def _priced_before_the_change(
    h: ModuleTestHelper,
    db: Session,
    engine: AsyncEngine,
    org: Organization,
    template: ProductTemplate,
    location_id: UUID,
    quantity: Decimal,
) -> Item:
    """One record written in USD, before the organization moved to PLN."""
    item = _sow(db, engine, org, template, location_id, quantity)
    item.purchase_price = PRICE
    item.currency = 'USD'
    db.commit()
    db.refresh(item)
    return item


def _records_at(
    db: Session, org_id: UUID, template_id: UUID, location_id: UUID
) -> list[Item]:
    return list(
        db.scalars(
            select(Item).where(
                Item.organization_id == org_id,
                Item.template_id == template_id,
                Item.storage_location_id == location_id,
                Item.is_deleted.is_(False),
            )
        )
    )


def _assert_the_remainder_kept_the_price(
    db: Session,
    org: Organization,
    template_id: UUID,
    source_location_id: UUID,
    moved_item: Item,
    *,
    remainder_quantity: Decimal,
) -> None:
    """The record left behind is the same goods, at the price it was written."""
    remainder = [
        row
        for row in _records_at(db, org.id, template_id, source_location_id)
        if row.id != moved_item.id
    ]
    assert len(remainder) == 1
    rest = remainder[0]
    assert rest.quantity == remainder_quantity
    assert rest.currency == 'USD'
    assert rest.purchase_price == PRICE
    db.refresh(moved_item)
    assert moved_item.currency == 'USD'
    assert moved_item.purchase_price == PRICE


def test_a_partial_transfer_of_a_price_in_the_former_currency_completes(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: Any,
    doc_target_location: Any,
    doc_org: Organization,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
) -> None:
    """A line naming part of the record posts, and the remainder keeps USD."""
    h = ModuleTestHelper(db_session)
    template = h.create_template(doc_org, name=f'priced-before-{uuid4().hex[:6]}')
    item = _priced_before_the_change(
        h,
        db_session,
        async_engine_fixture,
        doc_org,
        template,
        doc_source_location.id,
        Decimal('5'),
    )
    doc_org.currency = 'PLN'
    db_session.commit()

    document = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'INT',
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [{'item_id': str(item.id), 'expected_quantity': 2}],
        },
    )
    confirm_document(client, doc_auth_headers, document['id'])
    completed = client.patch(
        f'/api/v1/warehouse/documents/{document["id"]}/complete',
        headers=doc_auth_headers,
        json={'complete_as_planned': True},
    )

    assert completed.status_code == status.HTTP_200_OK, completed.text
    assert completed.json()['status'] == DocumentStatus.COMPLETED.value
    db_session.expire_all()
    moved = db_session.get(Item, item.id)
    assert moved is not None
    assert moved.quantity == Decimal('2')
    assert moved.storage_location_id == doc_target_location.id
    assert template.id is not None
    _assert_the_remainder_kept_the_price(
        db_session,
        doc_org,
        template.id,
        doc_source_location.id,
        moved,
        remainder_quantity=Decimal('3'),
    )


def test_the_approval_that_posts_such_a_transfer_moves_the_goods(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: Any,
    doc_target_location: Any,
    doc_org: Organization,
    doc_approval_workflow: Any,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
) -> None:
    """The queue's approve posts the transfer, and the split keeps USD."""
    h = ModuleTestHelper(db_session)
    template = h.create_template(doc_org, name=f'priced-before-{uuid4().hex[:6]}')
    item = _priced_before_the_change(
        h,
        db_session,
        async_engine_fixture,
        doc_org,
        template,
        doc_source_location.id,
        Decimal('5'),
    )
    doc_org.currency = 'PLN'
    db_session.commit()

    document = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'INT',
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [{'item_id': str(item.id), 'expected_quantity': 2}],
        },
    )
    posting = client.post(
        f'/api/v1/warehouse/documents/{document["id"]}/post',
        headers=doc_auth_headers,
    )
    assert posting.status_code == status.HTTP_200_OK, posting.text
    assert posting.json()['status'] == DocumentStatus.PENDING_APPROVAL.value

    approved = client.post(
        f'/api/v1/approvals/documents/{document["id"]}/approve',
        headers=doc_auth_headers,
    )
    assert approved.status_code == status.HTTP_200_OK, approved.text

    db_session.expire_all()
    finished = db_session.get(Document, document['id'])
    assert finished is not None
    assert finished.status == DocumentStatus.COMPLETED.value
    moved = db_session.get(Item, item.id)
    assert moved is not None
    assert moved.quantity == Decimal('2')
    assert template.id is not None
    _assert_the_remainder_kept_the_price(
        db_session,
        doc_org,
        template.id,
        doc_source_location.id,
        moved,
        remainder_quantity=Decimal('3'),
    )
