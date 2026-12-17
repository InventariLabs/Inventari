"""The request log line of a refused request names the refusal.

A 4xx line carries the status and, after it, the refusal's machine ``code`` and
the field it names (``409 code=PERIOD_CLOSED``), or for a request the
framework refused the location and type of each failing field
(``422 fields=body.rate:int_parsing``). The sentence a person reads and the
value they sent never reach the log: both can hold names and figures, and the
code says what the catalogue sentence says.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict

from app._middleware import PerformanceMiddleware
from app.core.exceptions import ConflictException, ValidationException

SECRET_SENTENCE = 'The period of Acme Ltd is closed'
SECRET_INPUT = 'a-value-the-person-typed'


class _Rate(BaseModel):
    rate: int


class _Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')

    rate: int


def _build_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(PerformanceMiddleware)

    @app.get('/ok')
    async def ok():
        return {'fine': True}

    @app.post('/conflict')
    async def conflict():
        raise ConflictException('PERIOD_CLOSED', SECRET_SENTENCE)

    @app.post('/invalid')
    async def invalid():
        raise ValidationException(SECRET_SENTENCE, field='quantity')

    @app.post('/rate')
    async def rate(body: _Rate):
        return {}

    @app.post('/strict')
    async def strict(body: _Strict):
        return {}

    @app.get('/plain')
    async def plain():
        return PlainTextResponse(SECRET_SENTENCE, status_code=400)

    @app.get('/array')
    async def array():
        return JSONResponse(['not', 'an', 'object'], status_code=409)

    @app.get('/chunked')
    async def chunked():
        def parts() -> Iterator[bytes]:
            yield b'{"detail": {"code": "SPLIT_'
            yield b'ACROSS_CHUNKS", "message": "x"}}'

        return StreamingResponse(
            parts(), status_code=409, media_type='application/json'
        )

    @app.get('/huge')
    async def huge():
        body = {'detail': {'code': 'TOO_BIG_TO_READ', 'message': 'x' * 200_000}}
        return JSONResponse(body, status_code=409)

    return app


@pytest.fixture
def lines() -> Iterator[list[str]]:
    collected: list[str] = []

    class _Collect(logging.Handler):
        def emit(self, record):
            collected.append(record.getMessage())

    handler = _Collect()
    logger = logging.getLogger('app.middleware')
    saved_level = logger.level
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    try:
        yield collected
    finally:
        logger.removeHandler(handler)
        logger.setLevel(saved_level)


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(_build_app()) as test_client:
        yield test_client


def _the_line(lines: list[str], path: str) -> str:
    matching = [line for line in lines if f' {path}"' in line]
    assert len(matching) == 1, f'one line per request, got {matching}'
    return matching[0]


class TestACodedRefusal:
    def test_the_code_follows_the_status(self, client, lines):
        client.post('/conflict')

        assert ' 409 code=PERIOD_CLOSED [time:' in _the_line(lines, '/conflict')

    def test_the_field_the_refusal_names_is_logged_too(self, client, lines):
        client.post('/invalid')

        line = _the_line(lines, '/invalid')
        assert ' 400 code=VALIDATION_ERROR field=quantity [time:' in line

    def test_the_sentence_a_person_reads_is_not(self, client, lines):
        client.post('/conflict')
        client.post('/invalid')

        assert all(SECRET_SENTENCE not in line for line in lines)

    def test_a_body_split_across_chunks_is_read_whole(self, client, lines):
        client.get('/chunked')

        assert ' 409 code=SPLIT_ACROSS_CHUNKS [time:' in _the_line(lines, '/chunked')


class TestARequestTheFrameworkRefused:
    def test_each_failing_field_is_named_by_location_and_type(self, client, lines):
        client.post('/rate', json={'rate': SECRET_INPUT})

        line = _the_line(lines, '/rate')
        assert ' 422 fields=body.rate:int_parsing [time:' in line

    def test_the_value_that_was_sent_is_not_logged(self, client, lines):
        client.post('/rate', json={'rate': SECRET_INPUT})

        assert all(SECRET_INPUT not in line for line in lines)

    def test_a_key_the_caller_chose_cannot_break_the_line(self, client, lines):
        client.post('/strict', json={'rate': 1, 'two\nlines': 1})

        line = _the_line(lines, '/strict')
        assert '\n' not in line
        assert 'two' not in line


class TestWhatCarriesNoReason:
    def test_a_success_keeps_its_line_as_it_was(self, client, lines):
        client.get('/ok')

        line = _the_line(lines, '/ok')
        assert ' 200 [time:' in line
        assert 'code=' not in line

    @pytest.mark.parametrize('path', ['/plain', '/array', '/nowhere'])
    def test_a_refusal_with_no_code_still_logs_its_line_once(self, client, lines, path):
        response = client.get(path)

        line = _the_line(lines, path)
        assert f' {response.status_code} [time:' in line

    def test_a_body_too_large_to_read_still_logs_its_line_once(self, client, lines):
        client.get('/huge')

        assert ' 409 [time:' in _the_line(lines, '/huge')
