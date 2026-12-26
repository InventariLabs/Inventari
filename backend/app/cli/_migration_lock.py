"""The advisory lock that keeps a schema rebuild and a migration apart.

A rebuild is several statements, and its first, the sweep in ``_reset_sweep``,
terminates the application role's sessions, so a migration started beside it would
die mid-DDL. A rebuild therefore takes, for its whole destructive part, the lock
the entrypoint holds to serialise migrations (``docs/SCALING.md``). Background jobs
check it before each tick (``app.core.schema_rebuild``) and pause.

The lock session's name tells the sweep what to spare: a backend waiting for the
lock must not be terminated while the rebuild holds it.

A waiter polls instead of blocking in ``pg_advisory_lock``: the holder may run
``CREATE INDEX CONCURRENTLY``, which waits for every running transaction,
including a blocked lock statement. PostgreSQL reports no deadlock and both would
wait for ever.
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from app.core.schema_rebuild import MIGRATION_LOCK_KEY

#: The ``pg_stat_activity`` name of a session holding or awaiting the lock. The
#: sweep spares it, so the entrypoint and ``hold_migration_lock`` must both use it.
MIGRATION_LOCK_APPLICATION_NAME = 'inventari-migration'

#: How long a waiter sleeps between two tries of the lock.
LOCK_POLL_SECONDS = 1.0


def wait_for_the_migration_lock(
    try_lock: Callable[[], bool], sleep: Callable[[float], None] = time.sleep
) -> None:
    """Return once ``try_lock`` has taken the lock, trying again every second.

    ``try_lock`` runs ``SELECT pg_try_advisory_lock(MIGRATION_LOCK_KEY)`` on the
    session that will hold the lock. The entrypoint and ``hold_migration_lock``
    both wait here, so no running statement blocks a concurrent index build.
    """
    while not try_lock():
        sleep(LOCK_POLL_SECONDS)


def migration_database_url() -> str | None:
    """The direct-to-Postgres URL the advisory lock has to be taken on.

    ``MIGRATION_DATABASE_URL`` when set: a session-scoped lock taken through a
    transaction-mode pooler can outlive its client (§1.2 of ``docs/SCALING.md``).
    Falls back to ``DATABASE_URL``, as the entrypoint does.
    """
    return os.getenv('MIGRATION_DATABASE_URL') or os.getenv('DATABASE_URL')


@contextmanager
def hold_migration_lock() -> Iterator[None]:
    """Take the migration lock for the duration of the block.

    For a schema rebuild, not a request. A running migration finishes first, and a
    backend starting during the block waits before migrating.
    """
    from sqlalchemy import create_engine, text
    from sqlalchemy.pool import NullPool

    database_url = migration_database_url()
    if not database_url:
        raise RuntimeError(
            'neither MIGRATION_DATABASE_URL nor DATABASE_URL is set, so there '
            'is no database to take the migration lock on'
        )

    # NullPool closes the connection on check-in, so the session lock cannot linger
    # on a pooled connection.
    engine = create_engine(
        database_url,
        poolclass=NullPool,
        connect_args={'application_name': MIGRATION_LOCK_APPLICATION_NAME},
    )
    try:
        with engine.connect() as connection:
            connection = connection.execution_options(isolation_level='AUTOCOMMIT')
            wait_for_the_migration_lock(
                lambda: bool(
                    connection.execute(
                        text('SELECT pg_try_advisory_lock(:key)'),
                        {'key': MIGRATION_LOCK_KEY},
                    ).scalar()
                )
            )
            try:
                yield
            finally:
                connection.execute(
                    text('SELECT pg_advisory_unlock(:key)'),
                    {'key': MIGRATION_LOCK_KEY},
                )
    finally:
        engine.dispose()
