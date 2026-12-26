"""DB-backed permission and role queries, used by the ``core_api.permissions`` and
``core_api.roles`` facades.

Fresh lookups beside the cached ``UserContextDTO.has_permission``. Both resolve
through ``resolve_permission_strings_async``, so a permission held by built-in
level alone counts.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ASSISTANT_ALLOWED_PERMISSIONS,
    ASSISTANT_LEVELS,
    SystemPermission,
)
from app.core.exceptions import (
    ConflictRejectionError,
    RoleInUseError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.models.role import Role, UserRole
from app.models.user import User
from app.services.builtin_roles import BUILTIN_ROLES, builtin_role_permissions

logger = get_logger(__name__)


def _perm_to_str(permission: SystemPermission | str) -> str:
    """Normalise a permission (enum or string) to its canonical string."""
    if isinstance(permission, SystemPermission):
        return permission.value
    return str(permission)


def refuse_beyond_assistant_level(level: str) -> None:
    """Refuse a built-in level an assistant may not have."""
    if level not in ASSISTANT_LEVELS:
        raise ServiceRejectionError(
            'assistant_level_refused', levels=', '.join(ASSISTANT_LEVELS)
        )


def refuse_beyond_assistant_ceiling(permissions: Iterable[str]) -> None:
    """Refuse a permission set an assistant may not hold, naming the excess."""
    beyond = sorted(set(permissions) - ASSISTANT_ALLOWED_PERMISSIONS)
    if beyond:
        raise ServiceRejectionError(
            'assistant_permissions_refused', permissions=', '.join(beyond)
        )


async def resolve_permission_strings_async(
    db: AsyncSession,
    *,
    user_id: uuid.UUID,
    organization_id: uuid.UUID | None,
    base_role: str,
) -> set[str]:
    """Every permission key this user holds in this organization.

    Custom role rows, if any, are the whole answer (assigning one narrows);
    otherwise the built-in level decides, including manifest ``default_roles``.
    Scoped to the organization because ``user_roles`` carries none. An
    assistant's set is always cut to what an assistant may hold.
    """
    result = await db.execute(
        select(Role)
        .join(UserRole, UserRole.role_id == Role.id)
        .where(
            UserRole.user_id == user_id,
            Role.organization_id == organization_id,
        )
    )
    db_roles = result.scalars().all()
    if db_roles:
        held = {
            perm
            for role in db_roles
            if isinstance(role.permissions, list)
            for perm in role.permissions
        }
    else:
        held = builtin_role_permissions(base_role)
    user = await db.get(User, user_id)
    if user is not None and user.is_assistant:
        return held & ASSISTANT_ALLOWED_PERMISSIONS
    return held


async def check_user_permission_async(
    db: AsyncSession,
    *,
    user_id: uuid.UUID,
    organization_id: uuid.UUID,
    permission: SystemPermission | str,
) -> bool:
    """Whether the user holds *permission* **in this organization**, read fresh.

    Answers as ``UserContextDTO.has_permission`` does: the administrator bypass,
    then role rows or built-in level. False for a non-member.
    """
    user = await db.get(User, user_id)
    if user is None or user.organization_id != organization_id:
        return False
    if user.role == 'admin':
        return True

    held = await resolve_permission_strings_async(
        db,
        user_id=user_id,
        organization_id=organization_id,
        base_role=user.role,
    )
    return _perm_to_str(permission) in held


async def has_holder_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    permission: SystemPermission | str,
) -> bool:
    """Whether any person in this organization holds *permission*.

    Resolved as for one person: an administrator, a custom role row, then the
    built-in level for those without a row. Inactive accounts hold nothing and
    assistants do not count.
    """
    perm = _perm_to_str(permission)

    admin = await db.scalar(
        select(User.id)
        .where(
            User.organization_id == organization_id,
            User.is_active.is_(True),
            User.role == 'admin',
        )
        .limit(1)
    )
    if admin is not None:
        return True

    granted_role_holder = await db.scalar(
        select(UserRole.user_id)
        .join(Role, Role.id == UserRole.role_id)
        .join(User, User.id == UserRole.user_id)
        .where(
            User.organization_id == organization_id,
            User.is_active.is_(True),
            User.is_assistant.is_(False),
            Role.organization_id == organization_id,
            Role.permissions.contains([perm]),
        )
        .limit(1)
    )
    if granted_role_holder is not None:
        return True

    # Everybody else resolves by level only; people with a role row were answered
    # above, and their level does not undo the row.
    granting_levels = [
        level for level in BUILTIN_ROLES if perm in builtin_role_permissions(level)
    ]
    if not granting_levels:
        return False
    rowless = await db.scalar(
        select(User.id)
        .outerjoin(UserRole, UserRole.user_id == User.id)
        .where(
            User.organization_id == organization_id,
            User.is_active.is_(True),
            User.is_assistant.is_(False),
            User.role.in_(granting_levels),
            UserRole.user_id.is_(None),
        )
        .limit(1)
    )
    return rowless is not None


async def holders_of_permission_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    permission: SystemPermission | str,
) -> set[uuid.UUID]:
    """Every person in this organization who currently holds *permission*.

    The set form of ``has_holder_async``: inactive accounts and assistants are
    excluded, since only a person can be asked or written to.
    """
    perm = _perm_to_str(permission)
    holders: set[uuid.UUID] = set()

    admins = await db.scalars(
        select(User.id).where(
            User.organization_id == organization_id,
            User.is_active.is_(True),
            User.role == 'admin',
        )
    )
    holders.update(admins.all())

    granted_role_holders = await db.scalars(
        select(UserRole.user_id)
        .join(Role, Role.id == UserRole.role_id)
        .join(User, User.id == UserRole.user_id)
        .where(
            User.organization_id == organization_id,
            User.is_active.is_(True),
            User.is_assistant.is_(False),
            Role.organization_id == organization_id,
            Role.permissions.contains([perm]),
        )
    )
    holders.update(granted_role_holders.all())

    granting_levels = [
        level for level in BUILTIN_ROLES if perm in builtin_role_permissions(level)
    ]
    if granting_levels:
        rowless = await db.scalars(
            select(User.id)
            .outerjoin(UserRole, UserRole.user_id == User.id)
            .where(
                User.organization_id == organization_id,
                User.is_active.is_(True),
                User.is_assistant.is_(False),
                User.role.in_(granting_levels),
                UserRole.user_id.is_(None),
            )
        )
        holders.update(rowless.all())

    return holders


#: ``admin:access`` admits to ``get_current_admin_user``, and ``system:config:write``
#: lets its holder grant that to themselves (docs/subsystems/ROLES.md).
ADMINISTRATION_PERMISSIONS: tuple[SystemPermission, ...] = (
    SystemPermission.ADMIN_ACCESS,
    SystemPermission.SYSTEM_CONFIG_WRITE,
)


async def administrators_async(
    db: AsyncSession, *, organization_id: uuid.UUID
) -> set[uuid.UUID]:
    """Everybody who administers this organization, by either of
    ``ADMINISTRATION_PERMISSIONS``; inactive accounts excluded.

    ``role == 'admin'`` alone would miss an organization with its own
    administration role.
    """
    administrators: set[uuid.UUID] = set()
    for permission in ADMINISTRATION_PERMISSIONS:
        administrators |= await holders_of_permission_async(
            db, organization_id=organization_id, permission=permission
        )
    return administrators


async def permissions_for_users_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    user_ids: Sequence[uuid.UUID],
) -> dict[uuid.UUID, set[str]]:
    """Permissions of several people in two queries, by the rules of
    ``resolve_permission_strings_async`` plus the administrator bypass.

    Non-members and inactive accounts are absent from the result.
    """
    wanted = list(dict.fromkeys(user_ids))
    if not wanted:
        return {}

    users = (
        await db.execute(
            select(User).where(
                User.id.in_(wanted),
                User.organization_id == organization_id,
                User.is_active.is_(True),
            )
        )
    ).scalars()
    by_id = {user.id: user for user in users}
    if not by_id:
        return {}

    rows = await db.execute(
        select(UserRole.user_id, Role)
        .join(Role, Role.id == UserRole.role_id)
        .where(
            UserRole.user_id.in_(list(by_id)),
            Role.organization_id == organization_id,
        )
    )
    granted: dict[uuid.UUID, set[str]] = {}
    for user_id, role in rows.all():
        permissions = role.permissions if isinstance(role.permissions, list) else []
        granted.setdefault(user_id, set()).update(permissions)

    held: dict[uuid.UUID, set[str]] = {}
    for user_id, user in by_id.items():
        if user.role == 'admin':
            held[user_id] = builtin_role_permissions('admin')
        elif user_id in granted:
            held[user_id] = granted[user_id]
        else:
            held[user_id] = builtin_role_permissions(user.role)
        if user.is_assistant:
            held[user_id] = held[user_id] & ASSISTANT_ALLOWED_PERMISSIONS
    return held


async def list_roles_for_user_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    user_id: uuid.UUID,
) -> list[Role]:
    """The roles this user holds in this organization (``user_roles`` carries no
    organization, so the role's scopes it)."""
    stmt = (
        select(Role)
        .join(UserRole, UserRole.role_id == Role.id)
        .where(UserRole.user_id == user_id)
        .where(Role.organization_id == organization_id)
        .order_by(Role.is_system.desc(), Role.name.asc())
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def assign_role_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
    actor_user_id: uuid.UUID,
) -> bool:
    """Link a user to a role: True if created, False if already linked.

    Raises ``ValueError`` if the role does not exist or belongs to another
    organization, if the target user is not in *organization_id*, or if the role
    exceeds what an assistant target may hold.
    """
    role = await db.get(Role, role_id)
    if role is None:
        raise ServiceRejectionError('role_not_found')
    if role.organization_id != organization_id:
        raise ServiceRejectionError('role_other_organization')

    target = await db.get(User, user_id)
    if target is None or target.organization_id != organization_id:
        raise ServiceRejectionError('user_not_in_organization')
    if target.is_assistant:
        refuse_beyond_assistant_ceiling(role.permissions)

    existing = await db.execute(
        select(UserRole)
        .where(UserRole.user_id == user_id)
        .where(UserRole.role_id == role_id)
    )
    if existing.scalar_one_or_none() is not None:
        logger.info(
            'Role assign no-op (already linked): user=%s role=%s actor=%s',
            user_id,
            role_id,
            actor_user_id,
        )
        return False

    db.add(UserRole(user_id=user_id, role_id=role_id))
    await db.flush()
    logger.info(
        'Role assigned: user=%s role=%s org=%s actor=%s',
        user_id,
        role_id,
        organization_id,
        actor_user_id,
    )
    return True


async def org_role_map_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    user_ids: list[uuid.UUID],
) -> dict[uuid.UUID, Role]:
    """The org-scoped custom role each given user holds, keyed by user id.

    The UI assumes one per person; where data links more, the alphabetically
    first wins. Roles without an organization are excluded.
    """
    if not user_ids:
        return {}
    stmt = (
        select(UserRole.user_id, Role)
        .join(Role, Role.id == UserRole.role_id)
        .where(UserRole.user_id.in_(user_ids))
        .where(Role.organization_id == organization_id)
        .order_by(Role.name.asc())
    )
    result = await db.execute(stmt)
    out: dict[uuid.UUID, Role] = {}
    for user_id, role in result.all():
        out.setdefault(user_id, role)
    return out


async def list_roles_for_org_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
) -> list[Role]:
    """The organization's own roles; ``core.public_api.roles`` puts the built-in
    levels, which are not rows, in front."""
    stmt = (
        select(Role)
        .where(Role.organization_id == organization_id)
        .order_by(Role.is_system.desc(), Role.name.asc())
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def create_role_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    name: str,
    permissions: list[str],
) -> Role:
    """Create an organization-scoped role.

    Any permission string is accepted, so module-registered ones round-trip; the
    caller validates them. Raises ``ConflictRejectionError('role_name_taken')``
    on a case-insensitive name clash.
    """
    existing = (
        await db.execute(
            select(Role).where(
                (Role.organization_id == organization_id)
                & (func.lower(Role.name) == func.lower(name))
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise ConflictRejectionError('role_name_taken', name=name)

    role = Role(
        organization_id=organization_id,
        name=name,
        permissions=list(permissions),
        is_system=False,
    )
    db.add(role)
    await db.flush()
    await db.refresh(role)
    logger.info(
        'Role created: name=%s org=%s perms=%d',
        name,
        organization_id,
        len(permissions),
    )
    return role


async def update_role_permissions_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    role_id: uuid.UUID,
    permissions: list[str],
) -> Role:
    """Replace the permission set of a role of this organization; a role of another
    is refused, as is widening a role an assistant holds beyond its ceiling."""
    role = await db.get(Role, role_id)
    if role is None:
        raise ServiceRejectionError('role_not_found')
    if role.organization_id != organization_id:
        raise ServiceRejectionError('role_other_organization')

    await _refuse_widening_an_assistant_async(db, role, permissions)
    role.permissions = list(permissions)
    db.add(role)
    await db.flush()
    await db.refresh(role)
    logger.info(
        'Role permissions updated: role=%s org=%s perms=%d',
        role_id,
        organization_id,
        len(permissions),
    )
    return role


async def _refuse_widening_an_assistant_async(
    db: AsyncSession, role: Role, permissions: list[str]
) -> None:
    """Refuse adding to a role an assistant holds what no assistant may hold.

    Only what the edit adds is judged, so a role already carrying excess stays
    editable and the excess can be removed.
    """
    added = set(permissions) - set(role.permissions or [])
    beyond = sorted(added - ASSISTANT_ALLOWED_PERMISSIONS)
    if not beyond:
        return
    names = (
        await db.scalars(
            select(User.full_name)
            .join(UserRole, UserRole.user_id == User.id)
            .where(
                UserRole.role_id == role.id,
                User.organization_id == role.organization_id,
                User.is_assistant.is_(True),
            )
            .order_by(User.full_name)
        )
    ).all()
    if names:
        raise ConflictRejectionError(
            'assistant_holds_role',
            assistants=', '.join(str(name) for name in names),
            permissions=', '.join(beyond),
        )


async def _org_role_or_error(
    db: AsyncSession, *, organization_id: uuid.UUID, role_id: uuid.UUID
) -> Role:
    """Fetch a role this organization may change."""
    role = await db.get(Role, role_id)
    if role is None:
        raise ServiceRejectionError('role_not_found')
    if role.organization_id != organization_id:
        raise ServiceRejectionError('role_other_organization')
    return role


async def rename_role_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    role_id: uuid.UUID,
    name: str,
) -> Role:
    """Rename an org role; raises ``ConflictRejectionError('role_name_taken')`` on
    a case-insensitive clash."""
    role = await _org_role_or_error(
        db, organization_id=organization_id, role_id=role_id
    )
    clash = (
        await db.execute(
            select(Role).where(
                (Role.organization_id == organization_id)
                & (func.lower(Role.name) == func.lower(name))
                & (Role.id != role_id)
            )
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictRejectionError('role_name_taken', name=name)

    role.name = name
    db.add(role)
    await db.flush()
    await db.refresh(role)
    logger.info('Role renamed: id=%s org=%s', role_id, organization_id)
    return role


async def role_holders_async(
    db: AsyncSession, *, organization_id: uuid.UUID, role_id: uuid.UUID
) -> list[User]:
    """Everyone in this organisation who currently holds the role."""
    await _org_role_or_error(db, organization_id=organization_id, role_id=role_id)
    result = await db.execute(
        select(User)
        .join(UserRole, UserRole.user_id == User.id)
        .where(UserRole.role_id == role_id, User.organization_id == organization_id)
        .order_by(User.email)
    )
    return list(result.scalars())


async def role_member_counts_async(
    db: AsyncSession, *, organization_id: uuid.UUID
) -> dict[uuid.UUID, int]:
    """How many people hold each role, keyed by role id, in one query."""
    result = await db.execute(
        select(UserRole.role_id, func.count(UserRole.user_id))
        .join(User, User.id == UserRole.user_id)
        .where(User.organization_id == organization_id)
        .group_by(UserRole.role_id)
    )
    return dict(result.all())  # type: ignore[arg-type]


async def builtin_role_member_counts_async(
    db: AsyncSession, *, organization_id: uuid.UUID
) -> dict[str, int]:
    """How many people stand at each built-in level, read off ``User.role``."""
    result = await db.execute(
        select(User.role, func.count(User.id))
        .where(User.organization_id == organization_id)
        .group_by(User.role)
    )
    return {row[0]: row[1] for row in result.all()}


async def delete_role_async(
    db: AsyncSession, *, organization_id: uuid.UUID, role_id: uuid.UUID
) -> None:
    """Delete an org role that nobody holds.

    A held role is refused: the links would cascade away and drop holders to
    their built-in level, a silent promotion when the role narrowed access.
    """
    role = await _org_role_or_error(
        db, organization_id=organization_id, role_id=role_id
    )
    holders = await role_holders_async(
        db, organization_id=organization_id, role_id=role_id
    )
    if holders:
        raise RoleInUseError(role.name, holders=[u.id for u in holders])

    await db.delete(role)
    await db.flush()
    logger.info('Role deleted: id=%s org=%s', role_id, organization_id)
