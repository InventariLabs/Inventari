"""Module-safe settings API with per-module namespace isolation.

A module's settings live in ``organization.settings`` under ``module:<module_name>``.
Fields its ``get_settings_schema()`` declares ``{"type": "string", "format": "secret"}``
are encrypted on write and masked by :meth:`CoreSettingsAPI.get_async`;
:meth:`CoreSettingsAPI.get_decrypted_async` returns the real value.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.contracts import UserContextDTO
from app.core.exceptions import ContractViolationError
from app.core.logging import get_logger
from app.core.module_identity import refuse_foreign_module
from app.core.public_api._access import reads, writes
from app.core.settings_validator import (
    SCHEMA_VERSION_KEY,
    UNSTAMPED_SCHEMA_VERSION,
    iter_secret_paths,
)
from app.services.crypto_service import MASKED_VALUE, decrypt_module_secret
from app.services.module_settings_service import namespace

logger = get_logger(__name__)

#: Any JSON-serialisable value (string, number, bool, ``None``, list, dict).
JSONValue = Any
JSONObject = dict[str, JSONValue]


class CoreSettingsAPI:
    """Public Core API for module settings with namespace-per-module isolation.

    SECURITY — namespace isolation is enforced: a module may name only its own, and
    naming another's raises ``PermissionError``. The caller's identity is a ContextVar
    set at the request, lifecycle, scheduler and event-dispatch boundaries
    (``app.core.module_identity``).
    Core code runs with no identity and may speak for any module. Do NOT take
    ``module_name`` or ``key`` from the user in a router endpoint.
    """

    def _namespace(self, module_name: str) -> str:
        return namespace(module_name)

    @reads
    def public_address(self) -> str:
        """The address this installation is reached at, without a trailing slash.

        The operator's ``FRONTEND_URL``: a link a module mails or copies is this plus
        the page's path.
        """
        return str(settings.FRONTEND_URL).rstrip('/')

    @writes
    async def set_bulk_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module_name: str,
        values: JSONObject,
        user: UserContextDTO | None = None,
    ) -> None:
        """Async: set multiple module settings at once (shallow merge).

        The stored blob is stamped with the version of the settings schema it was
        written against. The change is journalled: under ``user`` when a signed-in
        person saves, as the system's act without one (a job, an event).
        """
        refuse_foreign_module(module_name, api='core_api.settings.set_bulk_async')
        from app.core.contracts import AuditAction, AuditTargetType
        from app.core.settings_diff import changed_settings_snapshot
        from app.services._org_reads import get_by_id_async
        from app.services.audit_service import log_action_async
        from app.services.module_settings_service import write_module_settings_async

        ns = self._namespace(module_name)
        org = await get_by_id_async(db, organization_id)
        before = self._without_stamp(
            ((org.settings if org else None) or {}).get(ns, {})
        )
        await write_module_settings_async(db, organization_id, module_name, values)
        # ``write_module_settings_async`` has refused an unknown organization.
        after = self._without_stamp(((org.settings if org else None) or {}).get(ns, {}))
        # The same entry the settings PUT route leaves. The journal writer adds an
        # API-key request's key.
        change = changed_settings_snapshot(
            before, after, set(self._secret_paths_for(module_name))
        )
        if change is not None:
            await log_action_async(
                db,
                organization_id=organization_id,
                user_id=user.id if user is not None else None,
                action=AuditAction.UPDATE,
                target_type=AuditTargetType.MODULE,
                target_id=organization_id,
                snapshot={'name': module_name, **change},
                meta_data=(None if user is not None else {'actor': {'type': 'system'}}),
            )

    @staticmethod
    @reads
    def encrypt_secret(module_name: str, value: str) -> str:
        """Return *value* at rest, bound to *module_name*.

        For writing a settings secret outside the normal PUT path, such as a one-time
        migration. An already-encrypted value is returned unchanged.

        The module name is authenticated data inside the cipher, so the stored text
        cannot be read as another module's secret. The installation's own secrets (the
        SMTP password, a provider API key) go through :meth:`encrypt_app_secret`.
        """
        from app.services.crypto_service import _ENC_PREFIX, encrypt_module_secret

        refuse_foreign_module(module_name, api='core_api.settings.encrypt_secret')
        # Callers re-save values they read back, and a ciphertext wrapped twice is
        # unreadable. A value bound to a *different* module passes through too: only
        # decrypting it could tell, which the binding forbids.
        if not value or value.startswith(_ENC_PREFIX):
            return value
        return encrypt_module_secret(module_name, value)

    @reads
    async def get_default_org_limits_async(self, db: AsyncSession) -> dict[str, Any]:
        """Async: return default AI/item/member limits for new organizations."""
        from app.services.system_settings_service import get_default_org_limits_async

        return await get_default_org_limits_async(db)

    @reads
    async def get_org_limits_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> dict[str, Any]:
        """Async: return effective AI limits for *organization_id*."""
        from app.services.ai_usage_service import get_org_limits_async

        return await get_org_limits_async(db, organization_id)

    @reads
    async def get_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module_name: str,
        key: str | None = None,
        default: JSONValue = None,
    ) -> JSONValue:
        """Async: read a module setting. Secret fields are masked.

        ``key`` may use dotted notation to read nested values, e.g.
        ``"jina.api_key"`` returns the masked secret at that path.
        """
        refuse_foreign_module(module_name, api='core_api.settings.get_async')
        from app.services._org_reads import get_by_id_async

        org = await get_by_id_async(db, organization_id)
        if not org or not org.settings:
            return default

        module_settings: JSONObject = self._without_stamp(
            org.settings.get(self._namespace(module_name), {})
        )
        if key is None:
            return self._mask_secrets(module_settings, module_name)

        path = tuple(key.split('.')) if '.' in key else (key,)
        value = _lookup_path(module_settings, path, default)
        if path in self._secret_paths_for(module_name):
            return self._maybe_mask(value)
        return value

    @reads
    async def get_decrypted_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module_name: str,
        key: str | None = None,
        default: JSONValue = None,
    ) -> JSONValue:
        """Async: the plaintext value of one secret field for *module_name*.

        ``key`` may use dotted notation for nested paths. For module runtime code only:
        never expose the result to the frontend.

        :raises ContractViolationError: when called without a ``key``; a whole namespace
        is never decrypted at once.
        """
        refuse_foreign_module(module_name, api='core_api.settings.get_decrypted_async')
        if key is None:
            raise ContractViolationError(
                'get_decrypted_async needs a key: it decrypts one named '
                'secret field, never a whole namespace. Use get_async for '
                'the masked settings object.'
            )
        from app.services._org_reads import get_by_id_async

        org = await get_by_id_async(db, organization_id)
        if not org or not org.settings:
            return default

        module_settings: JSONObject = self._without_stamp(
            org.settings.get(self._namespace(module_name), {})
        )
        path = tuple(key.split('.')) if '.' in key else (key,)
        value = _lookup_path(module_settings, path, default)
        if isinstance(value, str):
            # Two legacy shapes carry no owner and are read without verifying one.
            return decrypt_module_secret(module_name, value)
        return value

    @reads
    async def list_system_settings_async(
        self, db: AsyncSession
    ) -> list[dict[str, Any]]:
        """Return all global system settings rows (model pricing, default limits)."""
        from app.services.system_settings_service import get_all_settings_async

        return await get_all_settings_async(db)

    @writes
    async def set_system_setting_async(
        self,
        db: AsyncSession,
        key: str,
        value: JSONValue,
        updated_by: UUID | None = None,
    ) -> tuple[str, JSONValue, datetime | None]:
        """Upsert a global system setting; invalidates the in-process cache.

        Returns the persisted ``(key, value, updated_at)``.
        """
        from app.services.system_settings_service import set_setting_async

        row = await set_setting_async(db, key, value, updated_by=updated_by)
        return row.key, row.value, row.updated_at

    @reads
    async def get_schema_version_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module_name: str,
    ) -> int:
        """Async: the settings-schema version this organization's blob carries.

        The version of the settings *shape*, not the module's own. A blob with no stamp,
        or one that is not a positive integer, reads as ``0``, the oldest shape.
        """
        refuse_foreign_module(
            module_name, api='core_api.settings.get_schema_version_async'
        )
        from app.services._org_reads import get_by_id_async

        org = await get_by_id_async(db, organization_id)
        if not org or not org.settings:
            return UNSTAMPED_SCHEMA_VERSION

        module_settings: JSONObject = org.settings.get(self._namespace(module_name), {})
        return _stored_schema_version(module_settings)

    @writes
    async def migrate_settings_async(
        self,
        db: AsyncSession,
        module_name: str,
        migrate: Callable[..., Any],
    ) -> int:
        """Async: rewrite every organization's settings blob for *module_name*.

        A module runs this when its settings shape changes. Every blob older than the
        schema's declared ``version`` is offered to ``migrate``, which may be async::

            def migrate(organization_id, from_version, settings) -> dict | None

        ``settings`` is the blob without core's stamp and ``from_version`` what it was
        written against (``0`` when unstamped). The callback returns the new settings,
        or ``None`` to keep the given dict, in-place edits included. Secrets are passed
        as stored ciphertext and must be returned unchanged.

        A rewritten blob is stamped with the declared version and skipped next time, so
        the pass is safe to run again. Flushes; the caller owns the transaction. Returns
        the number of blobs rewritten.
        """
        refuse_foreign_module(
            module_name, api='core_api.settings.migrate_settings_async'
        )
        from app.core.async_utils import maybe_await
        from app.services._org_reads import list_all_async

        target = self._schema_version_for(module_name)
        ns = self._namespace(module_name)
        migrated = 0
        for org in await list_all_async(db):
            settings = org.settings or {}
            blob = settings.get(ns)
            if not isinstance(blob, dict):
                continue
            from_version = _stored_schema_version(blob)
            if from_version >= target:
                continue
            view = self._without_stamp(blob)
            rewritten = await maybe_await(migrate, org.id, from_version, view)
            if rewritten is None:
                rewritten = view
            if not isinstance(rewritten, dict):
                raise ContractViolationError(
                    'migrate must return a settings dict or None, got '
                    f'{type(rewritten).__name__}'
                )
            # A fresh outer dict: JSON columns track change by object identity.
            org.settings = {
                **settings,
                ns: {**rewritten, SCHEMA_VERSION_KEY: target},
            }
            migrated += 1
        await db.flush()
        return migrated

    # ------------------------------------------------------------------
    # Secret handling — module schema declares `format: secret` leaves;
    # we mask them on read and decrypt them only via get_decrypted_async.
    # ------------------------------------------------------------------

    @staticmethod
    def _secret_paths_for(module_name: str) -> list[tuple[str, ...]]:
        try:
            from app.core.module_registry import module_registry
        except ImportError:
            return []
        instance = module_registry.get(module_name)
        if instance is None:
            return []
        try:
            schema = instance.get_settings_schema()
        except Exception as exc:  # noqa: BLE001 — a module's own code must not break the settings read
            logger.warning(
                'Failed to load settings schema for %s: %s', module_name, exc
            )
            return []
        if not schema:
            return []
        return list(iter_secret_paths(schema))

    @staticmethod
    def _schema_version_for(module_name: str) -> int:
        """The settings-schema version *module_name* declares, default 1."""
        from app.services.module_settings_service import schema_version_for

        return schema_version_for(module_name)

    @staticmethod
    def _without_stamp(module_settings: JSONObject) -> JSONObject:
        """The stored blob without core's schema-version stamp."""
        from app.services.module_settings_service import without_stamp

        return without_stamp(module_settings)

    @staticmethod
    def _maybe_mask(value: JSONValue) -> JSONValue:
        if isinstance(value, str) and value:
            return MASKED_VALUE
        return value

    def _mask_secrets(
        self, module_settings: JSONObject, module_name: str
    ) -> JSONObject:
        if not module_settings:
            return module_settings
        paths = self._secret_paths_for(module_name)
        if not paths:
            return module_settings

        result: JSONObject = {**module_settings}
        for path in paths:
            result = _mask_leaf(result, path)
        return result


def _stored_schema_version(module_settings: dict[str, Any]) -> int:
    """The stamp on a stored blob — 0 when it has none or an unreadable one."""
    raw = module_settings.get(SCHEMA_VERSION_KEY)
    if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0:
        return raw
    return UNSTAMPED_SCHEMA_VERSION


def _mask_leaf(data: dict[str, Any], path: tuple[str, ...]) -> dict[str, Any]:
    if not path:
        return data
    head, *rest = path
    if not isinstance(data, dict) or head not in data:
        return data
    new_data = {**data}
    if not rest:
        new_data[head] = (
            MASKED_VALUE if isinstance(data[head], str) and data[head] else data[head]
        )
    else:
        new_data[head] = _mask_leaf(data[head], tuple(rest))
    return new_data


def _lookup_path(data: Any, path: tuple[str, ...], default: Any = None) -> Any:
    cur = data
    for segment in path:
        if not isinstance(cur, dict):
            return default
        cur = cur.get(segment)
        if cur is None:
            return default
    return cur


__all__ = ['CoreSettingsAPI', 'JSONObject', 'JSONValue']
