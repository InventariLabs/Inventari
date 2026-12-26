import asyncio
import contextvars
from collections.abc import Callable
from typing import Any


async def run_sync_in_thread[T](fn: Callable[[], T]) -> T:
    """Run a sync callable in the default thread pool.

    For CPU-bound work that would block the loop. Context variables (request
    language, organization country) travel with it.
    """
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, contextvars.copy_context().run, fn)


async def maybe_await(value: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Await a coroutine function, or run a sync one in a thread."""
    if asyncio.iscoroutinefunction(value):
        return await value(*args, **kwargs)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, lambda: value(*args, **kwargs))


async def await_if_awaitable(value: Any) -> Any:
    """Await *value* if it is awaitable, otherwise return it.

    For services taking an ``AsyncSession`` or a sync ``Session``. Unlike
    :func:`maybe_await`, it takes a value, not a callable.
    """
    if hasattr(value, '__await__'):
        return await value
    return value
