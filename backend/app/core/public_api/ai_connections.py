"""CoreAPI surface for the AI Connections pool.

The writes flush only — the caller commits.
"""

from __future__ import annotations

import copy
import uuid
from typing import TYPE_CHECKING, Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AiConnectionCreateDTO,
    AiConnectionDTO,
    AiConnectionUpdateDTO,
    AiPurposeDTO,
    UserContextDTO,
)
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.llm.purpose_registry import all_purposes
from app.core.logging import get_logger
from app.core.public_api._access import reads, writes

if TYPE_CHECKING:
    from app.services.ai_connection_service import AiConnectionService

logger = get_logger(__name__)


class ConnectionStillBoundError(Exception):
    """Raised when a delete is attempted on a connection some purpose is bound to.

    The router maps this to HTTP 409.
    """


# Every purpose is bound the same way (``settings.ai.defaults[<key>]``); the registry's
# owner_module only says whose it is.


class CoreAIConnectionsAPI:
    """Public API used by the /api/v1/ai-connections router."""

    def __init__(self) -> None:
        self._service = _get_service()

    # -------- read paths -----------------------------------------------------

    @reads
    async def list_async(
        self, db: AsyncSession, org_id: uuid.UUID
    ) -> list[AiConnectionDTO]:
        schemas = await self._service.list_for_org(db, org_id)
        return [_schema_to_dto(s) for s in schemas]

    @reads
    async def get_async(
        self, db: AsyncSession, org_id: uuid.UUID, conn_id: uuid.UUID
    ) -> AiConnectionDTO | None:
        schema = await self._service.get_for_org(db, org_id, conn_id)
        return _schema_to_dto(schema) if schema else None

    @writes
    async def test_connection_async(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        *,
        connection_id: uuid.UUID | None = None,
        provider: str | None = None,
        api_key: str | None = None,
        api_base_url: str | None = None,
        model_name: str | None = None,
        capabilities: list[str] | None = None,
    ) -> dict[str, Any]:
        """Validate credentials, then check the model against the contract."""
        result: dict[str, Any] = await self._service.test_connection(
            db,
            org_id,
            connection_id=connection_id,
            provider=provider,
            api_key=api_key,
            api_base_url=api_base_url,
            model_name=model_name,
            capabilities=capabilities,
        )
        return result

    @reads
    async def list_purposes_async(
        self, db: AsyncSession, org_id: uuid.UUID
    ) -> list[AiPurposeDTO]:
        """All registered purposes, with the choice and the verdict apart.

        ``bound_connection_id`` is what the organization chose, whether or not it works.
        ``usable`` is whether the purpose will actually run, by the rules of
        :func:`app.core.llm.registry.get_client_for_purpose`: binding present,
        connection in this organization, capability carried, capability test not failed;
        or, with nothing chosen, the env fallback.
        """
        from app.core.llm import registry

        settings_dict = await _get_settings_async(db, org_id) or {}
        result: list[AiPurposeDTO] = []

        for spec in all_purposes():
            bound_uuid = registry.binding_from_settings(
                settings_dict, spec.key, spec.owner_module
            )
            server_default = registry.env_fallback_serves(spec.key)
            if bound_uuid is not None:
                served = await registry.connection_serves_async(
                    db, org_id, bound_uuid, spec.key
                )
                usable = served is not None
            else:
                usable = server_default

            result.append(
                AiPurposeDTO(
                    key=spec.key,
                    capability=spec.capability,
                    label_key=spec.label_key,
                    description_key=spec.description_key,
                    owner_module=spec.owner_module,
                    bound_connection_id=bound_uuid,
                    usable=usable,
                    server_default=server_default,
                )
            )
        return result

    # -------- write paths ----------------------------------------------------

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        data: AiConnectionCreateDTO,
    ) -> AiConnectionDTO:
        from app.core.llm.enums import LlmCapability

        caps = [LlmCapability(c) for c in data.capabilities]
        schema = await self._service.create(
            db,
            org_id,
            name=data.name,
            provider=data.provider,
            api_key=data.api_key,
            api_base_url=data.api_base_url,
            model_name=data.model_name,
            temperature=data.temperature,
            max_tokens=data.max_tokens,
            top_p=data.top_p,
            capabilities=caps,
        )
        return _schema_to_dto(schema)

    @writes
    async def update_async(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        conn_id: uuid.UUID,
        data: AiConnectionUpdateDTO,
    ) -> AiConnectionDTO | None:
        from app.core.llm.enums import LlmCapability
        from app.services.ai_connection_service import UNSET
        from app.services.crypto_service import MASKED_VALUE

        masked_marker = data.api_key == MASKED_VALUE
        # Presence is decided here, while the payload's key set is still visible: an
        # absent key travels as UNSET and never reaches a column, a carried null clears
        # it.
        sent = data.model_fields_set

        caps: Any = UNSET
        if 'capabilities' in sent:
            caps = (
                [LlmCapability(c) for c in data.capabilities]
                if data.capabilities is not None
                else None
            )

        schema = await self._service.update(
            db,
            org_id,
            conn_id,
            new_api_key=data.api_key if 'api_key' in sent else UNSET,
            masked_marker=masked_marker,
            name=data.name if 'name' in sent else UNSET,
            api_base_url=data.api_base_url if 'api_base_url' in sent else UNSET,
            model_name=data.model_name if 'model_name' in sent else UNSET,
            temperature=data.temperature if 'temperature' in sent else UNSET,
            max_tokens=data.max_tokens if 'max_tokens' in sent else UNSET,
            top_p=data.top_p if 'top_p' in sent else UNSET,
            capabilities=caps,
        )
        return _schema_to_dto(schema) if schema else None

    @writes
    async def delete_async(
        self, db: AsyncSession, org_id: uuid.UUID, conn_id: uuid.UUID
    ) -> bool:
        """Delete a connection. Refuses with :class:`ConnectionStillBoundError`, in the
        reader's language, while a registered purpose is still bound to it.
        """
        if await self._service.is_bound_to_any_purpose(db, org_id, conn_id):
            from app.i18n.service import get_current_lang, get_error_message

            raise ConnectionStillBoundError(
                get_error_message('ai_connection_still_bound', get_current_lang())
            )
        deleted: bool = await self._service.delete(db, org_id, conn_id)
        return deleted

    @writes
    async def set_binding_async(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        purpose_key: str,
        connection_id: uuid.UUID | None,
        user: UserContextDTO | None = None,
    ) -> None:
        """Set *purpose_key* -> *connection_id* for *org_id*; ``None`` clears it.

        The binding decides which provider receives the purpose's data, so a changed one
        is journalled as an organization-settings entry, under *user* or, without one (a
        migration), the system.

        The settings dict is deep-copied first: the read returns a SHALLOW copy sharing
        nested dicts with the ORM-tracked value. Mutating those in place makes the later
        assignment compare equal, and SQLAlchemy emits no UPDATE.
        """
        from app.core.llm.purpose_registry import all_purposes, get_purpose

        spec = get_purpose(purpose_key)
        if spec is None:
            raise ServiceRejectionError('ai_purpose_unknown', purpose=purpose_key)
        if (
            connection_id is not None
            and await self._service.get_for_org(db, org_id, connection_id) is None
        ):
            raise EntityNotFoundError('ai_connection')

        settings = copy.deepcopy(await _get_settings_for_write_async(db, org_id) or {})
        from app.core.llm import registry

        bound_before = registry.binding_from_settings(
            settings, purpose_key, spec.owner_module
        )

        # The legacy module-owned slot
        # (``settings.modules.<owner>.ai_default_connection_id``) is one id for all of a
        # module's purposes, and :func:`binding_from_settings` still falls back to it.
        # The first write here therefore carries the slot across: every sibling purpose
        # without a binding gets its id under its own key, and the slot is dropped, so a
        # clear really clears and no sibling loses its connection.
        module_settings = (settings.get('modules') or {}).get(spec.owner_module)
        defaults = settings.setdefault('ai', {}).setdefault('defaults', {})
        if isinstance(module_settings, dict) and module_settings.get(
            'ai_default_connection_id'
        ):
            legacy_slot = module_settings['ai_default_connection_id']
            for other in all_purposes():
                if other.owner_module != spec.owner_module or other.key == purpose_key:
                    continue
                if not defaults.get(other.key):
                    defaults[other.key] = str(legacy_slot)
            module_settings.pop('ai_default_connection_id', None)
        if connection_id is None:
            defaults.pop(purpose_key, None)
        else:
            defaults[purpose_key] = str(connection_id)

        await _persist_org_settings(db, org_id, settings)

        if bound_before != connection_id:
            from app.core.contracts import AuditAction, AuditTargetType
            from app.services._org_reads import get_by_id_async
            from app.services.audit_service import log_action_async

            org = await get_by_id_async(db, org_id)
            # The journal keeps each connection's name as it was at the change.
            before_name = await self._connection_name(db, org_id, bound_before)
            after_name = await self._connection_name(db, org_id, connection_id)
            await log_action_async(
                db,
                organization_id=org_id,
                user_id=user.id if user else None,
                action=AuditAction.UPDATE,
                target_type=AuditTargetType.ORGANIZATION,
                target_id=org_id,
                snapshot={
                    'name': org.name if org else None,
                    'purpose': purpose_key,
                    # A label key, so the reader prints the purpose in the reader's
                    # language.
                    'purpose_label_key': spec.label_key,
                    'before': {
                        'connection_id': str(bound_before) if bound_before else None,
                        'connection_name': before_name,
                    },
                    'after': {
                        'connection_id': str(connection_id) if connection_id else None,
                        'connection_name': after_name,
                    },
                },
                # A migration or a job has no account: name the system as the actor.
                meta_data=None if user else {'actor': {'type': 'system'}},
            )

    async def _connection_name(
        self, db: AsyncSession, org_id: uuid.UUID, conn_id: uuid.UUID | None
    ) -> str | None:
        if conn_id is None:
            return None
        schema = await self._service.get_for_org(db, org_id, conn_id)
        return schema.name if schema else None


# ----------------------------------------------------------------------
# Mapping helpers — convert AiConnectionSchema to AiConnectionDTO.
# ----------------------------------------------------------------------


def _get_service() -> AiConnectionService:
    """Lazy import to avoid module-level dependency on the service."""
    from app.services.ai_connection_service import AiConnectionService

    return AiConnectionService()


def _schema_to_dto(schema: Any) -> AiConnectionDTO:
    """Map an AiConnectionSchema (service output) to AiConnectionDTO."""
    return AiConnectionDTO(
        id=schema.id,
        name=schema.name,
        provider=str(schema.provider),
        api_key=schema.api_key,
        api_base_url=schema.api_base_url,
        model_name=schema.model_name,
        temperature=schema.temperature,
        max_tokens=schema.max_tokens,
        top_p=schema.top_p,
        capabilities=[str(c) for c in schema.capabilities],
        capability_checks={
            capability: check.model_dump(mode='json')
            for capability, check in (schema.capability_checks or {}).items()
        },
        created_at=schema.created_at,
        updated_at=schema.updated_at,
    )


# ----------------------------------------------------------------------
# Settings helpers — minimal CoreAPI logic that doesn't fit the service.
# ----------------------------------------------------------------------


async def _get_settings_async(
    db: AsyncSession, org_id: uuid.UUID
) -> dict[str, Any] | None:
    from app.core.public_api import core_api

    return await core_api.organizations.get_settings_async(db, org_id)


async def _get_settings_for_write_async(
    db: AsyncSession, org_id: uuid.UUID
) -> dict[str, Any] | None:
    """The settings as stored, secrets still sealed, locked until commit."""
    from app.services._org_reads import get_for_settings_write_async

    org = await get_for_settings_write_async(db, org_id)
    return org.settings if org else None


async def _persist_org_settings(
    db: AsyncSession,
    org_id: uuid.UUID,
    settings: dict[str, Any],
) -> None:
    from app.services._org_reads import get_by_id_async
    from app.services.crypto_service import merge_incoming_settings

    org = await get_by_id_async(db, org_id)
    if org is None:
        raise ServiceRejectionError('organization_not_found')
    org.settings = merge_incoming_settings(settings, org.settings or {})
    await db.flush()
