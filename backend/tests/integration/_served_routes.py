"""The routes of an application as it serves them, for the tests that walk them."""

from collections.abc import Iterable, Iterator
from typing import Any, NamedTuple

from fastapi.routing import APIRoute, APIWebSocketRoute


class Served(NamedTuple):
    #: ``None`` for a WebSocket.
    methods: set[str] | None
    path: str
    endpoint: Any
    #: ``None`` for a route that is not FastAPI's own.
    dependant: Any


def served_routes(nodes: Iterable) -> Iterator[Served]:
    """Every route of an application, mounted or nested, as it is served.

    FastAPI keeps an included router — core's and every module's — behind a
    lazy node whose ``effective_route_contexts`` yields its routes with the
    mount applied. A WebSocket route comes out of it built whole as the
    context's ``starlette_route``: its path and its dependencies are there,
    not on the context.
    """
    for node in nodes:
        if isinstance(node, APIRoute):
            yield Served(node.methods, node.path, node.endpoint, node.dependant)
        elif hasattr(node, 'effective_route_contexts'):
            for c in node.effective_route_contexts():
                if c.starlette_route is not None:
                    yield from served_routes([c.starlette_route])
                else:
                    endpoint = c.endpoint or c.original_route.endpoint
                    yield Served(c.methods, c.path, endpoint, c.dependant)
        elif isinstance(node, APIWebSocketRoute):
            yield Served(None, node.path, node.endpoint, node.dependant)
        else:
            yield Served(node.methods, node.path, node.endpoint, None)
