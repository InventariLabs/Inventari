"""Who is calling: the module a unit of work belongs to.

The certified model (ADR-019) trusts a module by name, so settings, secrets, the
scheduler and the event registry take that name from the running unit of work,
never from a parameter. A copied ``module_name`` could otherwise read another
module's secrets (``get_decrypted_async``), unhook its jobs or emit its events,
with no trace of who ran.

The identity is a :class:`~contextvars.ContextVar` set where control enters a
module:

* ``ModuleIdentityMiddleware``: every HTTP or WebSocket request whose path mounts
  a module's router;
* the lifecycle hooks in ``_lifespan`` / ``module_registry`` /
  ``module_lifecycle_service``;
* :class:`TaskScheduler`: before a module's periodic handler runs;
* the event bus: before a subscribed handler runs.

Core code runs with no identity and may speak for any module.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from contextvars import ContextVar, Token
from typing import Any

_current_module: ContextVar[str | None] = ContextVar('current_module', default=None)


def current_module() -> str | None:
    """The module the current unit of work belongs to, or ``None`` for core."""
    return _current_module.get()


def bind_module(module_name: str | None) -> Token[str | None]:
    """Bind *module_name* as the current module; returns a reset token."""
    return _current_module.set(module_name)


def reset_module(token: Token[str | None]) -> None:
    """Undo a :func:`bind_module` with the token it returned."""
    _current_module.reset(token)


@contextmanager
def module_scope(module_name: str | None) -> Iterator[None]:
    """Run the block as *module_name* (``None``: the core), restoring the previous one."""
    token = bind_module(module_name)
    try:
        yield
    finally:
        reset_module(token)


@contextmanager
def acting_for(
    module_name: str,
) -> Iterator[Callable[[], AbstractContextManager[None]]]:
    """Run a callback another module registered, as that module.

    For a module that keeps a registry of callbacks: the callback then speaks for
    its owner (emits its events). Yields a scope that goes back to the caller's
    identity, for what the caller hands the callback to do on its behalf.
    Refused to a module the repository does not ship.
    """
    refuse_foreign_module(module_name, api='acting_for')
    caller = current_module()
    with module_scope(module_name):
        yield lambda: module_scope(caller)


def foreign_module_refusal(module_name: str, *, api: str) -> str | None:
    """Why the current module may not name *module_name*, or ``None``.

    Refused: a module the repository does not ship naming the namespace of
    another loaded or virtual module. Allowed: core code (no identity), a module
    naming itself, a shipped module (reviewed code, ADR-019), and a name no
    module answers to, such as ``core``, whose settings core services read inside
    a module's request too.
    """
    caller = current_module()
    if caller is None or caller == module_name:
        return None
    from app.core.module_safety import REPO_SHIPPED_MODULES

    if caller in REPO_SHIPPED_MODULES:
        return None
    from app.core.module_registry import module_registry
    from app.core.module_safety import VIRTUAL_TOGGLEABLE_MODULES

    known = {module.metadata.name for module in module_registry.get_all()}
    if module_name not in known and module_name not in VIRTUAL_TOGGLEABLE_MODULES:
        return None
    return (
        f'{api}: module {caller!r} named {module_name!r} — a module may '
        f'only speak for itself'
    )


def refuse_foreign_module(module_name: str, *, api: str) -> None:
    """Raise ``PermissionError`` when the current module names another's."""
    refusal = foreign_module_refusal(module_name, api=api)
    if refusal is not None:
        raise PermissionError(refusal)


def module_name_from_api_path(path: str) -> str | None:
    """The module name a request path mounts, in module-name shape.

    ``/api/v1/purchase-orders/42`` and ``/public/purchase-orders/…`` give
    ``purchase_orders``. Core segments (``/api/v1/labels``) give a name too; the
    caller decides whether a module answers to it.
    """
    segments = [segment for segment in path.split('/') if segment]
    if len(segments) >= 3 and segments[:2] == ['api', 'v1']:
        return segments[2].replace('-', '_')
    if len(segments) >= 2 and segments[0] == 'public':
        return segments[1].replace('-', '_')
    return None


def _module_mounted_at(name: str) -> str | None:
    from app.core.module_registry import module_registry

    if module_registry.get(name) is not None:
        return name
    return None


class ModuleIdentityMiddleware:
    """Bind an HTTP or WebSocket request to the module whose router serves it.

    The registry confirms that the name in the path is a loaded module; a core
    route binds nothing. For a WebSocket the identity holds as long as the
    connection. It is undone afterwards, so it cannot leak into the next request.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope.get('type') not in ('http', 'websocket'):
            await self.app(scope, receive, send)
            return
        segment = module_name_from_api_path(scope.get('path', ''))
        module_name = _module_mounted_at(segment) if segment is not None else None
        if module_name is None:
            await self.app(scope, receive, send)
            return
        token = bind_module(module_name)
        try:
            await self.app(scope, receive, send)
        finally:
            reset_module(token)


def event_registration_refusal(
    event_name: str, *, known_modules: frozenset[str] | set[str]
) -> str | None:
    """Why the current module may not register *event_name*, or ``None``.

    Registering a payload claims ownership of the event. The namespace need not
    be the module's own name (``recipes`` owns ``recipe.created``), so the claim
    is refused only when it is another loaded module's name. Core code (no
    identity) registers on behalf of everyone.
    """
    caller = current_module()
    if caller is None:
        return None
    namespace = event_name.partition('.')[0]
    if namespace == caller or namespace not in known_modules:
        return None
    return (
        f'event {event_name!r} sits in module {namespace!r} namespace, and '
        f'module {caller!r} may not claim it'
    )


def event_emission_refusal(
    event_name: str,
    *,
    core_owned: bool,
    runtime_owner: str | None,
    known_modules: frozenset[str] | set[str],
) -> str | None:
    """Why the current module may not emit *event_name*, or ``None``.

    Any module may emit a core event. An event registered at runtime may be
    emitted only by its registrant; the owner is recorded, because the prefix
    can differ from the module's name (``recipes`` registers
    ``recipe.created``). An unregistered name is refused only when its namespace
    is another loaded module's name.
    """
    caller = current_module()
    if caller is None or core_owned:
        return None
    if runtime_owner is not None:
        if runtime_owner == caller:
            return None
        return (
            f'event {event_name!r} is registered by module '
            f'{runtime_owner!r}; module {caller!r} may not emit it'
        )
    namespace = event_name.partition('.')[0]
    if namespace == caller or namespace not in known_modules:
        return None
    return (
        f'event {event_name!r} sits in module {namespace!r} namespace, and '
        f'module {caller!r} may not emit it'
    )


__all__ = [
    'bind_module',
    'current_module',
    'event_emission_refusal',
    'event_registration_refusal',
    'foreign_module_refusal',
    'module_name_from_api_path',
    'module_scope',
    'refuse_foreign_module',
    'reset_module',
]
