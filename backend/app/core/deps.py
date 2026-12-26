"""FastAPI dependency helpers.

Modules import DI helpers from here. DB primitives (``Base``,
``SessionLocal`` …) live in :mod:`app.core.db_facade`, the path for modules
the import lint keeps out of ``app.database`` and ``app.models``; modules on
``TRUSTED_CORE_MODULES`` may import them directly.
"""

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from fastapi import Depends, Request

from app.core.api_key_auth import GUARDED_PERMISSIONS_ATTR
from app.core.contracts import SystemPermission, UserContextDTO
from app.core.exceptions import ForbiddenException
from app.core.idempotency import Idempotency, idempotency
from app.core.module_identity import current_module
from app.database import get_async_db, get_db
from app.i18n.service import get_current_lang, get_error_message
from app.services.identity_service import (
    get_current_user,
    get_current_user_context,
)


def _refuse_borrowed_permission(permission: str) -> None:
    """A community module guards only its own permission namespace.

    Otherwise a grant made for the core UI (``items:read``) would authorize its
    endpoint too. Modules the repository ships are reviewed and may guard core
    resources; core endpoints carry no identity and are never refused.
    """
    caller = current_module()
    if caller is None:
        return
    from app.core.module_safety import REPO_SHIPPED_MODULES

    if caller in REPO_SHIPPED_MODULES:
        return
    namespace = permission.partition(':')[0]
    if namespace == caller:
        return
    raise RuntimeError(
        f'require_permission({permission!r}) on a {caller!r} endpoint: a '
        f'module may guard only permissions in its own "{caller}:" namespace'
    )


def require_permission(
    permission: 'SystemPermission | str',
    *,
    message_key: str = 'insufficient_permissions',
) -> Any:
    """FastAPI dependency factory that enforces a single permission.

    Usage::

        _: None = Depends(require_permission(SystemPermission.ITEMS_DELETE)),

    403 when the user context lacks the permission; admins pass every check. A
    community module may guard only its own ``<module>:`` namespace
    (:func:`_refuse_borrowed_permission`). ``message_key`` names a refusal
    message that says more than "you may not".
    """

    async def _check(
        user_context: UserContextDTO = Depends(get_current_user_context),
    ) -> None:
        needed = (
            permission.value
            if isinstance(permission, SystemPermission)
            else str(permission)
        )
        _refuse_borrowed_permission(needed)
        if not user_context.has_permission(permission):
            raise ForbiddenException(get_error_message(message_key, get_current_lang()))

    # A readable name for the OpenAPI schema and debugging.
    perm_label = (
        permission.value
        if isinstance(permission, SystemPermission)
        else str(permission)
    )
    _check.__name__ = f'require_{perm_label.replace(":", "_")}'
    setattr(_check, GUARDED_PERMISSIONS_ATTR, (perm_label,))

    return Depends(_check)


def require_any_permission(
    *permissions: 'SystemPermission | str',
    message_key: str = 'insufficient_permissions',
) -> Any:
    """Like ``require_permission``, admitting a caller who holds any of these.

    For a route two screens share under different grants (the print queue serves
    ``items:read`` and ``locations:read``). A key scoped to any of them reaches
    the route, and the guard decides.
    """
    labels = tuple(
        p.value if isinstance(p, SystemPermission) else str(p) for p in permissions
    )

    async def _check(
        user_context: UserContextDTO = Depends(get_current_user_context),
    ) -> None:
        for label in labels:
            _refuse_borrowed_permission(label)
        if not any(user_context.has_permission(label) for label in labels):
            raise ForbiddenException(get_error_message(message_key, get_current_lang()))

    _check.__name__ = 'require_any_of_' + '_'.join(
        label.replace(':', '_') for label in labels
    )
    setattr(_check, GUARDED_PERMISSIONS_ATTR, labels)

    return Depends(_check)


def module_scopes_held(
    user_context: UserContextDTO, module_reads: Iterable[str]
) -> set[str]:
    """The modules whose read, among *module_reads*, this caller holds.

    For a Core route that admits a module's read beside its own key: where the
    route serves one module's records, bound the answer to these names, so the
    module's read never yields all the Core key would.
    """
    return {
        read.partition(':')[0]
        for read in module_reads
        if user_context.has_permission(read)
    }


_SAFE_METHODS = frozenset({'GET', 'HEAD', 'OPTIONS'})


def read_only_post(endpoint: Any) -> Any:
    """Mark a ``POST`` endpoint that changes nothing (preview, search), so
    ``require_read_write`` asks for *read*. Mark the handler, not the router, so
    it cannot spread to a sibling route.
    """
    endpoint.__read_only_post__ = True
    return endpoint


def require_read_write(read_permission: str, write_permission: str) -> Any:
    """Router-level guard: safe methods need *read*, mutating ones need *write*.

    Usage::

        router = APIRouter(
            dependencies=[
                Depends(require_module('warehouse')),
                require_read_write('warehouse:read', 'warehouse:write'),
            ]
        )

    Mounted on a module's top-level router it covers every endpoint, later ones
    included. Use it only where the HTTP method tells the truth; a ``POST`` that
    merely reads is marked with ``read_only_post``.
    """

    async def _check(
        request: Request,
        user_context: UserContextDTO = Depends(get_current_user_context),
    ) -> None:
        route = request.scope.get('route')
        reads = request.method in _SAFE_METHODS or getattr(
            getattr(route, 'endpoint', None), '__read_only_post__', False
        )
        needed = read_permission if reads else write_permission
        _refuse_borrowed_permission(needed)
        if not user_context.has_permission(needed):
            raise ForbiddenException(
                get_error_message('insufficient_permissions', get_current_lang())
            )

    _check.__name__ = f'require_{read_permission.replace(":", "_")}_rw'
    setattr(_check, GUARDED_PERMISSIONS_ATTR, (read_permission, write_permission))
    return Depends(_check)


def require_org(
    current_user: UserContextDTO = Depends(get_current_user_context),
) -> UUID:
    """The current org id; 403 when the user has none.

    Usable as a dependency or a plain call (``require_org(current_user)``).
    """
    if not current_user.organization_id:
        raise ForbiddenException(
            get_error_message('organization_required', get_current_lang())
        )
    return current_user.organization_id


__all__ = [
    'get_db',
    'get_async_db',
    'get_current_user',
    'get_current_user_context',
    'require_permission',
    'read_only_post',
    'require_read_write',
    'require_org',
    'Idempotency',
    'idempotency',
]
