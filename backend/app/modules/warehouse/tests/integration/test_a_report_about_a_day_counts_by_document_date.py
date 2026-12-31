"""The stock on a day counts what documents say by the day written on them.

A delivery often reaches the books after the day it arrived. The report about
that day has to take it in, quantity and value together: a row where quantity
times cost is not the value is a figure nobody can file.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

# Far enough apart for the books to tell which posting came first.
STEP = timedelta(minutes=5)


@pytest.fixture
def frozen_clock(frozen_clock: time_machine.Traveller) -> time_machine.Traveller:
    """The held clock, early enough that one ``STEP`` stays on the same day.

    Documents and reports here are dated from the day the test starts on, so a
    step over midnight would leave a reversal out of the day asked about.
    """
    now = datetime.now(UTC)
    if (now + STEP).date() != now.date():
        frozen_clock.move_to(now - STEP)
    return frozen_clock


class _Books:
    """Documents and reports of one organization, about its one product."""

    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        org: Organization,
        shelf: StorageLocation,
        other_shelf: StorageLocation,
        template: ProductTemplate,
        partner: Partner,
        db: Session,
    ) -> None:
        self.client = client
        self.headers = headers
        self.shelf = shelf
        self.other_shelf = other_shelf
        self.template_id = template.id
        self.partner = partner
        self.db = db
        self.today = datetime.now(ZoneInfo(org.timezone or 'UTC')).date()

    def days_ago(self, days: int) -> date:
        return self.today - timedelta(days=days)

    def post(self, body: dict[str, Any], *, days_ago: int) -> str:
        body = {**body, 'scheduled_date': self.days_ago(days_ago).isoformat()}
        document_id = str(create_document(self.client, self.headers, body)['id'])
        confirm_document(self.client, self.headers, document_id)
        complete_document(self.client, self.headers, document_id)
        return document_id

    def receive(self, quantity: int, price: str, *, days_ago: int) -> str:
        return self.post(
            {
                'type': 'IN',
                'partner_id': str(self.partner.id),
                'target_location_id': str(self.shelf.id),
                'lines': [
                    {
                        'product_template_id': str(self.template_id),
                        'expected_quantity': quantity,
                        'unit_price': price,
                    }
                ],
            },
            days_ago=days_ago,
        )

    def record(self) -> str:
        """The record holding the product on the first shelf."""
        self.db.expire_all()
        return str(
            self.db.scalars(
                select(Item.id).where(
                    Item.template_id == self.template_id,
                    Item.storage_location_id == self.shelf.id,
                )
            ).one()
        )

    def issue(self, quantity: int, *, days_ago: int) -> str:
        return self.post(
            {
                'type': 'OUT',
                'source_location_id': str(self.shelf.id),
                'lines': [{'item_id': self.record(), 'expected_quantity': quantity}],
            },
            days_ago=days_ago,
        )

    def transfer(self, quantity: int, *, days_ago: int) -> str:
        return self.post(
            {
                'type': 'INT',
                'source_location_id': str(self.shelf.id),
                'target_location_id': str(self.other_shelf.id),
                'lines': [{'item_id': self.record(), 'expected_quantity': quantity}],
            },
            days_ago=days_ago,
        )

    def undo(self, document_id: str) -> None:
        response = self.client.post(
            f'{DOCUMENTS}/{document_id}/undo', headers=self.headers
        )
        assert response.status_code == status.HTTP_200_OK, response.text

    def ask(self, as_of: date | datetime, **params: str) -> Any:
        return self.client.get(
            '/api/v1/stock-as-of',
            headers=self.headers,
            params={'as_of': as_of.isoformat(), **params},
        )

    def report(self, as_of: date | datetime, **params: str) -> dict[str, Any]:
        response = self.ask(as_of, **params)
        assert response.status_code == status.HTTP_200_OK, response.text
        body: dict[str, Any] = response.json()
        return body

    def held(
        self, as_of: date | datetime, **params: str
    ) -> tuple[Decimal, Decimal | None]:
        """The product's quantity and value on *as_of*, (0, None) where absent."""
        for row in self.report(as_of, **params)['items']:
            if row['product_template_id'] == str(self.template_id):
                value = row['value']
                return Decimal(row['quantity']), None if value is None else Decimal(
                    value
                )
        return Decimal('0'), None

    def footer_value(self) -> Decimal:
        response = self.client.get('/api/v1/items/aggregates', headers=self.headers)
        assert response.status_code == status.HTTP_200_OK, response.text
        return Decimal(str(response.json()['total_value']))


@pytest.fixture
def books(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_target_location: StorageLocation,
    doc_source_location: StorageLocation,
    doc_template: ProductTemplate,
    doc_partner: Partner,
    db_session: Session,
) -> _Books:
    return _Books(
        client,
        doc_auth_headers,
        doc_org,
        doc_target_location,
        doc_source_location,
        doc_template,
        doc_partner,
        db_session,
    )


def _figures(quantity: str, value: str) -> tuple[Decimal, Decimal]:
    return Decimal(quantity), Decimal(value)


def test_a_receipt_typed_in_late_changes_quantity_and_value_of_its_day(
    books: _Books, frozen_clock: time_machine.Traveller
) -> None:
    books.receive(110, '3.20', days_ago=20)
    first_look = datetime.now(UTC)
    assert books.held(first_look) == _figures('110', '352.00')

    frozen_clock.shift(STEP)
    books.receive(10, '3.20', days_ago=10)

    assert books.held(first_look) == _figures('120', '384.00')
    assert books.held(books.days_ago(10)) == _figures('120', '384.00')
    assert books.held(books.days_ago(11)) == _figures('110', '352.00')


def test_a_reversal_counts_from_the_day_it_is_written(books: _Books) -> None:
    books.receive(110, '3.20', days_ago=20)
    late = books.receive(10, '3.20', days_ago=10)

    books.undo(late)

    assert books.held(books.days_ago(1)) == _figures('120', '384.00')
    assert books.held(books.today) == _figures('110', '352.00')


def test_a_transfer_dated_back_moves_the_goods_on_that_day(books: _Books) -> None:
    books.receive(110, '3.20', days_ago=20)

    books.transfer(10, days_ago=5)

    before, after = books.days_ago(6), books.days_ago(5)
    first = {'location_id': str(books.shelf.id)}
    second = {'location_id': str(books.other_shelf.id)}
    assert books.held(before, **first)[0] == Decimal('110')
    assert books.held(before, **second)[0] == Decimal('0')
    assert books.held(after, **first)[0] == Decimal('100')
    assert books.held(after, **second)[0] == Decimal('10')
    assert books.held(before) == books.held(after) == _figures('110', '352.00')


def test_an_issue_dated_before_the_goods_came_shows_the_day_below_zero(
    books: _Books,
) -> None:
    books.receive(10, '3.20', days_ago=5)
    books.receive(1, '3.20', days_ago=20)

    books.issue(4, days_ago=10)

    report = books.report(books.days_ago(8))
    assert books.held(books.days_ago(8)) == (Decimal('-3'), None)
    assert report['unpriced'] == 1
    assert books.held(books.today) == _figures('7', '22.40')


def test_a_receipt_dated_before_the_first_entry_opens_the_report_on_its_day(
    books: _Books,
) -> None:
    books.receive(10, '3.20', days_ago=1)
    refused = books.ask(books.days_ago(3))
    assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text

    books.receive(5, '3.20', days_ago=10)

    assert books.held(books.days_ago(3)) == _figures('5', '16.00')


def test_a_returned_receipt_leaves_at_its_own_price(
    books: _Books, frozen_clock: time_machine.Traveller
) -> None:
    books.receive(10, '3.00', days_ago=3)
    books.receive(10, '5.00', days_ago=2)
    books.issue(12, days_ago=2)
    # An undo is refused where anything left the shelf after the posting.
    frozen_clock.shift(STEP)
    dearest = books.receive(10, '7.00', days_ago=1)

    books.undo(dearest)

    assert books.footer_value() == Decimal('40.00')
    assert books.held(books.today) == _figures('8', '40.00')


def test_stock_typed_in_without_a_price_is_worth_what_the_list_says(
    books: _Books, frozen_clock: time_machine.Traveller
) -> None:
    typed = books.client.post(
        '/api/v1/items',
        headers=books.headers,
        json={'name': 'Jars', 'quantity': 11, 'location_id': str(books.shelf.id)},
    )
    assert typed.status_code == status.HTTP_201_CREATED, typed.text
    books.db.expire_all()
    jars = books.db.scalars(select(Item.template_id).where(Item.name == 'Jars')).one()
    assert jars is not None
    books.template_id = jars
    # The typed stock is the older one in the queue of receipts.
    frozen_clock.shift(STEP)
    delivery = books.receive(11, '4.50', days_ago=0)

    books.undo(delivery)

    total = books.report(books.today)['total_value']
    assert Decimal(total or '0') == books.footer_value() == Decimal('0')


def test_the_value_statement_counts_a_late_receipt_on_its_day(books: _Books) -> None:
    books.receive(110, '3.20', days_ago=20)
    books.receive(10, '3.20', days_ago=10)

    response = books.client.get(
        '/api/v1/stock-value-movement',
        headers=books.headers,
        params={
            'date_from': books.days_ago(15).isoformat(),
            'date_to': books.today.isoformat(),
        },
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    statement = response.json()
    assert [
        Decimal(statement[key])
        for key in ('opening_value', 'receipts', 'other_changes', 'closing_value')
    ] == [Decimal('352.00'), Decimal('32.00'), Decimal('0'), Decimal('384.00')]


def test_a_write_off_entered_late_is_waste_of_the_month_on_its_document(
    books: _Books,
) -> None:
    books.receive(10, '3.20', days_ago=70)

    books.post(
        {
            'type': 'SCRAP',
            'source_location_id': str(books.shelf.id),
            'reason_code': 'EXPIRED',
            'lines': [{'item_id': books.record(), 'expected_quantity': 2}],
        },
        days_ago=40,
    )

    response = books.client.get(
        '/api/v1/stats/cost-analysis',
        headers=books.headers,
        params={'period': 'year'},
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    wasted = {
        month['month']: Decimal(str(month['wasted']))
        for month in response.json()['monthly_trend']
        if month['wasted']
    }
    assert wasted == {books.days_ago(40).strftime('%Y-%m'): Decimal('6.4')}
