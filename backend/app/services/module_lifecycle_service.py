"""Async executor of module enable/disable hooks.

It never commits (hooks may flush) and emits no events: both are the caller's.
The caller passes modules in topological order; disable runs them reversed.
``on_enable`` and ``on_disable`` may be sync or async. Any hook failure is a
``ModuleLifecycleError``, so the caller can roll back.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Any
from uuid import UUID

from app.core._base_module import BaseModule
from app.core.context import build_module_context
from app.core.module_identity import module_scope


async def grant_default_permissions(
    module: BaseModule, organization_id: UUID, db: Any
) -> None:
    """Add the module's declared permissions to the organization's roles named in
    their ``default_roles``.

    Roles are never created here (that would grant authority by surprise), so an
    unmatched permission stays with admins until granted. Idempotent; one an
    admin removed comes back only if the module is enabled again.
    """
    wanted = [p for p in module.metadata.permissions if p.default_roles]
    if not wanted:
        return

    from sqlalchemy import select

    from app.models.role import Role

    names = {name for p in wanted for name in p.default_roles}
    result = await db.execute(
        select(Role).where(
            Role.organization_id == organization_id,
            Role.name.in_(names),
        )
    )
    roles = {role.name: role for role in result.scalars()}
    if not roles:
        return

    for perm in wanted:
        for role_name in perm.default_roles:
            role = roles.get(role_name)
            if role is None or perm.key in (role.permissions or []):
                continue
            # Reassign: JSONB is not mutation-tracked, an in-place append is lost.
            role.permissions = [*(role.permissions or []), perm.key]

    await db.flush()


class ModuleLifecycleError(RuntimeError):
    """Raised when a module lifecycle hook fails.

    The caller should treat this as a hard failure and roll back any
    in-progress transaction.
    """

    def __init__(self, module_name: str, hook: str, cause: BaseException) -> None:
        super().__init__(f'{hook} failed for module {module_name!r}: {cause}')
        self.module_name = module_name
        self.hook = hook
        self.__cause__ = cause


async def enable_modules_async(
    modules: Sequence[BaseModule],
    organization_id: UUID,
    *,
    db: Any,
    user: Any | None = None,
) -> None:
    """Run enable hooks for ``modules`` in the order given.

    Args:
        modules: Module instances, dependencies before dependents.
        organization_id: Target organization ID.
        db: Active ``AsyncSession``. The executor does NOT commit.
        user: Optional ``UserContextDTO`` for ``ModuleContext``; required by
            modules whose ``on_enable`` uses it (e.g. Equipment).

    Every enable path comes through here and runs both hooks:
    ``system_on_enable`` seeds what the module declares, then ``on_enable``.
    """
    for module in modules:
        # The hooks are module code: run them under its identity.
        with module_scope(module.metadata.name):
            await _enable_one_module(
                module,
                organization_id,
                db=db,
                user=user,
            )


async def _enable_one_module(
    module: BaseModule,
    organization_id: UUID,
    *,
    db: Any,
    user: Any | None,
) -> None:
    try:
        await module.system_on_enable(organization_id, db, user=user)
    except Exception as exc:  # module hook: any failure is a lifecycle error
        raise ModuleLifecycleError(
            module.metadata.name, 'system_on_enable', exc
        ) from exc

    await grant_default_permissions(module, organization_id, db)

    context = build_module_context(db, organization_id, user)
    try:
        result = module.on_enable(organization_id, context)
    except Exception as exc:  # module hook: any failure is a lifecycle error
        raise ModuleLifecycleError(module.metadata.name, 'on_enable', exc) from exc
    if asyncio.iscoroutine(result):
        try:
            await result
        except Exception as exc:  # module hook: any failure is a lifecycle error
            raise ModuleLifecycleError(module.metadata.name, 'on_enable', exc) from exc


async def disable_modules_async(
    modules: Sequence[BaseModule],
    organization_id: UUID,
    *,
    db: Any,
    user: Any | None = None,
) -> None:
    """Run disable hooks for ``modules`` in reverse order.

    Args:
        modules: Module instances, dependencies before dependents.
        organization_id: Target organization ID.
        db: Active ``AsyncSession``. The executor does NOT commit.
        user: Optional ``UserContextDTO`` for ``ModuleContext``.
    """
    for module in reversed(list(modules)):
        with module_scope(module.metadata.name):
            await _disable_one_module(module, organization_id, db=db, user=user)


async def _disable_one_module(
    module: BaseModule,
    organization_id: UUID,
    *,
    db: Any,
    user: Any | None,
) -> None:
    try:
        await module.system_on_disable(organization_id, db)
    except Exception as exc:  # module hook: any failure is a lifecycle error
        raise ModuleLifecycleError(
            module.metadata.name, 'system_on_disable', exc
        ) from exc

    context = build_module_context(db, organization_id, user)
    try:
        result = module.on_disable(organization_id, context)
    except Exception as exc:  # module hook: any failure is a lifecycle error
        raise ModuleLifecycleError(module.metadata.name, 'on_disable', exc) from exc
    if asyncio.iscoroutine(result):
        try:
            await result
        except Exception as exc:  # module hook: any failure is a lifecycle error
            raise ModuleLifecycleError(module.metadata.name, 'on_disable', exc) from exc
