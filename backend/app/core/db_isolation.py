"""Throwaway databases for migration tests, without the teardown bill.

``DROP DATABASE`` waits for a checkpoint, which under ``pytest -n auto``
made teardowns take minutes. So each xdist worker gets one long-lived
database, emptied on the way in with ``DROP SCHEMA public CASCADE``.

Emptied rather than recreated, ``search_path`` stays ``public``: historical
migrations name tables ``public.<name>``, so another schema would split their
existence guards from their DDL.

The name carries the run id, so a killed run's leftover is never reused and
``drop_run_databases`` cannot hit another run.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from uuid import uuid4

from sqlalchemy import create_engine, text

from app.config import settings

# Created by this process; a worker runs one test at a time, so one scratch
# database is enough.
_created: set[str] = set()

# Shared with the sweep in ``drop_run_databases``: a mismatch leaks databases.
_SCRATCH_BASE = 'test_scratch'


def _scratch_db_name() -> str:
    """Name of this worker's scratch database — this run's, and no other's."""
    return run_scoped_db_name(_SCRATCH_BASE, os.environ.get('PYTEST_XDIST_WORKER'))


def _admin_url() -> str:
    """URL of the maintenance database, used for issuing CREATE DATABASE."""
    return f'{settings.DATABASE_URL.rsplit("/", 1)[0]}/postgres'


def _ensure_database(name: str) -> None:
    """Create the scratch database once per worker process."""
    if name in _created:
        return
    admin = create_engine(_admin_url(), isolation_level='AUTOCOMMIT')
    try:
        with admin.connect() as conn:
            exists = conn.execute(
                text('SELECT 1 FROM pg_database WHERE datname = :n'), {'n': name}
            ).scalar()
            if not exists:
                conn.execute(text(f'CREATE DATABASE "{name}"'))
    finally:
        admin.dispose()
    _created.add(name)


@contextmanager
def isolated_db_url(prefix: str = 'test') -> Iterator[str]:
    """Yield a URL to an empty database, reused across calls in this worker.

    *prefix* is only for readability: the name comes from the worker and run ids.
    """
    name = _scratch_db_name()
    _ensure_database(name)
    url = f'{settings.DATABASE_URL.rsplit("/", 1)[0]}/{name}'

    # Wipe on the way in; pytest_sessionfinish drops the database.
    engine = create_engine(url, isolation_level='AUTOCOMMIT')
    try:
        with engine.connect() as conn:
            conn.execute(text('DROP SCHEMA IF EXISTS public CASCADE'))
            conn.execute(text('CREATE SCHEMA public'))
    finally:
        engine.dispose()

    yield url


# Set once this process has minted its own run id (see ``controller_run_id``).
_run_started = False


def controller_run_id(*, mint: bool = False) -> str:
    """This run's identity, worn by every database it creates.

    The controller asks with ``mint=True`` before xdist spawns workers, which
    inherit it, so a sweep for one run's databases cannot delete those of a
    running suite. Minting overwrites an ``INVENTARI_TEST_RUN_ID`` exported in
    the shell, or every run from it would share one id; a second mint in the
    process keeps the first.
    """
    global _run_started
    if mint and not _run_started:
        os.environ['INVENTARI_TEST_RUN_ID'] = uuid4().hex[:10]
        _run_started = True
    return os.environ.setdefault('INVENTARI_TEST_RUN_ID', uuid4().hex[:10])


def run_scoped_db_name(base: str, worker_id: str | None) -> str:
    """A test database name unique to its run.

    *worker_id* is the xdist worker suffix, ``None`` for a single process.
    """
    if worker_id:
        return f'{base}_r{controller_run_id()}_{worker_id}'
    return f'{base}_r{controller_run_id()}'


def drop_run_databases(database_url: str, base: str, run_id: str) -> list[str]:
    """Drop every database wearing this run's id (worker and scratch ones), and
    name what was dropped.

    ``WITH (FORCE)`` because a killed worker leaves connections behind.
    """
    admin_url = f'{database_url.rsplit("/", 1)[0]}/postgres'
    prefixes = (f'{base}_r{run_id}', f'{_SCRATCH_BASE}_r{run_id}')
    admin = create_engine(admin_url, isolation_level='AUTOCOMMIT')
    dropped: list[str] = []
    try:
        with admin.connect() as conn:
            for prefix in prefixes:
                names = [
                    row[0]
                    for row in conn.execute(
                        text('SELECT datname FROM pg_database WHERE datname LIKE :p'),
                        {'p': f'{prefix}%'},
                    )
                ]
                for name in names:
                    conn.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
                    dropped.append(name)
    finally:
        admin.dispose()
    return dropped
