"""Shutdown leaves no async engine or session factory behind for the next run."""

import pytest

from app import _lifespan, database

pytestmark = pytest.mark.unit


async def test_shutdown_forgets_the_engine_and_session_factory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    disposed: list[bool] = []

    class _Engine:
        async def dispose(self) -> None:
            disposed.append(True)

    engine = _Engine()
    monkeypatch.setattr(database, 'async_engine', engine)
    monkeypatch.setattr(database, 'AsyncSessionLocal', object())

    async def nothing(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(_lifespan.task_scheduler, 'stop_all_async', nothing)
    monkeypatch.setattr(_lifespan, '_shutdown_modules', nothing)
    monkeypatch.setattr(_lifespan.notification_hub, 'disconnect_redis', nothing)
    monkeypatch.setattr(_lifespan.event_bus, 'disconnect', nothing)

    await _lifespan._run_shutdown(None, engine)

    assert disposed == [True]
    assert database.async_engine is None
    assert database.AsyncSessionLocal is None
