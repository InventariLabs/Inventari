"""A door called while another transaction holds its row.

The staging for "the decision waits for a transition in flight": one
transaction changes a row's status and does not commit yet, the door under
test runs on a connection of its own, and the change commits only once the
door either waits for a lock or has returned. A door that reads the row
without its lock decides on the status from before the change; a door that
takes the lock decides on the one the change left.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import Executable, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings

#: Seconds the door has to reach its lock or return before the staging fails.
_PATIENCE = 30

_WAITING_FOR_A_LOCK = text(
    'SELECT count(*) FROM pg_stat_activity '
    "WHERE datname = current_database() AND wait_event_type = 'Lock'"
)


async def meet_a_held_row(
    held_change: Executable, door: Callable[[AsyncSession], Awaitable[Any]]
) -> Any:
    """Run *door* against a row whose *held_change* is not committed yet.

    Answers what the door returned, or the exception it raised. The door's
    transaction commits when it returns, as a request's does.
    """
    url = settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1)
    engine = create_async_engine(url, poolclass=NullPool)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def through_the_door() -> Any:
        async with factory() as session:
            outcome = await door(session)
            await session.commit()
            return outcome

    try:
        async with factory() as holder:
            await holder.execute(held_change)
            task = asyncio.create_task(through_the_door())
            async with asyncio.timeout(_PATIENCE), factory() as watcher:
                while not task.done():
                    waiting = await watcher.scalar(_WAITING_FOR_A_LOCK)
                    # The view is a snapshot per transaction.
                    await watcher.rollback()
                    if waiting:
                        break
                    await asyncio.sleep(0.02)
            await holder.commit()
        (outcome,) = await asyncio.gather(task, return_exceptions=True)
        return outcome
    finally:
        await engine.dispose()
