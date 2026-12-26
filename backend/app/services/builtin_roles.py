"""What a member may do purely by their base role.

``User.role`` is one of four levels that have no rows in ``roles``: their
permissions are computed when a session's context is built. This is the single
definition, read by ``identity_service`` and the roles screen alike, so the
screen cannot drift from what the guards enforce.
"""

from __future__ import annotations

from app.core.contracts import SystemPermission

#: The levels ``User.role`` may hold, most authority first. Kept in step with
#: ``VALID_MEMBER_ROLES`` in ``app.services._org_membership``, which decides which
#: of them may be assigned.
BUILTIN_ROLES: tuple[str, ...] = ('admin', 'manager', 'user', 'viewer')

#: Reading, and nothing else.
_VIEWER = frozenset(
    {
        SystemPermission.ITEMS_READ.value,
        SystemPermission.CATEGORIES_READ.value,
        SystemPermission.STORAGES_READ.value,
        SystemPermission.PARTNERS_READ.value,
        SystemPermission.ORG_READ.value,
    }
)

#: Naming a category and adding a shelf are part of putting stock away, not
#: administration.
_MEMBER = frozenset(
    _VIEWER
    | {
        SystemPermission.ITEMS_WRITE.value,
        SystemPermission.CATEGORIES_WRITE.value,
        SystemPermission.STORAGES_WRITE.value,
        SystemPermission.PARTNERS_WRITE.value,
    }
)

_BASE: dict[str, frozenset[str]] = {
    'viewer': _VIEWER,
    'user': _MEMBER,
    'manager': _MEMBER,
}


def builtin_role_permissions(role: str) -> set[str]:
    """Every permission key a member holds by this base role alone.

    Admins get the whole catalogue, matching the bypass in
    ``UserContextDTO.has_permission``. Other levels get their system permissions
    plus what enabled modules' manifests grant that role name by default, as a
    member with no role row resolves them.
    """
    from app.core.module_registry import module_registry

    if role == 'admin':
        return set(module_registry.get_all_permissions())

    base = _BASE.get(role, _MEMBER)
    return set(base) | set(module_registry.get_default_permissions_for_role(role))
