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
from sqlalchemy.orm import Session

from app.modules.order_link.models import OrderLink, OrderLinkOrder
from app.modules.sales.models import (
    SalesBasePrice,
    SalesInvoiceRecord,
    SalesOrder,
    SalesPriceList,
)
from seed_demo_data import clean_seed_data
from tests.integration._demo_world import ids, seeded_organization

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def seeded(demo_world) -> uuid.UUID:
    payload = demo_world('org-120', seeded_organization(items=120))
    return ids(payload)[0]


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
        link = (
            db_session.query(OrderLink)
            .filter(OrderLink.organization_id == seeded)
            .one()
        )
        row = (
            db_session.query(OrderLinkOrder)
            .filter(OrderLinkOrder.organization_id == seeded)
            .one()
        )
        waiting = db_session.get(SalesOrder, row.order_id)
        assert waiting is not None and waiting.status == 'AWAITING'
        assert (waiting.partner_id, row.link_id) == (link.partner_id, link.id)

    def test_the_rows_a_reader_sees_carry_no_seed_marker(
        self, db_session: Session, seeded: uuid.UUID
    ) -> None:
        for order in _orders(db_session, seeded).values():
            assert 'SEED' not in (order.note or '')
            assert all('SEED' not in (line.name or '') for line in order.lines)

    def test_cleaning_removes_the_orders_and_the_prices(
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
