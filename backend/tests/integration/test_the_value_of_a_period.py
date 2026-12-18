"""What the stock was worth when a period opened, what moved it, and what it was worth when it closed.

The question an accountant puts to a warehouse: how much was it worth on
the first day, what happened to it, how much was it worth on the last.
The first and last halves are the stock-on-a-date report; this one adds the
movement between them, read from the cost layers' direction and reason.

Two promises are pinned here rather than left to the eye:

* the opening plus every movement is the closing, to the cent — the
  statement adds up;
* the closing is the *same figure* the stock-on-a-date report gives for the
  last day, because it is that report, not a second implementation of it.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi import status
from httpx import AsyncClient
from openpyxl import load_workbook
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper, auth_headers_for
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.warehouse.models import Document, DocumentLine
from app.schemas.item import ItemConsumeRequest, ItemDiscardRequest
from app.services.analytics._common import stock_value_async
from app.services.items import consume_item, delete_item, discard_item
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _today() -> datetime:
    """Today, read when the test runs, so a run that crosses midnight stays consistent."""
    return datetime.now(UTC).replace(hour=12, minute=0, second=0, microsecond=0)


def _days_ago(days: int) -> datetime:
    return _today() - timedelta(days=days)


#: The period under test, and the dates around it.
_BEFORE = 20
_FROM = 10
_INSIDE = 5
_TO = 2


class _Books:
    org: Organization
    user: User
    location: StorageLocation
    flour: ProductTemplate
    sugar: ProductTemplate
    flour_record: Item
    sugar_record: Item


async def _dated(db: AsyncSession, since: datetime, day: datetime) -> None:
    """Date everything the ledger wrote after *since* to *day*.

    The fixture writes through the application's own doors, which stamp
    today; a movement is about ``completed_at`` and a cost layer about its
    write date when no document stands behind it.
    """
    for move in await db.scalars(
        select(StockMove).where(
            func.coalesce(StockMove.completed_at, StockMove.created_at) > since
        )
    ):
        move.completed_at = day
    for layer in await db.scalars(
        select(StockValuationLayer).where(StockValuationLayer.created_at > since)
    ):
        layer.created_at = day
    await db.flush()


async def _stocked(db: AsyncSession, *, price: bool = True) -> _Books:
    """Ten flour at 2.00 come in before the period.

    Inside it five sugar come in at 4.00, four flour are used and two are
    thrown away; after it one sugar is used.
    """
    books = _Books()
    books.org = Organization(
        name=f'Period {uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'warehouse'],
    )
    db.add(books.org)
    await db.commit()
    await db.refresh(books.org)
    books.user = await ModuleTestHelper.create_user_async(
        db, books.org, email=f'period_{uuid4().hex[:8]}@test.com'
    )
    await db.commit()

    shelf = StorageType(
        name='Shelf', type_code=f'SHELF_{uuid4().hex[:6]}', behavior_mode='NONE'
    )
    db.add(shelf)
    await db.flush()
    books.location = StorageLocation(
        name='Aisle 1',
        organization_id=books.org.id,
        storage_type_id=shelf.id,
        created_by=books.user.id,
    )
    books.flour = ProductTemplate(name='Rye flour', organization_id=books.org.id)
    books.sugar = ProductTemplate(name='Cane sugar', organization_id=books.org.id)
    db.add_all([books.location, books.flour, books.sugar])
    await db.flush()

    keeper = UserContextDTO(id=books.user.id, organization_id=books.org.id)

    mark = datetime.now(UTC) - timedelta(minutes=1)
    books.flour_record = await put_on_shelf(
        db,
        books.user,
        books.flour,
        books.location.id,
        10,
        purchase_price='2.00' if price else None,
    )
    await _dated(db, mark, _days_ago(_BEFORE))

    mark = datetime.now(UTC) - timedelta(minutes=1)
    books.sugar_record = await put_on_shelf(
        db,
        books.user,
        books.sugar,
        books.location.id,
        5,
        purchase_price='4.00' if price else None,
    )
    await consume_item(
        db, books.flour_record, ItemConsumeRequest(quantity=Decimal('4')), keeper
    )
    await discard_item(
        db,
        books.flour_record,
        ItemDiscardRequest(quantity=Decimal('2'), reason='DAMAGED'),
        keeper,
    )
    await _dated(db, mark, _days_ago(_INSIDE))

    await consume_item(
        db, books.sugar_record, ItemConsumeRequest(quantity=Decimal('1')), keeper
    )
    await db.commit()
    return books


@pytest.fixture
async def books(real_async_db_session: AsyncSession) -> _Books:
    return await _stocked(real_async_db_session)


async def _period(
    client: AsyncClient,
    books: _Books,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    path: str = '/api/v1/stock-value-movement',
):
    return await client.get(
        path,
        params={
            'date_from': (date_from or _days_ago(_FROM).date()).isoformat(),
            'date_to': (date_to or _days_ago(_TO).date()).isoformat(),
        },
        headers=auth_headers_for(books.user),
    )


async def _dispatch_against_a_document(db: AsyncSession, books: _Books) -> None:
    """Ship three sugar at 4.00 against a document line, inside the period.

    The layer is written the way a delivery writes it: no reason, but the
    line it was posted for.
    """
    document = Document(
        organization_id=books.org.id,
        type='OUT',
        number=f'OUT/{uuid4().hex[:6]}',
        created_by=books.user.id,
    )
    line = DocumentLine(
        product_template_id=books.sugar.id,
        quantity=Decimal('3'),
        expected_quantity=Decimal('3'),
        done_quantity=Decimal('3'),
        line_number=1,
    )
    document.lines.append(line)
    db.add(document)
    await db.flush()
    db.add(
        StockValuationLayer(
            organization_id=books.org.id,
            product_template_id=books.sugar.id,
            document_line_id=line.id,
            direction='OUT',
            quantity=Decimal('3'),
            remaining_qty=Decimal('0'),
            unit_cost=Decimal('4.00'),
            total_value=Decimal('12.00'),
            created_at=_days_ago(_INSIDE),
        )
    )
    await db.commit()


class TestThePeriodStatement:
    async def test_a_dispatch_against_a_document_is_a_line_of_its_own(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        books: _Books,
    ) -> None:
        await _dispatch_against_a_document(real_async_db_session, books)

        body = (await _period(real_async_client, books)).json()

        assert Decimal(body['dispatched']) == Decimal('-12.00')
        # It is not hidden among the issues nobody can tell apart.
        assert Decimal(body['other_issues']) == Decimal('0.00')
        assert Decimal(body['used']) == Decimal('-8.00')

    async def test_a_deleted_record_is_told_apart_by_its_reason(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        books: _Books,
    ) -> None:
        db = real_async_db_session
        await delete_item(
            db,
            books.sugar_record,
            UserContextDTO(id=books.user.id, organization_id=books.org.id),
            reason='EXPIRED',
        )
        # Both rows the deletion wrote move inside the period.
        layer = await db.scalar(
            select(StockValuationLayer).where(
                StockValuationLayer.item_id == books.sugar_record.id,
                StockValuationLayer.direction == 'OUT',
                StockValuationLayer.reason.is_(None),
            )
        )
        deletion = await db.scalar(
            select(ItemHistory).where(
                ItemHistory.item_id == books.sugar_record.id,
                ItemHistory.action == 'DELETED',
            )
        )
        assert layer is not None and deletion is not None
        layer.created_at = deletion.created_at = _days_ago(_INSIDE)
        await db.commit()

        body = (await _period(real_async_client, books)).json()

        # Two flour damaged, and the four sugar left on the record.
        assert Decimal(body['disposed']) == Decimal('-20.00')
        assert Decimal(body['other_issues']) == Decimal('0.00')

    async def test_it_says_what_opened_moved_and_closed(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        response = await _period(real_async_client, books)

        assert response.status_code == status.HTTP_200_OK, response.text
        body = response.json()
        assert body['value_source'] == 'valuation_layers'
        # Ten flour at 2.00 stood there when the period opened.
        assert Decimal(body['opening_value']) == Decimal('20.00')
        # Five sugar at 4.00 came in.
        assert Decimal(body['receipts']) == Decimal('20.00')
        # Four flour were used and two thrown away, each at what it cost.
        assert Decimal(body['used']) == Decimal('-8.00')
        assert Decimal(body['disposed']) == Decimal('-4.00')
        # The sugar used after the period belongs to no line of it.
        assert Decimal(body['closing_value']) == Decimal('28.00')
        assert Decimal(body['other_changes']) == Decimal('0.00')

    async def test_a_quantity_raised_by_hand_is_not_a_receipt_from_outside(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        books: _Books,
    ) -> None:
        mark = datetime.now(UTC) - timedelta(minutes=1)
        record = books.sugar_record
        await real_async_db_session.refresh(record)
        await core_api.items.update_quantity_async(
            real_async_db_session,
            books.org.id,
            record.id,
            record.quantity + Decimal('3'),
            user_id=books.user.id,
        )
        await _dated(real_async_db_session, mark, _days_ago(_INSIDE))
        await real_async_db_session.commit()

        body = (await _period(real_async_client, books)).json()

        # The five bought stand alone; the three typed in, at the sugar's own
        # 4.00, are on the line of what came from no purchase.
        assert Decimal(body['receipts']) == Decimal('20.00')
        assert Decimal(body['internal_receipts']) == Decimal('12.00')
        assert Decimal(body['other_changes']) == Decimal('0.00')

    async def test_the_opening_plus_the_movements_is_the_closing_to_the_cent(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        body = (await _period(real_async_client, books)).json()

        movements = sum(
            Decimal(body[key])
            for key in (
                'receipts',
                'internal_receipts',
                'used',
                'disposed',
                'dispatched',
                'other_issues',
                'work_in_progress_change',
                'other_changes',
            )
        )
        assert Decimal(body['opening_value']) + movements == Decimal(
            body['closing_value']
        )

    async def test_the_closing_is_the_figure_of_the_stock_on_that_day(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        last_day = _days_ago(_TO).date()
        statement = (await _period(real_async_client, books, date_to=last_day)).json()
        on_the_day = await real_async_client.get(
            '/api/v1/stock-as-of',
            params={'as_of': last_day.isoformat()},
            headers=auth_headers_for(books.user),
        )

        assert on_the_day.status_code == status.HTTP_200_OK
        assert Decimal(statement['closing_value']) == Decimal(
            on_the_day.json()['total_value']
        )

    async def test_the_statistics_state_the_same_total_to_the_grosz(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        books: _Books,
    ) -> None:
        """Two products worth half a grosz over round up once each, on the
        report's rows and in the statistics' total alike."""
        db = real_async_db_session
        for name in ('Saffron', 'Vanilla'):
            spice = ProductTemplate(name=name, organization_id=books.org.id)
            db.add(spice)
            await db.flush()
            await put_on_shelf(
                db,
                books.user,
                spice,
                books.location.id,
                1,
                purchase_price='1.005',
            )
        await db.commit()

        report = await real_async_client.get(
            '/api/v1/stock-as-of',
            params={'as_of': _today().date().isoformat()},
            headers=auth_headers_for(books.user),
        )
        value, *_ = await stock_value_async(db, books.org.id, [books.location.id])

        assert report.status_code == status.HTTP_200_OK, report.text
        assert Decimal(str(value)) == Decimal(report.json()['total_value'])

    async def test_on_the_very_first_day_it_says_when_to_come_back(
        self, real_async_client: AsyncClient, real_async_db_session: AsyncSession
    ) -> None:
        """No earlier day can be picked, so the answer is the day to return."""
        db = real_async_db_session
        org = Organization(
            name=f'New {uuid4().hex[:6]}',
            enabled_modules=['core', 'items', 'locations'],
        )
        db.add(org)
        await db.commit()
        await db.refresh(org)
        user = await ModuleTestHelper.create_user_async(
            db, org, email=f'new_{uuid4().hex[:8]}@test.com'
        )
        shelf = StorageType(
            name='Shelf',
            type_code=f'SHELF_{uuid4().hex[:6]}',
            behavior_mode='NONE',
        )
        db.add(shelf)
        await db.flush()
        location = StorageLocation(
            name='Aisle 1',
            organization_id=org.id,
            storage_type_id=shelf.id,
            created_by=user.id,
        )
        flour = ProductTemplate(name='Rye flour', organization_id=org.id)
        db.add_all([location, flour])
        await db.flush()
        await put_on_shelf(db, user, flour, location.id, 1, purchase_price='2.00')
        await db.commit()

        response = await real_async_client.get(
            '/api/v1/stock-value-movement',
            params={'date_to': _today().date().isoformat(), 'lang': 'en'},
            headers=auth_headers_for(user),
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
        detail = response.json()['detail']
        assert detail['code'] == 'STOCK_VALUE_COME_BACK'
        assert detail['message'].startswith('Come back on ')

    async def test_the_opening_is_the_figure_of_the_stock_the_day_before(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        first_day = _days_ago(_FROM).date()
        statement = (
            await _period(real_async_client, books, date_from=first_day)
        ).json()
        evening_before = await real_async_client.get(
            '/api/v1/stock-as-of',
            params={'as_of': (first_day - timedelta(days=1)).isoformat()},
            headers=auth_headers_for(books.user),
        )

        assert Decimal(statement['opening_value']) == Decimal(
            evening_before.json()['total_value']
        )

    async def test_a_later_movement_stays_out_of_the_period(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        # Today one sugar was used; a period ending today takes it in.
        body = (await _period(real_async_client, books, date_to=_today().date())).json()

        assert Decimal(body['used']) == Decimal('-12.00')
        assert Decimal(body['closing_value']) == Decimal('24.00')


class TestAfterTheOrganizationChangesCurrency:
    """A currency change leaves the old layers in the old money.

    The screen in Settings warns that stored amounts keep their numbers.
    The statement has to keep their currency too: printing a former-currency
    issue under the new currency invented a loss, and the equal "other
    change" that balanced it explained the loss as late costs or rounding.
    """

    async def _books_in_the_former_currency(self, db: AsyncSession) -> _Books:
        books = await _stocked(db)
        # The flour receipt stands before the period; it was bought in the
        # currency the organization still used then. The sugar and the issues
        # keep USD, which is now a foreign currency.
        flour_receipt = await db.scalar(
            select(StockValuationLayer).where(
                StockValuationLayer.product_template_id == books.flour.id,
                StockValuationLayer.direction == 'IN',
            )
        )
        assert flour_receipt is not None
        flour_receipt.currency = 'PLN'
        books.org.currency = 'PLN'
        await db.commit()
        return books

    async def test_a_former_currency_issue_is_not_printed_under_the_new_one(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
    ) -> None:
        books = await self._books_in_the_former_currency(real_async_db_session)

        body = (await _period(real_async_client, books)).json()

        # Only the złoty receipt stands in the statement. The four flour
        # used and the two thrown away were posted in USD and do not become
        # złoty issues; the sugar bought inside the period does not become a
        # złoty receipt either.
        assert Decimal(body['opening_value']) == Decimal('20.00')
        assert Decimal(body['closing_value']) == Decimal('20.00')
        assert Decimal(body['receipts']) == Decimal('0.00')
        assert Decimal(body['used']) == Decimal('0.00')
        assert Decimal(body['disposed']) == Decimal('0.00')
        # Nothing is left over to explain as late costs or rounding.
        assert Decimal(body['other_changes']) == Decimal('0.00')
        assert body['excluded_currency_receipts'] == 1
        assert body['excluded_currency_issues'] == 2
        assert body['excluded_currencies'] == ['USD']

    async def test_a_quiet_period_names_the_former_currency_of_the_shelf(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
    ) -> None:
        """No movement is not no history.

        The window between the receipts holds ten flour, every layer in
        dollars. Nothing comes in or leaves, so no movement is left out —
        the stock itself is what the statement cannot convert.
        """
        books = await _stocked(real_async_db_session)
        books.org.currency = 'PLN'
        await real_async_db_session.commit()

        body = (
            await _period(
                real_async_client,
                books,
                date_from=_days_ago(_INSIDE + 4).date(),
                date_to=_days_ago(_INSIDE + 1).date(),
            )
        ).json()

        assert body['value_source'] is None
        assert body['opening_value'] is None
        assert body['closing_value'] is None
        assert body['excluded_currency_receipts'] == 0
        assert body['excluded_currency_issues'] == 0
        # The stock on the shelf is priced in the former currency, and the
        # statement says which one instead of calling the history absent.
        assert body['excluded_currency_products'] == 1
        assert body['excluded_currencies'] == ['USD']

    async def test_a_book_kept_only_in_the_former_currency_states_no_figures(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
    ) -> None:
        books = await _stocked(real_async_db_session)
        books.org.currency = 'PLN'
        await real_async_db_session.commit()

        body = (await _period(real_async_client, books)).json()

        # No statement of value can be built in złoty: every layer is USD.
        assert body['value_source'] is None
        assert body['opening_value'] is None
        assert body['closing_value'] is None
        assert body['other_changes'] is None
        # The movements are still named, with the money they are in — not
        # hidden, and not read as złoty.
        assert body['excluded_currency_receipts'] == 1
        assert body['excluded_currency_issues'] == 2
        assert body['excluded_currencies'] == ['USD']

    async def test_a_used_up_zloty_product_leaves_the_statement_without_figures(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
    ) -> None:
        """A zero is not the value the period opened and closed with.

        The dollars still on the shelf have no złoty value; the product that
        had one was received and used up before the period. The statement
        printed 0.00 at both ends, as if the warehouse had been empty.
        """
        books = await _stocked(real_async_db_session)
        db = real_async_db_session
        books.org.currency = 'PLN'
        await db.flush()

        salt = ProductTemplate(name='Salt', organization_id=books.org.id)
        db.add(salt)
        await db.flush()
        mark = datetime.now(UTC) - timedelta(minutes=1)
        record = await put_on_shelf(
            db, books.user, salt, books.location.id, 5, purchase_price='3.00'
        )
        await _dated(db, mark, _days_ago(15))
        mark = datetime.now(UTC) - timedelta(minutes=1)
        await core_api.items.update_quantity_async(
            db, books.org.id, record.id, Decimal('0'), user_id=books.user.id
        )
        await _dated(db, mark, _days_ago(15))
        await db.commit()

        body = (await _period(real_async_client, books)).json()

        # No złoty value is stateable at either end, so the statement states
        # none — in particular not 0.00 for a shelf holding dollars.
        assert body['value_source'] is None
        assert body['opening_value'] is None
        assert body['closing_value'] is None
        assert body['other_changes'] is None
        # The dollar issues inside the period are still named, with the
        # money they are in.
        assert body['excluded_currency_issues'] == 2
        assert body['excluded_currencies'] == ['USD']


class TestTheStatementRefusesWhatItCannotSay:
    async def test_a_period_that_opens_before_the_ledger_names_its_boundary(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        response = await _period(
            real_async_client, books, date_from=_days_ago(_BEFORE + 30).date()
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert response.json()['detail']['code'] == 'STOCK_VALUE_FIRST_DAY'

    async def test_a_period_cannot_end_before_it_starts(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        response = await _period(
            real_async_client,
            books,
            date_from=_days_ago(_TO).date(),
            date_to=_days_ago(_FROM).date(),
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST

    async def test_an_organization_with_no_cost_history_gets_no_figures(
        self, real_async_client: AsyncClient, real_async_db_session: AsyncSession
    ) -> None:
        unpriced = await _stocked(real_async_db_session, price=False)

        response = await _period(real_async_client, unpriced)

        assert response.status_code == status.HTTP_200_OK
        body = response.json()
        assert body['value_source'] is None
        for key in ('opening_value', 'receipts', 'used', 'closing_value'):
            assert body[key] is None


class TestTheStatementAsASheet:
    async def test_it_exports_to_a_spreadsheet_that_adds_up(
        self, real_async_client: AsyncClient, books: _Books
    ) -> None:
        response = await _period(
            real_async_client, books, path='/api/v1/stock-value-movement/export/xlsx'
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        sheet = load_workbook(BytesIO(response.content)).active
        rows = {row[0]: row[1] for row in sheet.iter_rows(min_row=2, values_only=True)}
        assert rows['Opening value'] == pytest.approx(20.0)
        assert rows['Closing value'] == pytest.approx(28.0)
        assert rows['Used'] == pytest.approx(-8.0)

    async def test_where_the_profile_hides_the_value_the_file_does_not_state_it(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        books: _Books,
    ) -> None:
        await core_api.settings.set_bulk_async(
            real_async_db_session,
            books.org.id,
            'stats',
            {'show_inventory_value': False},
        )
        await real_async_db_session.commit()

        response = await _period(
            real_async_client, books, path='/api/v1/stock-value-movement/export/xlsx'
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert response.json()['detail']['code'] == 'STOCK_VALUE_HIDDEN'

    async def test_nobody_signed_out_reads_the_statement(
        self, real_async_client: AsyncClient
    ) -> None:
        response = await real_async_client.get(
            '/api/v1/stock-value-movement',
            params={'date_from': '2026-01-01', 'date_to': '2026-01-31'},
        )

        assert response.status_code in {
            status.HTTP_401_UNAUTHORIZED,
            status.HTTP_403_FORBIDDEN,
        }
