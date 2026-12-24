"""The sales demo has to read like a week of selling, not like four rows.

A café has an order that is partly shipped and late, with an advance paid, and one
that shipped, was paid and closed; a deli's order came in from its own link and waits
for the seller; a shop has an offer. The start screen reads those states, and the
partners' tabs the terms, so a seed that drops one leaves the module's first screen empty.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.user import User
from app.modules.order_link.models import OrderLink, OrderLinkOrder
from app.modules.sales.models import (
    SalesBasePrice,
    SalesInvoiceRecord,
    SalesOrder,
    SalesPriceList,
    SalesSettings,
)
from app.modules.warehouse.models import Document
from seed_demo_data import clean_seed_data
from tests.integration._demo_world import ids, seeded_organization

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def seeded(demo_world) -> uuid.UUID:
    payload = demo_world('org-120', seeded_organization(items=120))
    return ids(payload)[0]


@pytest.fixture
def seller(seeded: uuid.UUID, db_session: Session) -> dict[str, str]:
    """The organization's administrator, signed in."""
    admin = (
        db_session.query(User)
        .filter(User.organization_id == seeded, User.role == 'admin')
        .one()
    )
    admin.is_active = True
    db_session.commit()
    return auth_headers_for(admin.id)


def _orders(db: Session, org_id: uuid.UUID) -> dict[str, SalesOrder]:
    rows = db.query(SalesOrder).filter(SalesOrder.organization_id == org_id).all()
    return {row.number.rsplit('/', 1)[-1]: row for row in rows}


class TestTheSellingWeek:
    def test_every_state_the_start_screen_reads_is_there(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        orders = _orders(db_session, seeded)
        assert {row.status for row in orders.values()} == {
            'OFFER',
            'AWAITING',
            'CONFIRMED',
            'CLOSED',
        }
        assert orders['D003'].origin == 'link'

    def test_the_late_order_is_partly_shipped_and_has_an_advance(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        late = _orders(db_session, seeded)['D001']
        assert all(0 < line.quantity_shipped < line.quantity for line in late.lines)
        assert sum((p.amount for p in late.payments), Decimal('0')) == Decimal('100.00')

    def test_the_closed_order_was_paid_in_full(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        closed = _orders(db_session, seeded)['D002']
        gross = sum((line.line_gross for line in closed.lines), Decimal('0'))
        assert sum((p.amount for p in closed.payments), Decimal('0')) == gross

    def test_what_shipped_has_its_invoice_record(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        orders = _orders(db_session, seeded)
        records = {
            row.order_id: row
            for row in db_session.query(SalesInvoiceRecord).filter(
                SalesInvoiceRecord.organization_id == seeded
            )
        }
        assert records[orders['D001'].id].state == 'ready'
        assert records[orders['D002'].id].state == 'invoiced'
        assert records[orders['D002'].id].invoice_number

    def test_prices_and_a_list_are_there_for_the_prices_screen(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        assert (
            db_session.query(SalesBasePrice)
            .filter(SalesBasePrice.organization_id == seeded)
            .count()
            >= 3
        )
        assert (
            db_session.query(SalesPriceList)
            .filter(SalesPriceList.organization_id == seeded)
            .count()
            == 1
        )

    def test_the_waiting_order_came_through_its_customers_link(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        links = (
            db_session.query(OrderLink)
            .filter(OrderLink.organization_id == seeded)
            .all()
        )
        assert len(links) == 2
        row = (
            db_session.query(OrderLinkOrder)
            .filter(OrderLinkOrder.organization_id == seeded)
            .one()
        )
        link = next(link for link in links if link.id == row.link_id)
        waiting = db_session.get(SalesOrder, row.order_id)
        assert waiting is not None and waiting.status == 'AWAITING'
        assert waiting.partner_id == link.partner_id == row.partner_id

    def test_confirming_the_waiting_order_reserves_it_without_asking_for_a_place(
        self,
        db_session: Session,
        client: TestClient,
        seeded: uuid.UUID,
        seller: dict[str, str],
    ) -> None:
        waiting = _orders(db_session, seeded)['D003']

        response = client.post(
            f'/api/v1/sales/orders/{waiting.id}/confirm',
            headers=seller,
            json={},
        )

        assert response.status_code == 200, response.text
        order = response.json()
        assert order['status'] == 'CONFIRMED'
        assert [Decimal(line['quantity_reserved']) for line in order['lines']] == [
            Decimal('8'),
            Decimal('2'),
        ]
        [link] = order['documents']
        delivery = db_session.get(Document, uuid.UUID(link['document_id']))
        assert (delivery.type, delivery.status) == ('OUT', 'CONFIRMED')
        settings = (
            db_session.query(SalesSettings)
            .filter(SalesSettings.organization_id == seeded)
            .one()
        )
        assert delivery.source_location_id == settings.dispatch_location_id

    def test_every_product_the_shop_can_order_stands_where_orders_ship_from(
        self,
        db_session: Session,
        client: TestClient,
        seeded: uuid.UUID,
        seller: dict[str, str],
    ) -> None:

        for price in db_session.query(SalesBasePrice).filter(
            SalesBasePrice.organization_id == seeded
        ):
            response = client.get(
                '/api/v1/sales/supply',
                headers=seller,
                params={'product_template_id': str(price.product_template_id)},
            )
            assert response.status_code == 200, response.text
            assert Decimal(response.json()['available']) >= 10

    def test_what_shipped_has_a_completed_wz_the_report_counts(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        orders = _orders(db_session, seeded)
        documents = {
            order_id: [
                db_session.get(Document, link.document_id)
                for link in db_session.get(SalesOrder, order_id).documents
            ]
            for order_id in (orders['D001'].id, orders['D002'].id)
        }
        assert documents[orders['D001'].id]
        assert documents[orders['D002'].id]
        for order_documents in documents.values():
            for document in order_documents:
                assert document is not None
                assert document.type == 'OUT'
                assert document.status == 'COMPLETED'
                assert document.completed_at is not None
                assert all(
                    line.done_quantity > 0
                    and (line.meta_data or {}).get('sales', {}).get('order_line_id')
                    for line in document.lines
                )
        # The closed order shipped in another month than the late one, so the
        # report has a period with one product row and one with several.
        assert (
            min(doc.completed_at for doc in documents[orders['D002'].id]).month
            != max(doc.completed_at for doc in documents[orders['D001'].id]).month
        )

    def test_the_rows_a_reader_sees_carry_no_seed_marker(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        for order in _orders(db_session, seeded).values():
            assert 'SEED' not in (order.note or '')
            assert all('SEED' not in (line.name or '') for line in order.lines)

    def test_cleaning_removes_the_orders_the_prices_and_the_setting(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        clean_seed_data(db_session, seeded)
        assert not _orders(db_session, seeded)
        assert (
            db_session.query(SalesBasePrice)
            .filter(SalesBasePrice.organization_id == seeded)
            .count()
            == 0
        )
        assert (
            db_session.query(SalesSettings)
            .filter(SalesSettings.organization_id == seeded)
            .count()
            == 0
        )
