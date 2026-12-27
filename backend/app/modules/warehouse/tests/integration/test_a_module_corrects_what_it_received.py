"""A module receives goods on a document of its own and corrects what it received.

A module that keeps a count of its own (what a stand took in during a day)
books it in as one internal receipt of several lines, and later finds that a
line was wrong. It corrects its own receipt through ``warehouse_api``; the
warehouse posts an ordinary correction. Another module's receipt and a
person's are out of its reach, a correction never takes more than is left,
and a refusal leaves nothing behind for the caller to commit.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Iterator, Mapping
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import case, func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.contracts import DocumentToPostDTO
from app.core.db_retry import sqlstate_of
from app.core.interceptors import InterceptorError
from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.models import Document, DocumentLine, DocumentStatus
from app.modules.warehouse.warehouse_api import (
    DocumentChangeRefusedError,
    DocumentCreate,
    DocumentLineCreate,
    warehouse_api,
)
from tests.integration._shelf import run_in_async_session

pytestmark = pytest.mark.integration

_MODULE = 'market_stand'
_PARK_TIMEOUT = 15.0


class _Stand:
    """The module's receipts, and what the shelf says after them."""

    def __init__(
        self,
        engine: AsyncEngine,
        db: Session,
        org: Organization,
        user: User,
        shelf: StorageLocation,
        products: list[ProductTemplate],
    ) -> None:
        self.engine = engine
        self.db = db
        self.org_id = org.id
        self.user_id = user.id
        self.shelf_id = shelf.id
        self.products = [product.id for product in products]
        db.commit()

    async def receive_async(
        self,
        db: AsyncSession,
        *quantities: int,
        module: str | None = _MODULE,
        on: date | None = None,
        document_type: str = 'INTERNAL_IN',
    ) -> Document:
        """Confirm a receipt of one line per quantity, a product to a line."""
        return await warehouse_api.create_and_confirm_document_async(
            db,
            self.org_id,
            DocumentCreate(
                type=document_type,
                target_location_id=self.shelf_id,
                scheduled_date=on,
                lines=[
                    DocumentLineCreate(
                        product_template_id=product,
                        expected_quantity=Decimal(quantity),
                        meta_data={_MODULE: {'day': 'one'}},
                    )
                    for product, quantity in zip(
                        self.products, quantities, strict=False
                    )
                ],
            ),
            self.user_id,
            module=module,
        )

    async def book_async(
        self, db: AsyncSession, *quantities: int, module: str = _MODULE, **fields: Any
    ) -> Document:
        doc = await self.receive_async(db, *quantities, module=module, **fields)
        return await warehouse_api.complete_document_async(
            db, self.org_id, doc.id, module, self.user_id
        )

    async def correct_async(
        self,
        db: AsyncSession,
        receipt_id: UUID,
        deltas: Mapping[UUID, int],
        module: str = _MODULE,
    ) -> Document:
        return await warehouse_api.correct_receipt_async(
            db,
            self.org_id,
            receipt_id,
            module,
            self.user_id,
            deltas={line: Decimal(delta) for line, delta in deltas.items()},
        )

    def run[T](self, work: Callable[[AsyncSession], Awaitable[T]]) -> T:
        self.db.commit()
        result = run_in_async_session(self.engine, work)
        self.db.expire_all()
        return result

    def book(self, *quantities: int, **fields: Any) -> Document:
        async def _book(db: AsyncSession) -> UUID:
            return (await self.book_async(db, *quantities, **fields)).id

        return self.document(self.run(_book))

    def correct(self, receipt: Document, *deltas: int) -> Document:
        changes = dict(zip(_ids(receipt), deltas, strict=False))

        async def _correct(db: AsyncSession) -> UUID:
            return (await self.correct_async(db, receipt.id, changes)).id

        return self.document(self.run(_correct))

    def refusal(
        self, receipt_id: UUID, deltas: Mapping[UUID, int], module: str = _MODULE
    ) -> DocumentChangeRefusedError:
        """The refusal, caught by a caller that then commits, as a module does."""

        async def _refused(db: AsyncSession) -> DocumentChangeRefusedError:
            with pytest.raises(DocumentChangeRefusedError) as refused:
                await self.correct_async(db, receipt_id, deltas, module)
            return refused.value

        return self.run(_refused)

    def document(self, doc_id: UUID) -> Document:
        doc = self.db.get(Document, doc_id)
        assert doc is not None
        return doc

    def corrections(self) -> int:
        self.db.expire_all()
        return cast(
            int,
            self.db.scalar(
                select(func.count())
                .select_from(Document)
                .where(
                    Document.organization_id == self.org_id,
                    Document.type == 'CORRECTION',
                )
            ),
        )

    def stock(self) -> list[int]:
        """What stands on the shelf per product; records and ledger agree on it."""
        self.db.expire_all()
        records = dict(
            self.db.execute(
                select(Item.template_id, func.sum(Item.quantity))
                .where(Item.organization_id == self.org_id)
                .group_by(Item.template_id)
            )
            .tuples()
            .all()
        )
        signed = case(
            (StockMove.to_location_id.is_not(None), StockMove.quantity),
            else_=-StockMove.quantity,
        )
        ledger = dict(
            self.db.execute(
                select(StockMove.product_template_id, func.sum(signed))
                .where(StockMove.organization_id == self.org_id)
                .group_by(StockMove.product_template_id)
            )
            .tuples()
            .all()
        )
        assert records == ledger
        return [int(records.get(product, 0) or 0) for product in self.products]


@pytest.fixture
def stand(
    async_engine_fixture: AsyncEngine,
    db_session: Session,
    h: ModuleTestHelper,
    doc_org: Organization,
    doc_user: User,
    doc_target_location: StorageLocation,
) -> _Stand:
    products = [
        h.create_template(doc_org, name=name) for name in ('Jam', 'Honey', 'Tea')
    ]
    return _Stand(
        async_engine_fixture,
        db_session,
        doc_org,
        doc_user,
        doc_target_location,
        products,
    )


def _lines(doc: Document) -> list[DocumentLine]:
    return sorted(doc.lines, key=lambda line: line.line_number)


def _ids(doc: Document) -> list[UUID]:
    return [line.id for line in _lines(doc)]


class TestAModuleReceivesSeveralLines:
    def test_confirming_books_nothing_and_completing_books_every_line(
        self, stand: _Stand
    ) -> None:
        async def _confirm(db: AsyncSession) -> UUID:
            return (await stand.receive_async(db, 5, 7, 2)).id

        doc_id = stand.run(_confirm)
        assert stand.document(doc_id).status == DocumentStatus.CONFIRMED.value
        assert stand.stock() == [0, 0, 0]

        async def _complete(db: AsyncSession) -> None:
            await warehouse_api.complete_document_async(
                db, stand.org_id, doc_id, _MODULE, stand.user_id
            )

        stand.run(_complete)

        receipt = stand.document(doc_id)
        assert receipt.status == DocumentStatus.COMPLETED.value
        assert receipt.created_by_module == _MODULE
        assert [line.done_quantity for line in _lines(receipt)] == [5, 7, 2]
        assert stand.stock() == [5, 7, 2]


class TestAModuleCorrectsItsOwnReceipt:
    def test_the_named_lines_change_and_the_correction_is_the_modules(
        self, stand: _Stand
    ) -> None:
        receipt = stand.book(5, 7, 2)

        correction = stand.correct(receipt, -3, 0, -2)

        assert stand.stock() == [2, 7, 0]
        assert correction.status == DocumentStatus.COMPLETED.value
        assert correction.corrects_document_id == receipt.id
        assert [
            (line.corrects_line_id, line.done_quantity) for line in _lines(correction)
        ] == [(_ids(receipt)[0], -3), (_ids(receipt)[2], -2)]
        assert correction.created_by_module == _MODULE
        assert correction.meta_data == receipt.meta_data
        assert _lines(correction)[0].meta_data == {_MODULE: {'day': 'one'}}
        created = stand.db.scalars(
            select(AuditLog).where(
                AuditLog.target_id == correction.id, AuditLog.action == 'CREATE'
            )
        ).one()
        assert created.snapshot is not None
        assert created.snapshot['module'] == _MODULE

    def test_a_receipt_loaded_before_it_was_completed_is_read_afresh(
        self, stand: _Stand
    ) -> None:
        async def _confirm(db: AsyncSession) -> tuple[UUID, UUID]:
            doc = await stand.receive_async(db, 5)
            return doc.id, _ids(doc)[0]

        doc_id, line = stand.run(_confirm)

        async def _both(loader: AsyncSession, completer: AsyncSession) -> None:
            loaded = await loader.get(Document, doc_id)
            assert loaded is not None
            assert loaded.status == DocumentStatus.CONFIRMED.value
            await warehouse_api.complete_document_async(
                completer, stand.org_id, doc_id, _MODULE, stand.user_id
            )
            await completer.commit()
            await stand.correct_async(loader, doc_id, {line: -1})
            await loader.commit()

        _in_two_sessions(stand, _both)

        assert stand.stock() == [4, 0, 0]

    @pytest.mark.usefixtures('frozen_clock')
    def test_a_receipt_of_a_closed_month_is_corrected_today(
        self,
        stand: _Stand,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        last_month = date.today().replace(day=1) - timedelta(days=1)
        receipt = stand.book(5, on=last_month)
        assert receipt.scheduled_date == last_month
        _close(client, doc_auth_headers, last_month)

        stand.correct(receipt, -1)

        assert stand.stock() == [4, 0, 0]

    def test_a_correction_held_for_approval_moves_nothing_and_can_be_cancelled(
        self, stand: _Stand, sample_check: _Check
    ) -> None:
        receipt = stand.book(5)
        sample_check.answer = 'hold'

        held = stand.correct(receipt, -1)

        assert held.status == DocumentStatus.PENDING_APPROVAL.value
        assert stand.stock() == [5, 0, 0]

        async def _cancel(db: AsyncSession) -> None:
            await warehouse_api.cancel_document_async(
                db, stand.org_id, held.id, _MODULE, stand.user_id
            )

        stand.run(_cancel)
        assert stand.document(held.id).status == DocumentStatus.CANCELLED.value
        sample_check.answer = None
        stand.correct(receipt, -5)
        assert stand.stock() == [0, 0, 0]


class TestWhatItRefuses:
    def test_another_modules_receipt_and_a_persons(self, stand: _Stand) -> None:
        other = stand.book(5, module='rentals_desk')

        async def _by_hand(db: AsyncSession) -> UUID:
            return (await stand.receive_async(db, 5, module=None)).id

        by_hand = stand.document(stand.run(_by_hand))

        for receipt in (other, by_hand):
            refused = stand.refusal(receipt.id, {_ids(receipt)[0]: -1})
            assert refused.reason == 'not_yours'
            assert _MODULE in str(refused)
        assert stand.stock() == [5, 0, 0]
        assert stand.corrections() == 0

    def test_a_receipt_of_another_organization(
        self, stand: _Stand, h: ModuleTestHelper
    ) -> None:
        receipt = stand.book(5)
        line = _ids(receipt)[0]
        stand.org_id = h.create_org('Another Org', ['core', 'warehouse']).id

        assert stand.refusal(receipt.id, {line: -1}).reason == 'not_found'

    def test_more_than_is_left_of_the_line(self, stand: _Stand) -> None:
        receipt = stand.book(5, 7)
        first, second = _ids(receipt)
        stand.correct(receipt, -3)

        refused = stand.refusal(receipt.id, {second: -1, first: -3})

        assert refused.key == 'document_correction_below_zero'
        assert refused.reason == 'invalid'
        assert '2' in str(refused)
        assert stand.stock() == [2, 7, 0]
        assert stand.corrections() == 1

    def test_more_than_is_in_stock(self, stand: _Stand) -> None:
        receipt = stand.book(5)
        record = _lines(receipt)[0].item_id

        async def _ship(db: AsyncSession) -> None:
            doc = await warehouse_api.create_and_confirm_document_async(
                db,
                stand.org_id,
                DocumentCreate(
                    type='INTERNAL_OUT',
                    source_location_id=stand.shelf_id,
                    lines=[
                        DocumentLineCreate(item_id=record, expected_quantity=Decimal(4))
                    ],
                ),
                stand.user_id,
                module=_MODULE,
            )
            await warehouse_api.complete_document_async(
                db, stand.org_id, doc.id, _MODULE, stand.user_id
            )

        stand.run(_ship)
        assert stand.stock() == [1, 0, 0]

        refused = stand.refusal(receipt.id, {_ids(receipt)[0]: -2})

        assert refused.key == 'document_correction_below_zero'
        assert stand.stock() == [1, 0, 0]
        assert stand.corrections() == 0

    def test_a_surplus_past_the_tolerance(self, stand: _Stand) -> None:
        receipt = stand.book(5)

        refused = stand.refusal(receipt.id, {_ids(receipt)[0]: 1})

        assert refused.reason == 'invalid'
        assert receipt.number in str(refused)
        assert stand.stock() == [5, 0, 0]

    def test_what_is_not_a_completed_receipt_with_that_line(
        self, stand: _Stand
    ) -> None:
        receipt = stand.book(5)
        (line,) = _ids(receipt)
        correction = stand.correct(receipt, -1)

        async def _confirm(db: AsyncSession) -> UUID:
            return (await stand.receive_async(db, 3)).id

        open_receipt = stand.document(stand.run(_confirm))
        stranger = UUID(int=7)

        unknown = stand.refusal(receipt.id, {stranger: -1})
        assert (unknown.reason, unknown.line_id) == ('unknown_line', stranger)
        nothing = stand.refusal(receipt.id, {line: 0})
        assert nothing.key == 'document_correction_no_lines'
        not_done = stand.refusal(open_receipt.id, {_ids(open_receipt)[0]: -1})
        assert not_done.reason == 'status'
        not_a_receipt = stand.refusal(correction.id, {_ids(correction)[0]: 1})
        assert not_a_receipt.key == 'document_correction_type_not_correctable'
        assert stand.stock() == [4, 0, 0]

    def test_its_own_completed_dispatch(self, stand: _Stand) -> None:
        (received,) = stand.book(5).lines
        record = received.item_id

        async def _ship(db: AsyncSession) -> UUID:
            dispatch = await warehouse_api.create_and_confirm_document_async(
                db,
                stand.org_id,
                DocumentCreate(
                    type='INTERNAL_OUT',
                    source_location_id=stand.shelf_id,
                    lines=[
                        DocumentLineCreate(
                            item_id=record,
                            expected_quantity=Decimal(2),
                        )
                    ],
                ),
                stand.user_id,
                module=_MODULE,
            )
            await warehouse_api.complete_document_async(
                db, stand.org_id, dispatch.id, _MODULE, stand.user_id
            )
            return dispatch.id

        dispatch = stand.document(stand.run(_ship))
        refused = stand.refusal(dispatch.id, {_ids(dispatch)[0]: -1})

        assert refused.key == 'document_correction_type_not_correctable'
        assert stand.stock() == [3, 0, 0]

    @pytest.mark.usefixtures('frozen_clock')
    def test_a_closed_current_month(
        self,
        stand: _Stand,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        receipt = stand.book(5)
        _close(client, doc_auth_headers, date.today())

        refused = stand.refusal(receipt.id, {_ids(receipt)[0]: -1})

        assert refused.key == 'period_closed_for_correction'
        assert date.today().strftime('%Y') in str(refused)

    @pytest.mark.parametrize('stage', ['confirm', 'post'])
    def test_what_a_pre_post_check_refuses(
        self, stand: _Stand, sample_check: _Check, stage: str
    ) -> None:
        receipt = stand.book(5)
        sample_check.refuse_at = stage

        refused = stand.refusal(receipt.id, {_ids(receipt)[0]: -1})

        assert 'A certificate is missing' in str(refused)
        assert stand.stock() == [5, 0, 0]
        assert stand.corrections() == 0


class TestCorrectionsAtTheSameMoment:
    @pytest.mark.parametrize(('delta', 'left'), [(-2, 1), (-3, 2)])
    def test_the_second_waits_and_measures_what_the_first_left(
        self, stand: _Stand, delta: int, left: int
    ) -> None:
        """Five received: two off twice leaves one, three off twice is refused."""
        receipt = stand.book(5)
        (line,) = _ids(receipt)

        async def _both(first: AsyncSession, second: AsyncSession) -> None:
            await stand.correct_async(first, receipt.id, {line: delta})
            waiting = asyncio.create_task(
                stand.correct_async(second, receipt.id, {line: delta})
            )
            assert await _parked(stand.engine, waiting, second, first)
            await first.commit()
            if left == 1:
                await waiting
            else:
                with pytest.raises(DocumentChangeRefusedError) as refused:
                    await waiting
                assert refused.value.key == 'document_correction_below_zero'
            await second.commit()

        _in_two_sessions(stand, _both)

        assert stand.stock() == [left, 0, 0]
        assert stand.corrections() == (2 if left == 1 else 1)

    def test_two_saves_that_each_correct_and_receive(self, stand: _Stand) -> None:
        """A correction and a new receipt in one transaction, twice at once."""
        receipt = stand.book(5, 7)
        first_line, second_line = _ids(receipt)

        async def _save(db: AsyncSession, line: UUID) -> None:
            await stand.correct_async(db, receipt.id, {line: -1})
            await stand.book_async(db, 10, 10)

        async def _both(first: AsyncSession, second: AsyncSession) -> None:
            await _save(first, first_line)
            waiting = asyncio.create_task(_save(second, second_line))
            assert await _parked(stand.engine, waiting, second, first)
            await first.commit()
            await waiting
            await second.commit()

        _in_two_sessions(stand, _both)

        assert stand.stock() == [24, 26, 0]
        assert stand.corrections() == 2

    def test_a_refused_correction_leaves_the_receipt_saved_beside_it(
        self, stand: _Stand
    ) -> None:
        receipt = stand.book(5)
        (line,) = _ids(receipt)

        async def _save(db: AsyncSession) -> None:
            await stand.book_async(db, 10)
            with pytest.raises(DocumentChangeRefusedError):
                await stand.correct_async(db, receipt.id, {line: -6})

        stand.run(_save)

        assert stand.stock() == [15, 0, 0]
        assert stand.corrections() == 0

    def test_a_save_that_meets_another_receipt_repeats_cleanly(
        self, stand: _Stand
    ) -> None:
        """Locks taken in opposite orders abort one transaction, whole.

        The save holds the product and wants the receipts' number; the other
        receipt drew that number and wants the product.
        """
        receipt = stand.book(5)
        (line,) = _ids(receipt)

        async def _save(db: AsyncSession) -> None:
            await stand.correct_async(db, receipt.id, {line: -1})
            await stand.book_async(db, 10)

        async def _finish(db: AsyncSession, work: Awaitable[Any]) -> bool:
            """Whether *work* is committed; a deadlock's victim is rolled back."""
            try:
                await work
            except DBAPIError as exc:
                assert sqlstate_of(exc) == '40P01'
                await db.rollback()
                return False
            await db.commit()
            return True

        async def _both(saver: AsyncSession, other: AsyncSession) -> None:
            await stand.correct_async(saver, receipt.id, {line: -1})
            arriving = await stand.receive_async(other, 100)
            saving = asyncio.create_task(_finish(saver, stand.book_async(saver, 10)))
            assert await _parked(stand.engine, saving, saver, other)
            arrived = await _finish(
                other,
                warehouse_api.complete_document_async(
                    other, stand.org_id, arriving.id, _MODULE, stand.user_id
                ),
            )
            saved = await saving
            assert [saved, arrived].count(False) == 1
            if not saved:
                await _save(saver)
                await saver.commit()
            else:
                await stand.book_async(other, 100)
                await other.commit()

        _in_two_sessions(stand, _both)

        assert stand.stock() == [114, 0, 0]
        assert stand.corrections() == 1


async def _parked(
    engine: AsyncEngine,
    door: asyncio.Task[Any],
    waiting: AsyncSession,
    holding: AsyncSession,
) -> bool:
    """Whether *door*, run on *waiting*, came to wait for a lock of *holding*."""
    pids = [_pid(waiting), _pid(holding)]
    probe_engine = engine.execution_options(isolation_level='AUTOCOMMIT')
    async with probe_engine.connect() as probe:
        deadline = asyncio.get_running_loop().time() + _PARK_TIMEOUT
        while not door.done() and asyncio.get_running_loop().time() < deadline:
            if await probe.scalar(
                text('SELECT :holder = ANY(pg_blocking_pids(:door))'),
                {'door': pids[0], 'holder': pids[1]},
            ):
                return True
            await asyncio.sleep(0.02)
    return False


def _pid(db: AsyncSession) -> int:
    return cast(int, db.info['pid'])


def _in_two_sessions(
    stand: _Stand, work: Callable[[AsyncSession, AsyncSession], Awaitable[None]]
) -> None:
    stand.db.commit()

    async def _run() -> None:
        maker = async_sessionmaker(bind=stand.engine, expire_on_commit=False)
        async with maker() as first, maker() as second:
            for db in (first, second):
                db.info['pid'] = await db.scalar(text('SELECT pg_backend_pid()'))
            await work(first, second)

    asyncio.run(_run())


def _close(client: TestClient, headers: dict[str, str], day: date) -> None:
    closed = client.post(
        f'/api/v1/warehouse/periods/{day.year}/{day.month}/close', headers=headers
    )
    assert closed.status_code == status.HTTP_200_OK, closed.text


class _Check:
    """A module's check of corrections, letting them through until told otherwise."""

    def __init__(self) -> None:
        self.answer: Any = None
        self.refuse_at: str | None = None

    async def __call__(self, db: Any, org_id: UUID, doc: DocumentToPostDTO) -> Any:
        if doc.type != 'CORRECTION':
            return None
        if self.refuse_at == doc.stage:
            raise InterceptorError(
                'A certificate is missing', error_code='CERTIFICATE_MISSING'
            )
        return self.answer if doc.stage == 'confirm' else None


@pytest.fixture
def sample_check(db_session: Session, doc_org: Organization) -> Iterator[_Check]:
    doc_org.enabled_modules = [*doc_org.enabled_modules, 'sample_checks']
    db_session.commit()
    check = _Check()
    warehouse_api.register_pre_post_check('sample_checks', check)
    yield check
    # The registry is process-wide, so the last answer stays behind: none.
    check.answer = check.refuse_at = None
