"""Two people press at once: the record is left with one active public link.

The second press starts while the first is written and not yet committed.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.cli import _module_orphans
from app.core.public_links import PublicLinks, PublicLinkState
from app.models.organization import Organization
from app.models.public_link import PublicLink
from app.services.organization_export._scope import plan_export
from tests.integration._shelf import run_in_async_session

pytestmark = [pytest.mark.integration]

LINKS = PublicLinks('example_widgets', page='/public/example-widgets')
Press = Callable[[AsyncSession], Coroutine[Any, Any, PublicLinkState]]


def _issue(organization_id: UUID, record_id: UUID) -> Press:
    return lambda db: LINKS.issue_async(
        db, organization_id, record_id, user_id=None, name='Shelf'
    )


def _replace(organization_id: UUID, record_id: UUID) -> Press:
    return lambda db: LINKS.replace_async(
        db, organization_id, record_id, user_id=None, name='Shelf'
    )


async def _two_presses(
    engine: AsyncEngine, press: Press
) -> tuple[PublicLinkState, PublicLinkState]:
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with maker() as one, maker() as two, maker() as probe:
        pid = await two.scalar(text('SELECT pg_backend_pid()'))
        first = await press(one)
        waiting = asyncio.create_task(press(two))
        async with asyncio.timeout(10):
            while not await probe.scalar(
                text('SELECT cardinality(pg_blocking_pids(:pid)) > 0'), {'pid': pid}
            ):
                assert not waiting.done(), 'the second press did not wait'
                await asyncio.sleep(0.02)
        await one.commit()
        second = await waiting
        await two.commit()
        return first, second


def _statuses(db: Session, record_id: UUID) -> list[str]:
    db.expire_all()
    return sorted(
        db.scalars(select(PublicLink.status).where(PublicLink.record_id == record_id))
    )


class TestTwoPressesAtOnce:
    def test_two_first_issues_give_both_the_same_address(
        self,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        test_household: Organization,
    ) -> None:
        record_id = uuid4()

        first, second = asyncio.run(
            _two_presses(async_engine_fixture, _issue(test_household.id, record_id))
        )

        assert first.url is not None
        assert first.url == second.url
        assert _statuses(db_session, record_id) == ['ACTIVE']

    def test_two_replacements_leave_the_later_one(
        self,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        test_household: Organization,
    ) -> None:
        record_id = uuid4()
        run_in_async_session(async_engine_fixture, _issue(test_household.id, record_id))

        _, second = asyncio.run(
            _two_presses(async_engine_fixture, _replace(test_household.id, record_id))
        )

        assert _statuses(db_session, record_id) == ['ACTIVE', 'REPLACED', 'REPLACED']
        shown = run_in_async_session(
            async_engine_fixture,
            lambda db: LINKS.read_async(db, test_household.id, record_id),
        )
        assert shown.url == second.url


class TestALinkNoKeyOpens:
    def test_it_is_shown_without_its_address_and_can_be_replaced(
        self,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        test_household: Organization,
    ) -> None:
        record_id = uuid4()
        run_in_async_session(async_engine_fixture, _issue(test_household.id, record_id))
        link = db_session.scalars(
            select(PublicLink).where(PublicLink.record_id == record_id)
        ).one()
        link.token_sealed = 'enc:v1:sealed-under-a-lost-key'
        db_session.commit()

        shown = run_in_async_session(
            async_engine_fixture, _issue(test_household.id, record_id)
        )
        replaced = run_in_async_session(
            async_engine_fixture, _replace(test_household.id, record_id)
        )

        assert (shown.state, shown.url, shown.qr) == ('active', None, None)
        assert replaced.url is not None


class TestWhatIsSaidAboutTheLinks:
    def test_an_organizations_export_leaves_the_token_out(
        self, db_session: Session
    ) -> None:
        plan = plan_export(db_session.connection())

        exported = {table.name: table for table in plan.tables}
        assert set(exported['public_links'].omitted) == {'token_sha256', 'token_sealed'}

    def test_an_uninstall_counts_the_links_of_that_module(
        self,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        test_household: Organization,
    ) -> None:
        for _ in range(2):
            run_in_async_session(
                async_engine_fixture, _issue(test_household.id, uuid4())
            )

        group = _module_orphans._public_link_group(db_session, 'example_widgets')

        assert group is not None
        assert group.reads_as() == "2 public links to this module's records"
        assert _module_orphans._public_link_group(db_session, 'example') is None
