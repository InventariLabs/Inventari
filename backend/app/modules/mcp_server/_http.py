"""The MCP server, its HTTP transport, and the session manager it needs.

The SDK's mounted app does not receive an ASGI lifespan, and even stateless
Streamable HTTP requires ``StreamableHTTPSessionManager.run()`` before the
first request: the manager raises without its task group, and the 2026-07-28
single-exchange path still uses the lifespan state the manager holds. So the
module owns one manager per application lifespan. Production starts it in
``on_startup_async``; tests, which skip module startup hooks, start it on the
first request. ``on_shutdown_async`` closes it, and the next lifespan builds a
fresh server because the SDK forbids reusing a manager after ``run()`` exits.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Iterable
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Any

from mcp.server.caching import CacheHint
from mcp.server.context import CallNext, HandlerResult, ServerRequestContext
from mcp.server.lowlevel.helper_types import ReadResourceContents
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import (
    ResourceError,
    ToolError,
    UnexpectedToolError,
)
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import InputRequiredResult
from mcp_types import Resource as MCPResource
from mcp_types import Tool as MCPTool
from pydantic import AnyUrl, ValidationError
from starlette.applications import Starlette
from starlette.requests import Request

from app.core.module_sdk import (
    EntityNotFoundError,
    ServiceRejectionError,
    get_current_lang,
    get_error_message,
    get_module_error_message,
)

from ._catalogue import (
    CHANGE_STOCK_AT_ONCE,
    RESOURCE_PERMISSIONS,
    TOOL_PERMISSIONS,
    instructions,
    offered_resources,
    offered_tools,
)
from ._identity import MODULE_NAME, current_identity, refusal
from .resources import register_resources
from .tools import register_tools
from .tools._quantity import QuantityError, WrittenNumber

_MANIFEST = json.loads(Path(__file__).with_name('manifest.json').read_text('utf-8'))


def _expected(prop: dict[str, Any], schema: dict[str, Any]) -> str:
    """The type an argument takes, in the words of its published schema.

    ``string (uuid)``, ``integer``, ``"active" | "expired"``: the vocabulary of
    JSON Schema, which the agent reads in ``tools/list`` beside it, and which
    no reader's language translates.
    """
    kinds: list[str] = []
    for option in prop.get('anyOf') or [prop]:
        ref = option.get('$ref', '')
        if ref.startswith('#/$defs/'):
            option = schema.get('$defs', {}).get(ref.removeprefix('#/$defs/'), {})
        if 'enum' in option:
            kinds.append(' | '.join(json.dumps(value) for value in option['enum']))
        elif option.get('type') not in (None, 'null'):
            kind = str(option['type'])
            kinds.append(f'{kind} ({option["format"]})' if 'format' in option else kind)
    return ' or '.join(kinds) or 'object'


def _argument_at(
    loc: tuple[int | str, ...], schema: dict[str, Any]
) -> tuple[str, dict[str, Any]]:
    """The argument a problem is about, and what the schema says of it.

    A field of a list's entry is named with the entry: ``lines[0].quantity``.
    The part of *loc* the schema does not know, a union's member, is dropped.
    """
    name = str(loc[0]) if loc else 'arguments'
    prop = schema.get('properties', {}).get(name, {})
    for step in loc[1:]:
        if isinstance(step, int):
            if 'items' not in prop:
                break
            name, prop = f'{name}[{step}]', prop['items']
            definition = prop.get('$ref', '').removeprefix('#/$defs/')
            prop = schema.get('$defs', {}).get(definition, prop)
        else:
            if step not in prop.get('properties', {}):
                break
            name, prop = f'{name}.{step}', prop['properties'][step]
    return name, prop


def _argument_refusal(schema: dict[str, Any], error: ValidationError) -> ToolError:
    """One named refusal for arguments that break a tool's input schema.

    Each argument at fault is named once, with what its schema says it is;
    the values the caller sent stay out of the answer and out of the log.
    """
    lang = get_current_lang()
    codes: list[str] = []
    sentences: list[str] = []
    named: set[str] = set()
    for problem in error.errors():
        argument, prop = _argument_at(problem['loc'], schema)
        # A union type fails once per member; the argument is named once.
        if argument in named:
            continue
        named.add(argument)
        missing = problem['type'] == 'missing'
        cause = problem.get('ctx', {}).get('error')
        codes.append('ARGUMENT_REQUIRED' if missing else 'ARGUMENT_INVALID')
        if missing:
            key = 'argument_required'
        elif isinstance(cause, QuantityError):
            key = cause.key
        elif problem['type'] == 'extra_forbidden':
            key = 'argument_unknown'
        else:
            key = 'argument_invalid'
        sentences.append(
            get_module_error_message(
                MODULE_NAME,
                key,
                lang,
                argument=argument,
                field=str(problem['loc'][-1]) if problem['loc'] else argument,
                expected=_expected(prop, schema),
                description=prop.get('description', ''),
            ).strip()
        )
    return ToolError(f'{codes[0]}: {" ".join(sentences)}')


def _core_refusal(error: BaseException | None) -> ToolError | None:
    """The refusal a Core service raised inside a tool, as a tool's own reads.

    ``None`` for anything else: a crash stays one, and its text stays inside.
    """
    if isinstance(error, ServiceRejectionError):
        return ToolError(f'{error.code}: {error.sentence(get_current_lang())}')
    if isinstance(error, EntityNotFoundError):
        sentence = get_error_message(f'{error.resource}_not_found', get_current_lang())
        return ToolError(f'{error.resource.upper()}_NOT_FOUND: {sentence}')
    return None


async def _as_written(
    arguments: dict[str, object], context: Context[object, Request] | None
) -> dict[str, object]:
    """*arguments* with each fractional or exponent number as it was sent.

    The SDK hands a tool parsed JSON, where ``1e3`` is already ``1000.0``; the
    request keeps its body, and only that still has the literal.
    """
    request = context.request_context.request if context is not None else None
    if request is None or not any(
        isinstance(v, float | list) for v in arguments.values()
    ):
        return arguments
    body = json.loads(
        await request.body(),
        parse_float=WrittenNumber,
        parse_constant=WrittenNumber,
    )
    sent = body['params']['arguments']
    return {
        name: sent[name] if isinstance(value, float | list) else value
        for name, value in arguments.items()
    }


class _InventariServer(MCPServer):
    """The SDK's server, answering each caller by their key and language.

    The catalogue is the caller's (``_catalogue``), and a call is checked
    against the same permissions before its arguments are read.

    Every refusal is worded by this module. The SDK answers arguments that break
    a tool's input schema with pydantic's own text ("1 validation error for
    get_itemArguments ... errors.pydantic.dev"), puts "Error executing tool
    <name>: " in front of every refusal a tool raises, and answers a rule the
    Core refuses by with that prefix alone. An agent can act on none of them.
    Here an argument failure is one named refusal from the module's catalog,
    worded from the schema the agent was given, and a refusal of the tool or of
    the Core reaches the agent as it was written.
    """

    async def list_tools(self) -> list[MCPTool]:
        return offered_tools(await super().list_tools())

    async def list_resources(self) -> list[MCPResource]:
        return offered_resources(await super().list_resources())

    async def read_resource(
        self, uri: AnyUrl | str, context: Context[object, object] | None = None
    ) -> Iterable[ReadResourceContents] | InputRequiredResult:
        permission = RESOURCE_PERMISSIONS.get(str(uri))
        if permission is not None:
            try:
                current_identity().require(permission)
            except ToolError as exc:
                raise ResourceError(str(exc)) from exc
        return await super().read_resource(uri, context)

    async def call_tool(
        self, name: str, arguments: dict[str, Any], context: Any = None
    ) -> Any:
        permission = TOOL_PERMISSIONS.get(name)
        if permission is not None:
            identity = current_identity()
            identity.require(permission)
            if identity.is_assistant and name in CHANGE_STOCK_AT_ONCE:
                raise refusal('ASSISTANT_NOT_ALLOWED', 'assistant_prepares_only')
        arguments = await _as_written(arguments, context)
        try:
            return await super().call_tool(name, arguments, context)
        except UnexpectedToolError as exc:
            refused = _core_refusal(exc.__cause__)
            if refused is None:
                raise
            raise refused from exc.__cause__
        except ToolError as exc:
            cause = exc.__cause__
            if isinstance(cause, ValidationError):
                tools = await self.list_tools()
                schema = next((t.input_schema for t in tools if t.name == name), {})
                raise _argument_refusal(schema, cause) from cause
            if isinstance(cause, ToolError):
                raise cause from cause.__cause__
            raise


async def _own_instructions(
    ctx: ServerRequestContext[object, object], call_next: CallNext
) -> HandlerResult:
    """Answer the server's instructions for the key and language of the request.

    The SDK holds one text per server, and the server outlives the request.
    """
    result = await call_next(ctx)
    if ctx.method in ('initialize', 'server/discover') and isinstance(result, dict):
        return {**result, 'instructions': instructions()}
    return result


def build_server() -> MCPServer:
    """Build one MCP server with the module's tools, resources and cache hints."""
    server: MCPServer = _InventariServer(
        name='inventari',
        title='Inventari',
        description=_MANIFEST['description'],
        middleware=[_own_instructions],
        version=str(_MANIFEST['version']),
        cache_hints={
            # One key reads one catalogue in one language until the module's
            # semver or the key's permissions change; a client may keep it for
            # a minute, and no shared cache may.
            'tools/list': CacheHint(ttl_ms=60_000, scope='private'),
            'resources/list': CacheHint(ttl_ms=60_000, scope='private'),
            'resources/templates/list': CacheHint(ttl_ms=60_000, scope='private'),
            # A resource read answers from live stock; it is fresh for one call.
            'resources/read': CacheHint(ttl_ms=0, scope='private'),
        },
    )
    register_tools(server)
    register_resources(server)
    return server


class McpHttpApp:
    """One MCP transport per application lifespan, behind a stable ASGI app.

    The router serves this object once. The SDK server and its session manager
    are built on the first ``startup()`` and dropped by ``shutdown()``, so a
    test client that opens and closes the app twice gets two managers; a
    single manager cannot be run twice.

    The manager is entered by a task of its own and closes in that same task.
    An anyio cancel scope belongs to the task that entered it, and the manager
    is started in production from the lifespan while the requests that use it
    run in other tasks; entering it in the first request's task (what a test
    run without module startup hooks does) made the shutdown exit fail with
    "cancel scope in a different task". A dedicated owner task is the same
    task for both halves in either case.
    """

    def __init__(self, factory: Callable[[], MCPServer] = build_server) -> None:
        self._factory = factory
        self._lock: asyncio.Lock | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._app: Starlette | None = None
        self._task: asyncio.Task[None] | None = None
        self._stop: asyncio.Event | None = None

    def _get_lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._lock is None or self._loop is not loop:
            # A lock and an event are bound to the loop that first waits on
            # them. A new lifespan (a new TestClient in the suite) is a new
            # loop.
            self._lock = asyncio.Lock()
            self._loop = loop
        return self._lock

    @staticmethod
    async def _serve(
        server: MCPServer, stop: asyncio.Event, ready: asyncio.Event
    ) -> None:
        """Own the manager's context in the one task that both enters and exits it."""
        try:
            async with AsyncExitStack() as stack:
                await stack.enter_async_context(server.session_manager.run())
                ready.set()
                await stop.wait()
        finally:
            ready.set()

    async def startup(self) -> Starlette:
        """Start the transport, or return the running one."""
        if self._app is not None:
            return self._app
        async with self._get_lock():
            if self._app is None:
                server = self._factory()
                app = server.streamable_http_app(
                    streamable_http_path='/',
                    stateless_http=True,
                    json_response=True,
                    # Host/Origin is checked per request in _auth, where the
                    # key's organization (and so its configured host list) is
                    # known; a static list here would refuse every deployment
                    # host before that point.
                    transport_security=TransportSecuritySettings(
                        enable_dns_rebinding_protection=False
                    ),
                )
                stop = asyncio.Event()
                ready = asyncio.Event()
                task = asyncio.create_task(self._serve(server, stop, ready))
                await ready.wait()
                failure = task.exception() if task.done() else None
                if failure is not None:
                    raise failure
                self._app, self._task, self._stop = app, task, stop
        return self._app

    async def shutdown(self) -> None:
        """Stop the transport and forget it; the next startup builds a new one."""
        async with self._get_lock():
            task, stop = self._task, self._stop
            self._app, self._task, self._stop = None, None, None
            self._lock, self._loop = None, None
            if stop is not None:
                stop.set()
            if task is not None:
                await task

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        app = await self.startup()
        await app(scope, receive, send)


mcp_http_app = McpHttpApp()


class AtRootPath:
    """Serve an app built for ``/`` under the deeper path a Route matched.

    ``streamable_http_app(streamable_http_path='/')`` registers its route at
    ``/``. A mount rewrites the child scope's path for us; the exact-path
    Starlette Route that keeps ``/mcp`` redirect-free does not, so this sets
    the path the SDK app expects before handing the request over.
    """

    def __init__(self, app: Any) -> None:
        self.app = app
        # The rate limiter names a handler by ``module.name``; this app is the
        # endpoint, and a class instance has no ``__name__`` of its own.
        self.__name__ = 'mcp_endpoint'

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope.get('type') in ('http', 'websocket'):
            scope = dict(scope)
            scope['path'] = '/'
            scope['raw_path'] = b'/'
        await self.app(scope, receive, send)
