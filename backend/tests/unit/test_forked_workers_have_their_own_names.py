"""Workers forked from one import are separate Redis consumers.

The production server imports the application once, so the event bus and the
task scheduler every worker holds are copies of one object. A shared consumer
name would let one worker take another's pending messages for its own.
"""

from __future__ import annotations

import copy
from unittest.mock import AsyncMock, MagicMock

import pytest
import redis.asyncio

from app.core import _event_bus, scheduler

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ('module', 'at_import'),
    [(_event_bus, _event_bus.EventBus), (scheduler, scheduler.TaskScheduler)],
)
async def test_each_worker_connects_under_its_own_name(
    monkeypatch, module, at_import
) -> None:
    monkeypatch.setattr(redis.asyncio, 'from_url', MagicMock())
    monkeypatch.setattr(module, 'ensure_consumer_group', AsyncMock())
    imported = at_import()
    workers = [copy.copy(imported), copy.copy(imported)]

    for worker in workers:
        await worker.connect('redis://unused')

    assert workers[0]._node_id != workers[1]._node_id
