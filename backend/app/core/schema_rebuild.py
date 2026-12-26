"""Who may rewrite the schema, and how a background job learns it is happening.

A demo rebuild drops and rebuilds the schema under a running backend, so
periodic jobs check the advisory lock the rebuild already holds
(``app.cli._migration_lock``).
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

#: Shared by every process that may rewrite the schema: migrating backends and
#: a database rebuild.
MIGRATION_LOCK_KEY = 727301


@asynccontextmanager
async def schema_held_steady() -> AsyncIterator[bool]:
    """Hold the schema still for the length of a job, or say it is being rewritten.

    Yields ``True`` when the job may run: a shared claim on the key lasts for
    the block, so a rebuild asking exclusively waits. Yields ``False`` when a
    rebuild or migration holds or waits for it.

    The claim is transaction-scoped (``pg_try_advisory_xact_lock_shared``), so
    it is released through a pooler and if the connection dies. An unreachable
    database yields ``True``: the job then fails loudly on its own.
    """
    from sqlalchemy import text
    from sqlalchemy.exc import SQLAlchemyError

    from app.database import AsyncSessionLocal

    db = AsyncSessionLocal()  # type: ignore[misc]
    try:
        granted = await db.scalar(
            text('SELECT pg_try_advisory_xact_lock_shared(:key)'),
            {'key': MIGRATION_LOCK_KEY},
        )
    except (SQLAlchemyError, OSError):
        granted = True
    try:
        yield bool(granted)
    finally:
        await db.close()
