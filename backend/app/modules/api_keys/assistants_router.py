"""Assistant accounts and their keys.

An administrator's screen: the account itself lives in Core (``core_api.users``),
this router adds it together with its first key and issues the later ones. A
key is issued here for an assistant only — an id that is not one of this
organization's assistants answers 404, so nobody gets to act under a
colleague's name.
"""

from collections.abc import Sequence
from datetime import datetime
from typing import cast
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ASSISTANT_ALLOWED_PERMISSIONS,
    ASSISTANT_LEVELS,
    AssistantDTO,
    AuditAction,
    AuditTargetType,
    SystemPermission,
    UserContextDTO,
)
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import map_service_errors
from app.core.module_sdk import PaginatedResponse
from app.core.public_api import core_api
from app.i18n.service import get_current_lang
from app.modules.api_keys import schemas
from app.modules.api_keys.api_key_service import (
    create_api_key_async,
    list_keys_of_async,
    revoke_assistant_key_async,
)
from app.modules.api_keys.models import ApiKey

# Administrators only, on top of the right the whole keys router asks for: an
# account is added here, which settings alone do not allow.
router = APIRouter(dependencies=[require_permission(SystemPermission.ADMIN_ACCESS)])


async def key_responses_async(
    db: AsyncSession, org_id: UUID, keys: Sequence[ApiKey]
) -> list[schemas.ApiKeyResponse]:
    """Listed keys, an assistant's one with what the assistant may do now."""
    held = await core_api.roles.permissions_for_users_async(
        db,
        organization_id=org_id,
        user_ids=[k.user.id for k in keys if k.user.is_assistant],
    )
    return [schemas.ApiKeyResponse.from_orm_with_email(k, held) for k in keys]


async def _responses_async(
    db: AsyncSession, org_id: UUID, assistants: Sequence[AssistantDTO]
) -> list[schemas.AssistantResponse]:
    keys = await list_keys_of_async(db, org_id, [a.id for a in assistants])
    views = await key_responses_async(db, org_id, keys)
    by_owner: dict[UUID, list[schemas.ApiKeyResponse]] = {}
    for key, view in zip(keys, views, strict=True):
        by_owner.setdefault(key.user.id, []).append(view)
    return [
        schemas.AssistantResponse(**a.model_dump(), keys=by_owner.get(a.id, []))
        for a in assistants
    ]


async def _issue_async(
    db: AsyncSession,
    org_id: UUID,
    actor: UserContextDTO,
    assistant: AssistantDTO,
    *,
    name: str,
    expires_at: datetime | None,
) -> schemas.ApiKeyCreatedResponse:
    """A new key of *assistant*, journalled under the administrator."""
    api_key, raw_key = await create_api_key_async(
        db=db,
        organization_id=org_id,
        user_id=assistant.id,
        name=name,
        # No list of its own: the key may do what the assistant may do.
        permissions=[],
        expires_at=expires_at,
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=actor.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.API_KEY,
        target_id=cast(UUID, api_key.id),
        snapshot={
            'name': api_key.name,
            'key_prefix': api_key.key_prefix,
            'assistant': assistant.display_name,
        },
    )
    return schemas.ApiKeyCreatedResponse.model_validate(
        {
            'id': api_key.id,
            'name': api_key.name,
            'key_prefix': api_key.key_prefix,
            'raw_key': raw_key,
            'expires_at': api_key.expires_at,
            'created_at': api_key.created_at,
            'permissions': [],
            'scopes': [],
        }
    )


@router.get('', response_model=PaginatedResponse[schemas.AssistantResponse])
async def list_assistants(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    org_id: UUID = Depends(require_org),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PaginatedResponse[schemas.AssistantResponse]:
    assistants = await core_api.users.list_assistants_async(db, org_id)
    page = await _responses_async(db, org_id, assistants[offset : offset + limit])
    return PaginatedResponse.from_slice(page, offset, limit, len(assistants))


@router.get('/choices', response_model=schemas.AssistantChoices)
async def assistant_choices(
    org_id: UUID = Depends(require_org),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> schemas.AssistantChoices:
    """What an assistant may be given, so a screen offers nothing else."""
    roles = await core_api.roles.list_for_org_async(db, org_id)
    return schemas.AssistantChoices(
        levels=list(ASSISTANT_LEVELS),
        roles=[
            schemas.AssistantRoleChoice(id=role.id, name=role.name)
            for role in roles
            if role.id is not None
            and not role.is_system
            and set(role.permissions) <= ASSISTANT_ALLOWED_PERMISSIONS
        ],
    )


@router.post('', response_model=schemas.AssistantCreatedResponse, status_code=201)
@map_service_errors
async def create_assistant(
    payload: schemas.AssistantCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    org_id: UUID = Depends(require_org),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> schemas.AssistantCreatedResponse:
    """Add an assistant and its first key in one step."""
    assistant = await core_api.users.create_assistant_async(
        db,
        org_id,
        user=current_user,
        name=payload.name,
        role=payload.role,
        role_id=payload.role_id,
        language=get_current_lang(),
    )
    key = await _issue_async(
        db,
        org_id,
        current_user,
        assistant,
        name=assistant.name,
        expires_at=payload.expires_at,
    )
    view = (await _responses_async(db, org_id, [assistant]))[0]
    return schemas.AssistantCreatedResponse(assistant=view, key=key)


@router.patch('/{assistant_id}', response_model=schemas.AssistantResponse)
@map_service_errors
async def update_assistant(
    assistant_id: UUID,
    payload: schemas.AssistantUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    org_id: UUID = Depends(require_org),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> schemas.AssistantResponse:
    """Rename an assistant, or switch it off and on."""
    assistant = await core_api.users.update_assistant_async(
        db,
        org_id,
        assistant_id,
        user=current_user,
        name=payload.name,
        is_active=payload.is_active,
        language=get_current_lang(),
    )
    return (await _responses_async(db, org_id, [assistant]))[0]


@router.post(
    '/{assistant_id}/keys',
    response_model=schemas.ApiKeyCreatedResponse,
    status_code=201,
)
@map_service_errors
async def create_assistant_key(
    assistant_id: UUID,
    payload: schemas.AssistantKeyCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    org_id: UUID = Depends(require_org),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> schemas.ApiKeyCreatedResponse:
    """A further key for an assistant, or the replacement of one of its keys."""
    assistant = await core_api.users.get_assistant_async(db, org_id, assistant_id)
    if payload.replaces is not None:
        old = await revoke_assistant_key_async(
            db, org_id, assistant.id, payload.replaces
        )
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=current_user.id,
            action=AuditAction.SOFT_DELETE,
            target_type=AuditTargetType.API_KEY,
            target_id=cast(UUID, old.id),
            snapshot={'name': old.name, 'key_prefix': old.key_prefix},
        )
    return await _issue_async(
        db,
        org_id,
        current_user,
        assistant,
        name=payload.name or assistant.name,
        expires_at=payload.expires_at,
    )
