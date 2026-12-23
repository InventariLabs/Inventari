"""How many statements a request sends to the database."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine


@contextmanager
def statements_of(engine: AsyncEngine) -> Iterator[list[str]]:
    """Every statement *engine* executes inside the block, in order."""
    statements: list[str] = []

    def _record(_conn: Any, _cursor: Any, statement: str, *_: Any) -> None:
        statements.append(statement)

    event.listen(engine.sync_engine, 'before_cursor_execute', _record)
    try:
        yield statements
    finally:
        event.remove(engine.sync_engine, 'before_cursor_execute', _record)


def read_todo(
    client: TestClient, headers: dict[str, str], engine: AsyncEngine, today: date
) -> tuple[int, dict[str, Any]]:
    """To do as the start screen asks for it on *today*: the statements it took,
    and the answer.
    """
    with statements_of(engine) as statements:
        response = client.get(
            '/api/v1/warehouse/todo',
            headers=headers,
            params={'date_to': today.isoformat(), 'limit': 100},
        )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return len(statements), body
