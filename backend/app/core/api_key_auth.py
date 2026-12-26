"""API-key resolution registry — inversion of the Core → api_keys dependency.

The ``api_keys`` module owns keys; Core authentication must accept them
without importing a feature module. The module registers here and hands back
an :class:`ApiKeyIdentity`, not an ORM object, so no implicit contract
crosses the boundary. Without the module every key is invalid.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from app.core.limiter import record_api_key_verdict

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class ApiKeyIdentity:
    """What Core authentication needs from a resolved key.

    ``key_prefix`` is the start of the raw key, as the API Keys screen shows it;
    the raw value is never stored and must not travel.
    """

    user_id: UUID
    key_prefix: str
    #: What its owner called the key, for the journal to name it by.
    name: str = ''
    #: The permission keys the key was issued with: all it may do, whatever its
    #: owner may.
    permissions: frozenset[str] = field(default_factory=frozenset)
    #: Empty for an ordinary key; otherwise the scopes the key was issued for,
    #: which confine it to the endpoints that guard their permissions.
    scopes: tuple[str, ...] = ()


ApiKeyResolverFn = Callable[['AsyncSession', str], Awaitable['ApiKeyIdentity | None']]

_resolver: ApiKeyResolverFn | None = None


def register_api_key_resolver(fn: ApiKeyResolverFn) -> None:
    """Register the API-key resolver (called by the owning module)."""
    global _resolver
    _resolver = fn


def clear_api_key_resolver() -> None:
    """Reset the registry — test isolation only."""
    global _resolver
    _resolver = None


async def resolve_api_key(db: AsyncSession, raw_key: str) -> ApiKeyIdentity | None:
    """Return the identity a valid API key carries, else ``None`` (also without
    the api_keys module).
    """
    identity = None if _resolver is None else await _resolver(db, raw_key)
    # Only a key accepted here may count as a client of its own; see
    # ``app.core.limiter``.
    record_api_key_verdict(raw_key, issued=identity is not None)
    return identity


#: Says why a key was refused (``'unknown'``, ``'expired'``, ``'revoked'``), or
#: ``None`` for no reason worth a sentence (module lost, owner moved on).
ApiKeyRefusalFn = Callable[['AsyncSession', str], Awaitable['str | None']]

_refusal_explainer: ApiKeyRefusalFn | None = None


def register_api_key_refusal_explainer(fn: ApiKeyRefusalFn) -> None:
    """Register the refusal explainer (called by the owning module)."""
    global _refusal_explainer
    _refusal_explainer = fn


async def explain_api_key_refusal(db: AsyncSession, raw_key: str) -> str | None:
    """Why ``raw_key`` was refused, for the script on the other side of the 401."""
    if _refusal_explainer is None:
        return None
    return await _refusal_explainer(db, raw_key)


#: Loads, in one query, a check telling an issued, active key from any other
#: value; the rate limiter uses it after a sender has spent its lookups
#: (``app.core.limiter``). The hashing stays in the module.
IssuedApiKeysFn = Callable[['AsyncSession'], Awaitable[Callable[[str], bool]]]

_issued_api_keys: IssuedApiKeysFn | None = None


def register_issued_api_keys(fn: IssuedApiKeysFn) -> None:
    """Register the issued-key list loader (called by the owning module)."""
    global _issued_api_keys
    _issued_api_keys = fn


def _no_key_is_issued(raw_key: str) -> bool:
    return False


async def load_issued_api_keys(db: AsyncSession) -> Callable[[str], bool]:
    """The check of the keys issued now; nothing passes it without the module."""
    if _issued_api_keys is None:
        return _no_key_is_issued
    return await _issued_api_keys(db)


# --- Key scopes ---------------------------------------------------------------
#
# A scoped key does one job (e.g. a print agent). Its permission list alone
# cannot confine it: reads every member needs (shell, account, units) ask for
# no permission. So a scope is a list of permissions, and its key reaches only
# endpoints guarding one of them; all others, unguarded ones included, refuse
# it, and an unregistered scope admits nothing. Permissions rather than URL
# prefixes, so a renamed route cannot change what a key reaches.

#: Attribute of a permission guard naming the permissions it checks (set by
#: ``require_permission`` and ``require_read_write``).
GUARDED_PERMISSIONS_ATTR = '__guarded_permissions__'

_scopes: dict[str, tuple[str, ...]] = {}

#: Per-route cache, so the dependency tree is not walked on every request.
_GUARDED_CACHE_ATTR = '_api_key_guarded_permissions'


def register_api_key_scope(name: str, permissions: tuple[str, ...]) -> None:
    """Declare a key scope and the permissions a key of that scope may use."""
    _scopes[name] = permissions


def api_key_scopes() -> dict[str, tuple[str, ...]]:
    """Every scope a key can be issued for, with its permissions, by name."""
    return {name: _scopes[name] for name in sorted(_scopes)}


def api_key_permission_catalog() -> dict[str, object]:
    """Every permission a key could name: the roles editor's catalogue.

    Grouped system first, then per module, so the issuing module can leave out
    modules the organization has off.
    """
    from app.core.module_registry import module_registry

    return module_registry.get_permissions_catalog()


def api_key_scope_permissions(scopes: Iterable[str]) -> frozenset[str]:
    """The permissions the given scopes allow together."""
    return frozenset(p for scope in scopes for p in _scopes.get(scope, ()))


def _guarded_permissions(dependant: Any) -> frozenset[str]:
    found: set[str] = set()
    for dependency in dependant.dependencies:
        found.update(getattr(dependency.call, GUARDED_PERMISSIONS_ATTR, ()))
        found |= _guarded_permissions(dependency)
    return frozenset(found)


def api_key_scopes_admit(scopes: Iterable[str], route: Any) -> bool:
    """Whether a key of ``scopes`` may call ``route``.

    True when the route guards a permission of those scopes; the guard then
    decides. No route, or an unguarded one, admits no scoped key.
    """
    dependant = getattr(route, 'dependant', None)
    if dependant is None:
        return False
    guarded = getattr(route, _GUARDED_CACHE_ATTR, None)
    if guarded is None:
        guarded = _guarded_permissions(dependant)
        setattr(route, _GUARDED_CACHE_ATTR, guarded)
    return bool(guarded & api_key_scope_permissions(scopes))
