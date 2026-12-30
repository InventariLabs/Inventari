"""A receiver's answer is read up to a limit, and one attempt has one time limit.

The delivery runs in a process every organization shares, so neither the size
nor the pace of one receiver's answer may decide what it costs.
"""

from __future__ import annotations

import asyncio
import gzip
from collections.abc import AsyncIterator
from uuid import uuid4

import httpx
import pytest

from app.config import settings
from app.modules.webhooks import _webhook_delivery as delivery
from app.modules.webhooks._webhook_constants import _RESPONSE_BODY_MAX_BYTES
from app.modules.webhooks.models import WebhookEndpoint


def _endpoint() -> WebhookEndpoint:
    return WebhookEndpoint(
        id=uuid4(),
        url='http://127.0.0.1:9/hook',
        http_method='POST',
        timeout_seconds=1,
        secret=None,
    )


def _answer_with(
    monkeypatch: pytest.MonkeyPatch,
    chunks: AsyncIterator[bytes],
    headers: dict[str, str] | None = None,
) -> list[httpx.Request]:
    """Let the real client talk to a receiver that answers 200 with *chunks*."""
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, headers=headers, content=chunks)

    real = httpx.AsyncClient
    monkeypatch.setattr(settings, 'WEBHOOKS_ALLOW_PRIVATE_NETWORKS', True)
    monkeypatch.setattr(
        delivery.httpx,
        'AsyncClient',
        lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs),
    )
    return requests


async def _deliver() -> tuple[bool, int | None, str | None, str | None]:
    return await delivery._attempt_delivery(
        _endpoint(), b'{}', {'event': 'item.created'}, delivery_id='d-1'
    )


@pytest.mark.asyncio
async def test_a_huge_answer_is_not_read_past_the_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    served = 0

    async def huge() -> AsyncIterator[bytes]:
        nonlocal served
        for _ in range(50):
            served += 1
            yield b'x' * 65536

    requests = _answer_with(monkeypatch, huge())

    success, status_code, body, _ = await _deliver()

    assert (success, status_code) == (True, 200)
    assert body == 'x' * _RESPONSE_BODY_MAX_BYTES
    assert served == 1
    # A compressed answer would expand in memory before any limit saw it.
    assert requests[0].headers['Accept-Encoding'] == 'identity'


@pytest.mark.asyncio
async def test_a_compressed_answer_is_not_inflated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def packed() -> AsyncIterator[bytes]:
        yield gzip.compress(b'y' * 10_000_000)

    _answer_with(monkeypatch, packed(), headers={'Content-Encoding': 'gzip'})

    success, _, body, _ = await _deliver()

    assert success is True
    assert body is not None
    assert 'yyyy' not in body
    # The delivery log is a text column, which takes no NUL.
    assert '\x00' not in body


@pytest.mark.asyncio
async def test_a_dripped_answer_runs_out_of_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Every byte arrives well inside the timeout; the attempt as a whole does not."""

    async def drip() -> AsyncIterator[bytes]:
        for _ in range(15):
            await asyncio.sleep(0.2)
            yield b'.'

    _answer_with(monkeypatch, drip())

    success, status_code, _, error = await _deliver()

    assert (success, status_code) == (False, None)
    assert error == 'Timeout after 1s'
