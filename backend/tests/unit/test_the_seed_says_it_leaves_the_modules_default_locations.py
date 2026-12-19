"""The demo seed says out loud that it does not seed a module's default locations.

The module declares starter storage locations, but enabling it without a user
skips them, and the seed builds its own hierarchy (a ``Main Warehouse`` among
it) that would only duplicate them. The module logs the skip; the run's own
output carries it too, so the omission is a decision a reader can see rather
than a warning in a log.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest

import seed_demo_data
from app import database
from app.services import module_lifecycle_service


class _Session:
    async def __aenter__(self) -> _Session:
        return self

    async def __aexit__(self, *_exc: Any) -> None:
        return None

    async def commit(self) -> None:
        return None


def test_the_run_reports_that_the_default_locations_are_not_seeded(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    enabled: list[Any] = []

    async def _enable(modules: Any, organization_id: Any, *, db: Any, user: Any = None):
        enabled.append((list(modules), user))

    def _on_own_engine(work: Any) -> None:
        asyncio.run(work(_Session()))

    monkeypatch.setattr(module_lifecycle_service, 'enable_modules_async', _enable)
    monkeypatch.setattr(seed_demo_data, '_run_on_own_engine', _on_own_engine)

    seed_demo_data._ensure_module_catalogues(uuid.uuid4())

    out = capsys.readouterr().out
    assert [m.metadata.name for m in enabled[0][0]] == ['equipment']
    assert enabled[0][1] is None
    assert 'default storage locations: not seeded' in out


def test_the_run_leaves_the_application_database_handles_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The seed runs on its own engine, never rebinding the app's handles.

    A leftover session factory on the app is what let the stats stream start
    streaming in a later test; the seed must not create one.
    """
    enabled: list[Any] = []

    async def _enable(modules: Any, organization_id: Any, *, db: Any, user: Any = None):
        enabled.append(list(modules))

    def _must_not_rebind() -> None:
        raise AssertionError('the seed must not initialise the application engine')

    def _on_own_engine(work: Any) -> None:
        asyncio.run(work(_Session()))

    engine_sentinel = object()
    factory_sentinel = object()
    monkeypatch.setattr(module_lifecycle_service, 'enable_modules_async', _enable)
    monkeypatch.setattr(seed_demo_data, '_run_on_own_engine', _on_own_engine)
    monkeypatch.setattr(database, 'init_async_engine', _must_not_rebind)
    monkeypatch.setattr(database, 'async_engine', engine_sentinel)
    monkeypatch.setattr(database, 'AsyncSessionLocal', factory_sentinel)

    seed_demo_data._ensure_module_catalogues(uuid.uuid4())

    assert [m.metadata.name for m in enabled[0]] == ['equipment']
    assert database.async_engine is engine_sentinel
    assert database.AsyncSessionLocal is factory_sentinel
