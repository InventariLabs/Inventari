from __future__ import annotations

import copy
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import (
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.module_registry import module_registry
from app.core.module_tracking import load_module_tracking
from app.core.settings_diff import MASKED_VALUE, changed_settings_snapshot
from app.core.settings_validator import (
    SCHEMA_VERSION_KEY,
    iter_secret_paths,
    settings_schema_version,
    validate_payload_against_schema,
)
from app.core.version import check_min_version, get_platform_version
from app.services.audit_service import log_action_async
from app.services.crypto_service import encrypt_module_secret
from app.services.module_lifecycle_service import (
    disable_modules_async,
    enable_modules_async,
)

if TYPE_CHECKING:
    from app.models.organization import Organization

logger = get_logger(__name__)


class ModuleService:
    @staticmethod
    async def toggle_module(
        db: AsyncSession,
        organization: Organization,
        module_name: str,
        enabled: bool,
        user: UserContextDTO,
    ) -> list[str]:
        """Enable or disable a module for the organization; returns the enabled list.

        Hooks run through the shared lifecycle executor (``ModuleLifecycleError``
        on failure; the caller rolls back). Flushes, does not commit.
        """
        # Lock the organization row: concurrent toggles would each write back a
        # stale enabled_modules. Undeferred up front, since a lazy SELECT fails
        # outside the greenlet.
        from sqlalchemy import select
        from sqlalchemy.orm import undefer

        from app.models.organization import Organization

        locked_org = await db.scalar(
            select(Organization)
            .options(
                undefer(Organization.onboarding_completed),
                undefer(Organization.pre_onboarding_manual_modules),
            )
            .where(Organization.id == organization.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if locked_org is None:
            raise ServiceRejectionError('organization_not_found')
        organization = locked_org

        module_instance = module_registry.get(module_name)
        current_modules = list(organization.enabled_modules or [])
        was_enabled = module_name in current_modules

        if enabled:
            if module_name not in current_modules:
                _refuse_if_platform_too_old(module_name)
                current_modules.append(module_name)
                if module_instance:
                    await enable_modules_async(
                        [module_instance], organization.id, db=db, user=user
                    )
        else:
            if module_name in current_modules:
                current_modules.remove(module_name)
                if module_instance:
                    await disable_modules_async(
                        [module_instance], organization.id, db=db, user=user
                    )

        organization.enabled_modules = current_modules
        # During onboarding a toggle is the admin's explicit choice. Completing it
        # replaces enabled_modules with the profile's set, so the choice is
        # recorded to be kept; a toggle off takes the name back out.
        if not organization.onboarding_completed:
            manual = list(organization.pre_onboarding_manual_modules or [])
            if enabled:
                if module_name not in manual:
                    manual.append(module_name)
            elif module_name in manual:
                manual.remove(module_name)
            organization.pre_onboarding_manual_modules = manual
        # Only a real switch is journalled; the entry rides the caller's commit.
        if was_enabled != enabled:
            await log_action_async(
                db,
                organization_id=organization.id,
                user_id=user.id,
                action=AuditAction.UPDATE,
                target_type=AuditTargetType.MODULE,
                target_id=organization.id,
                snapshot={
                    'name': module_name,
                    'before': {'enabled': was_enabled},
                    'after': {'enabled': enabled},
                },
            )
        event = SystemEvent.MODULE_ENABLED if enabled else SystemEvent.MODULE_DISABLED
        await event_bus.emit_transactional(
            db,
            event,
            TenantEventPayload.model_validate(
                {'organization_id': str(organization.id), 'module_name': module_name}
            ),
        )
        await db.flush()
        return current_modules

    @staticmethod
    async def update_module_settings_async(
        db: AsyncSession,
        organization_id: UUID,
        module_name: str,
        settings: dict[str, Any],
    ) -> dict[str, dict[str, Any]] | None:
        """Validate and store one module's settings; a partial update, field by field.

        Returns before/after of the changed top-level keys, secrets masked, or None
        when nothing changed. The caller, which knows the actor, journals it.
        """
        from app.services._org_reads import get_for_settings_write_async

        org = await get_for_settings_write_async(db, organization_id)
        if not org:
            raise ServiceRejectionError('organization_not_found')

        schema = ModuleService._get_module_settings_schema(module_name)
        namespace = f'module:{module_name}'
        org_settings = copy.deepcopy(org.settings or {})
        raw_before = copy.deepcopy(org_settings.get(namespace, {}))
        cleaned = ModuleService._validate_and_clean(settings, schema, raw_before)
        encrypted = ModuleService._encrypt_secret_fields(cleaned, schema, module_name)
        # A key not sent keeps its saved value (a secret its ciphertext, not
        # re-encrypted). Schema defaults fill only keys neither sent nor saved,
        # after encryption, since a default is never a secret.
        properties = (schema or {}).get('properties') or {}
        merged = _merge_groups(raw_before, encrypted, properties)
        _fill_defaults(merged, properties)
        # A rule between values is the module's, checked on the merged whole.
        module_instance = module_registry.get(module_name)
        if module_instance is not None:
            module_instance.check_settings(merged)
        if namespace not in org_settings:
            org_settings[namespace] = {}
        # The stamp is core's metadata, written last: the merge may carry an older
        # one, and the validator ignores one a payload echoes.
        merged[SCHEMA_VERSION_KEY] = settings_schema_version(schema)
        org_settings[namespace] = merged
        org.settings = org_settings
        await db.flush()

        return ModuleService.settings_change_snapshot(
            module_name, schema, raw_before, org_settings[namespace]
        )

    @staticmethod
    def settings_change_snapshot(
        module_name: str,
        schema: dict[str, Any] | None,
        raw_before: dict[str, Any],
        raw_after: dict[str, Any],
    ) -> dict[str, dict[str, Any]] | None:
        """Before/after for the top-level keys that moved, secrets masked.

        Public: ``profile_module_config_service`` reports its writes in this shape.
        An unset key reads as the schema default before the write. Secrets are
        compared as ciphertext, so a resave names the key: encryption does not
        repeat, and missing a touched secret is the worse error.
        """
        secret_paths = set(iter_secret_paths(schema)) if schema else set()
        defaults = {
            name: prop['default']
            for name, prop in ((schema or {}).get('properties') or {}).items()
            if isinstance(prop, dict) and 'default' in prop
        }

        def _effective(raw: dict[str, Any], key: str) -> Any:
            if key in raw:
                return raw[key]
            return defaults.get(key)

        keys = sorted(set(raw_before) | set(raw_after))
        effective_before = {key: _effective(raw_before, key) for key in keys}
        effective_after = {key: raw_after.get(key) for key in keys}
        # The schema-version stamp is not a reader's edit.
        effective_before.pop(SCHEMA_VERSION_KEY, None)
        effective_after.pop(SCHEMA_VERSION_KEY, None)
        return changed_settings_snapshot(
            effective_before, effective_after, secret_paths
        )

    @staticmethod
    def _get_module_settings_schema(module_name: str) -> dict[str, Any] | None:
        instance = module_registry.get(module_name)
        if instance is None:
            return None
        try:
            return instance.get_settings_schema()
        except Exception:  # a module's own code; logged, the schema reads as absent
            logger.exception('Module %s raised in get_settings_schema()', module_name)
            return None

    @staticmethod
    def _validate_and_clean(
        payload: dict[str, Any],
        schema: dict[str, Any] | None,
        stored: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Validate the payload as sent. Defaults are not filled here: the write
        merges over saved settings, and they would overwrite omitted keys."""
        if not schema:
            return dict(payload)

        return validate_payload_against_schema(payload, schema, stored)

    @staticmethod
    def _encrypt_secret_fields(
        cleaned: dict[str, Any], schema: dict[str, Any] | None, module_name: str
    ) -> dict[str, Any]:
        """Encrypt the schema's ``format: secret`` leaves, bound to the module."""
        if not schema:
            return cleaned
        secret_paths = list(iter_secret_paths(schema))
        if not secret_paths:
            return cleaned
        return _encrypt_paths(cleaned, secret_paths, module_name)


def _refuse_if_platform_too_old(module_name: str) -> None:
    """Refuse a tracked community module that needs a newer platform.

    An unreadable tracking file, an untracked (core) module or an entry without
    ``inventari_min_version`` means no constraint.
    """
    try:
        entry = load_module_tracking().get(module_name)
    except Exception:  # noqa: BLE001 — tracking read must never block core modules
        return
    if not entry:
        return
    required = entry.get('inventari_min_version', '')
    if check_min_version(required):
        raise ServiceRejectionError(
            'module_needs_newer_platform',
            module=module_name,
            required=required,
            current=get_platform_version(),
        )


def _group_properties(prop: object) -> dict[str, object] | None:
    """The fields of a group of settings; ``None`` for any other property, a free
    object included, whose entries the schema does not name."""
    if not isinstance(prop, dict) or prop.get('type') != 'object':
        return None
    properties = prop.get('properties')
    return properties if isinstance(properties, dict) else None


def _merge_groups(
    stored: dict[str, object],
    sent: dict[str, object],
    properties: dict[str, object],
) -> dict[str, object]:
    """*sent* over *stored*: a group field by field, any other value whole."""
    result = {**stored}
    for key, value in sent.items():
        group = _group_properties(properties.get(key))
        if group is not None and isinstance(value, dict):
            current = result.get(key)
            current = current if isinstance(current, dict) else {}
            result[key] = _merge_groups(current, value, group)
        else:
            result[key] = value
    return result


def _fill_defaults(values: dict[str, object], properties: dict[str, object]) -> None:
    """Give each field neither sent nor saved its schema default, in the groups too."""
    for key, prop in properties.items():
        if not isinstance(prop, dict):
            continue
        if key not in values and 'default' in prop:
            values[key] = copy.deepcopy(prop['default'])
        group = _group_properties(prop)
        current = values.get(key)
        if group is not None and isinstance(current, dict):
            _fill_defaults(current, group)


#: Marks a key dropped from the payload: the mask came back, so the stored value
#: must survive.
_DROP_KEY = object()


def _encrypt_paths(
    data: dict[str, Any], paths: list[tuple[str, ...]], module_name: str
) -> dict[str, Any]:
    """A copy of *data* with non-empty secret leaves encrypted for *module_name*.

    Empty and None leaves pass: the caller chose to clear them. A leaf equal to
    the mask is dropped: GET hands it out for "unchanged", and encrypting it
    would overwrite the real secret.
    """

    def _walk(node: Any, path: tuple[str, ...]) -> Any:
        if not path:
            if isinstance(node, str) and node:
                if node == MASKED_VALUE:
                    return _DROP_KEY
                return encrypt_module_secret(module_name, node)
            return node
        head, *rest = path
        if not isinstance(node, dict) or head not in node:
            return node
        new_child = _walk(node[head], tuple(rest))
        if new_child is _DROP_KEY:
            new_node = {k: v for k, v in node.items() if k != head}
        else:
            new_node = {**node, head: new_child}
        if not new_node:
            # Omit an emptied group rather than overwrite the stored one.
            return _DROP_KEY
        return new_node

    result: dict[str, Any] = {**data}
    for path in paths:
        walked = _walk(result, path)
        if walked is _DROP_KEY:
            result = {k: v for k, v in result.items() if k != path[0]}
        else:
            result = walked
    return result
