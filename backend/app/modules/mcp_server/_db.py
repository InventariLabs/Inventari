"""A database session for one MCP request or tool call.

The module serves an ASGI app, so FastAPI injects no session. This drives the generator
behind Core's `get_async_db`: it commits once when the block returns and rolls back when
it raises, the transaction boundary every CoreAPI call expects ("the caller commits, you
flush", backend/AGENTS.md §3).
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import get_async_db


@asynccontextmanager
async def request_session() -> AsyncIterator[AsyncSession]:
    """Yield the request's async session, committing on a clean exit.

    ``aclose`` rolls back after an exception, and returns the connection either way.
    """
    generator = get_async_db()
    session = await anext(generator)
    try:
        yield session
        try:
            await anext(generator)
        except StopAsyncIteration:
            pass
    finally:
        await generator.aclose()
