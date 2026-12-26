"""Applying a product profile's ``module_config`` — with a journal entry.

Onboarding and a later profile switch both apply one, so the write and its
journal entry live here and no caller can forget the entry.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import (
    ContractViolationError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.module_registry import module_registry
from app.core.settings_validator import (
    SchemaValidationError,
    validate_payload_against_schema,
)
from app.services.module_service import ModuleService

if TYPE_CHECKING:
    from app.models.organization import Organization

logger = get_logger(__name__)


async def apply_profile_module_config_async(
    db: AsyncSession,
    organization: Organization,
    module_config: Mapping[str, Mapping[str, Any]] | None,
    *,
    default_modules: Sequence[str],
    profile_id: str,
    user_id: UUID | None,
) -> list[str]:
    """Write a profile's per-module configuration, journaling what moved.

    A namespace whose stored values changed gets the journal entry the settings
    screen writes: the module as target, the changed keys, secrets masked. A
    module with no schema, or a value the schema refuses, is skipped and logged,
    and is still enabled with its defaults.

    ``user_id`` is the entry's actor; ``None``, for non-product callers, names
    nobody.

    Returns the modules whose stored settings changed.
    """
    if not module_config:
        return []

    from app.services.audit_service import log_action_async
    from app.services.module_settings_service import write_module_settings_async

    changed_modules: list[str] = []
    for module_name, raw_config in module_config.items():
        if module_name not in default_modules:
            logger.warning(
                'Profile %s declares module_config for %s but it is not '
                'in default_modules — skipping',
                profile_id,
                module_name,
            )
            continue

        instance = module_registry.get(module_name)
        schema = instance.get_settings_schema() if instance is not None else None
        if not schema:
            logger.debug(
                'Profile %s has config for %s but module declares no schema — skipping',
                profile_id,
                module_name,
            )
            continue

        try:
            cleaned = validate_payload_against_schema(raw_config, schema)
        except (SchemaValidationError, ContractViolationError) as exc:
            logger.warning(
                'Profile %s module_config for %s failed validation (%s) — skipping',
                profile_id,
                module_name,
                exc,
            )
            continue
        if not cleaned:
            continue

        namespace = f'module:{module_name}'
        before = copy.deepcopy((organization.settings or {}).get(namespace, {}))
        try:
            await write_module_settings_async(db, organization.id, module_name, cleaned)
        except ServiceRejectionError as exc:
            logger.warning(
                'Profile %s module_config for %s rejected (%s) — skipping',
                profile_id,
                module_name,
                exc,
            )
            continue

        # The write shallow-merges, so the stored record is known without
        # re-reading, or assuming this instance is the one the write loaded.
        after = {**before, **cleaned}
        change = ModuleService.settings_change_snapshot(
            module_name, schema, before, after
        )
        if change is None:
            continue

        await log_action_async(
            db,
            organization_id=organization.id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.MODULE,
            target_id=organization.id,
            # ``subject`` tells this entry from a hand edit of the same keys on
            # the settings screen.
            snapshot={
                'name': module_name,
                'subject': f'profile:{profile_id}',
                **change,
            },
        )
        changed_modules.append(module_name)

    return changed_modules
