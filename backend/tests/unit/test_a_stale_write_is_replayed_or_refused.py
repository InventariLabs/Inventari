"""A stale write is replayed when it can be, and answered as a conflict when not.

A versioned row's UPDATE that matches nothing (``StaleDataError``) means
somebody wrote the row after this request read it. The retry middleware
replays such a request like a deadlocked one: the replay reads the row again,
so an edit naming its copy is then refused with the record's current
version, and one naming none is applied. A request that cannot be replayed
is answered 409 ``EDIT_CONFLICT``, never a 500.
"""

from __future__ import annotations

import json

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.orm.exc import StaleDataError
from starlette.requests import Request

from app.core import db_retry
from app.core.edit_version import etag_of, if_match_holds


@pytest.mark.parametrize(
    ('if_match', 'holds'),
    [
        (None, True),
        ('*', True),
        ('"4"', True),
        ('4', True),
        ('"2", "4"', True),
        ('"3"', False),
        ('W/"4"', False),
        ('garbage', False),
    ],
)
def test_if_match_holds_for_the_current_version_only(if_match, holds):
    assert if_match_holds(if_match, 4) is holds


def test_the_etag_is_the_quoted_version():
    assert etag_of(7) == '"7"'


async def test_a_stale_write_is_replayed(monkeypatch):
    async def _no_wait(_delay: float) -> None:
        return None

    monkeypatch.setattr(db_retry, '_sleep', _no_wait)
    attempts = 0
    app = FastAPI()

    @app.put('/probe')
    async def probe() -> dict:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise StaleDataError('UPDATE statement on table expected 1 row; 0 matched')
        return {'attempts': attempts}

    # Where ``app.main`` puts it: inside the outermost error handler.
    app.add_middleware(db_retry.TransactionRetryMiddleware)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url='http://t') as client:
        response = await client.put('/probe')

    assert response.status_code == 200
    assert response.json() == {'attempts': 2}
    assert response.headers[db_retry.RETRY_ATTEMPTS_HEADER] == '2'


async def test_a_stale_write_that_cannot_be_replayed_is_a_conflict():
    from app.main import global_exception_handler

    request = Request(
        {
            'type': 'http',
            'method': 'PUT',
            'path': '/api/v1/items/x',
            'headers': [(b'accept-language', b'pl')],
            'query_string': b'',
        }
    )

    response = await global_exception_handler(request, StaleDataError('0 matched'))

    assert response.status_code == 409
    detail = json.loads(response.body)['detail']
    assert detail['code'] == 'EDIT_CONFLICT'
    assert detail['message'].startswith('Ktoś inny zmienił')
