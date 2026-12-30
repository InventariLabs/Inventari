"""What people without an account ask of a module's record.

A request is theirs to withdraw by a secret only their browser holds, counts for
a while, and is deleted with the name in it after the day the module names.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
import time_machine
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core import public_requests
from app.core.exceptions import ServiceRejectionError
from app.core.public_requests import PublicRequests
from app.core.testing import ModuleTestHelper
from app.models.public_request import PublicRequest
from app.services.table_retention import purge_due_public_requests
from tests.integration._shelf import run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

REQUESTS = PublicRequests('example_widgets')
RECORD, THING, OTHER_THING = uuid4(), uuid4(), uuid4()


def _secret(letter: str) -> str:
    return letter * 43


class Queue:
    def __init__(
        self,
        engine: AsyncEngine,
        db: Session,
        org_id: UUID,
        clock: time_machine.Traveller,
    ) -> None:
        self.engine, self.db, self.org_id = engine, db, org_id
        self.clock = clock

    def run[T](self, work: Callable[[AsyncSession], Awaitable[T]]) -> T:
        return run_in_async_session(self.engine, work)

    def add(
        self,
        secret: str,
        quantity: str = '2',
        *,
        item: UUID = THING,
        lasts: timedelta = timedelta(days=7),
        keep_until: date | None = None,
    ) -> public_requests.PublicRequestState | None:
        # The oldest goes first, so each is sent a moment after the one before.
        self.clock.shift(1)
        return self.run(
            lambda db: REQUESTS.add_async(
                db,
                self.org_id,
                RECORD,
                item_id=item,
                name='Zosia',
                quantity=Decimal(quantity),
                secret=secret,
                expires_at=datetime.now(UTC) + lasts,
                delete_after=keep_until or date(2099, 1, 1),
            )
        )

    def open(self) -> list[tuple[UUID, Decimal]]:
        found = self.run(lambda db: REQUESTS.open_async(db, self.org_id, RECORD))
        return [(r.item_id, r.quantity) for r in found]

    def totals(self) -> dict[UUID, Decimal]:
        return self.run(
            lambda db: REQUESTS.totals_async(db, self.org_id, [RECORD])
        ).get(RECORD, {})


@pytest.fixture
def queue(
    async_engine_fixture: AsyncEngine,
    db_session: Session,
    h: ModuleTestHelper,
    frozen_clock: time_machine.Traveller,
) -> Queue:
    org = h.create_org('Askers', ['core', 'example_widgets'])
    db_session.commit()
    return Queue(async_engine_fixture, db_session, org.id, frozen_clock)


class TestAsking:
    def test_open_requests_are_listed_oldest_first_and_summed(
        self, queue: Queue
    ) -> None:
        queue.add(_secret('a'), '2')
        queue.add(_secret('b'), '1.5', item=OTHER_THING)
        queue.add(_secret('c'), '3')

        assert queue.open() == [(THING, 2), (OTHER_THING, Decimal('1.5')), (THING, 3)]
        assert queue.totals() == {THING: 5, OTHER_THING: Decimal('1.5')}

    def test_the_same_send_twice_is_one_request(self, queue: Queue) -> None:
        first = queue.add(_secret('a'), '2')
        again = queue.add(_secret('a'), '2')

        assert first is not None and again is not None
        assert first.id == again.id
        assert queue.totals() == {THING: 2}

    def test_one_past_its_time_no_longer_counts(self, queue: Queue) -> None:
        queue.add(_secret('a'), lasts=timedelta(seconds=-1))

        assert queue.open() == []
        assert queue.totals() == {}

    def test_an_expired_one_is_sent_anew(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2', lasts=timedelta(seconds=-1))

        queue.add(_secret('a'), '3')

        assert queue.totals() == {THING: 3}

    def test_a_full_record_takes_no_more(
        self, queue: Queue, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(public_requests, 'MAX_OPEN', 2)
        queue.add(_secret('a'))
        queue.add(_secret('b'))

        assert queue.add(_secret('c')) is None
        assert queue.add(_secret('a')) is not None

    def test_a_short_secret_is_refused(self, queue: Queue) -> None:
        with pytest.raises(ServiceRejectionError):
            queue.add('guess')

    def test_two_at_once_cannot_pass_the_limit(
        self, queue: Queue, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(public_requests, 'MAX_OPEN', 1)

        async def _both(db: AsyncSession) -> list[bool]:
            async def _one(letter: str) -> bool:
                async with AsyncSession(queue.engine) as session:
                    added = await REQUESTS.add_async(
                        session,
                        queue.org_id,
                        RECORD,
                        item_id=THING,
                        name=letter,
                        quantity=Decimal(1),
                        secret=_secret(letter),
                        expires_at=datetime.now(UTC) + timedelta(days=1),
                        delete_after=date(2099, 1, 1),
                    )
                    await asyncio.sleep(0.2)
                    await session.commit()
                    return added is not None

            return list(await asyncio.gather(_one('a'), _one('b')))

        assert sorted(queue.run(_both)) == [False, True]


class TestTakingBack:
    def test_the_secret_finds_and_withdraws_its_own_request(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')
        queue.add(_secret('b'), '3')

        asked = [_secret('a'), _secret('z')]
        mine = queue.run(
            lambda db: REQUESTS.find_async(db, queue.org_id, RECORD, asked)
        )
        gone = queue.run(
            lambda db: REQUESTS.withdraw_async(db, queue.org_id, RECORD, _secret('a'))
        )

        assert {s: r.quantity for s, r in mine.items()} == {_secret('a'): 2}
        assert gone is True
        assert queue.totals() == {THING: 3}

    def test_a_person_removes_one_by_its_id(self, queue: Queue) -> None:
        made = queue.add(_secret('a'))
        assert made is not None

        removed = queue.run(
            lambda db: REQUESTS.remove_async(db, queue.org_id, RECORD, made.id)
        )

        assert removed is True
        assert queue.open() == []

    def test_another_organization_removes_nothing(
        self, queue: Queue, h: ModuleTestHelper
    ) -> None:
        made = queue.add(_secret('a'))
        assert made is not None
        other = h.create_org('Others', ['core'])
        queue.db.commit()

        removed = queue.run(
            lambda db: REQUESTS.remove_async(db, other.id, RECORD, made.id)
        )

        assert removed is False
        assert queue.totals() == {THING: 2}

    def test_what_arrived_is_taken_off_the_oldest_first(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')
        queue.add(_secret('b'), '3')
        queue.add(_secret('c'), '4', item=OTHER_THING)

        queue.run(
            lambda db: REQUESTS.lower_async(db, queue.org_id, RECORD, THING, Decimal(4))
        )

        assert queue.open() == [(THING, 1), (OTHER_THING, 4)]

    def test_its_sender_still_reads_what_they_asked(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')

        queue.run(
            lambda db: REQUESTS.lower_async(db, queue.org_id, RECORD, THING, Decimal(2))
        )
        mine = queue.run(
            lambda db: REQUESTS.find_async(db, queue.org_id, RECORD, [_secret('a')])
        )

        assert [(r.asked, r.quantity) for r in mine.values()] == [(2, 0)]
        assert queue.open() == []

    def test_requests_follow_a_thing_that_became_another(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')
        queue.add(_secret('b'), '3', item=OTHER_THING)

        queue.run(
            lambda db: REQUESTS.move_item_async(
                db, queue.org_id, RECORD, THING, into=OTHER_THING
            )
        )

        assert queue.totals() == {OTHER_THING: 5}

    def test_a_thing_that_is_gone_takes_its_requests(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')
        queue.add(_secret('b'), '3', item=OTHER_THING)

        queue.run(
            lambda db: REQUESTS.move_item_async(
                db, queue.org_id, RECORD, THING, into=None
            )
        )

        assert queue.open() == [(OTHER_THING, 3)]

    def test_more_than_was_asked_leaves_nothing_below_zero(self, queue: Queue) -> None:
        queue.add(_secret('a'), '2')

        queue.run(
            lambda db: REQUESTS.lower_async(db, queue.org_id, RECORD, THING, Decimal(9))
        )

        assert queue.open() == []


class TestDeleting:
    def test_names_are_deleted_after_the_day_the_module_names(
        self, queue: Queue
    ) -> None:
        today = datetime.now(UTC).date()
        queue.add(_secret('a'), keep_until=today - timedelta(days=1))
        queue.add(_secret('b'), keep_until=today)

        deleted = queue.run(purge_due_public_requests)

        assert deleted == 1
        assert len(queue.db.scalars(select(PublicRequest)).all()) == 1

    def test_the_day_can_be_moved(self, queue: Queue) -> None:
        today = datetime.now(UTC).date()
        queue.add(_secret('a'), keep_until=today + timedelta(days=30))

        queue.run(
            lambda db: REQUESTS.keep_until_async(
                db, queue.org_id, RECORD, today - timedelta(days=1)
            )
        )

        assert queue.run(purge_due_public_requests) == 1
