"""Assistant accounts: the identity an AI agent or an automation acts under.

An assistant is a member of one organization with a name, a level or custom
role, and API keys — no e-mail, no password, no session. Its ceiling is
``ASSISTANT_ALLOWED_PERMISSIONS``; ``permissions_service`` enforces it where a
level or role is given and where effective permissions are computed. Services
here flush; the caller commits.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ASSISTANT_ALLOWED_PERMISSIONS,
    AssistantDTO,
    AuditAction,
    AuditTargetType,
)
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.utils import pick_by_lang
from app.i18n._types import MAINTAINED_LANGUAGES
from app.models.user import (
    ASSISTANT_EMAIL_DOMAIN,
    UNUSABLE_HASH,
    User,
)
from app.services.audit_service import log_action_async
from app.services.permissions_service import (
    assign_role_async,
    org_role_map_async,
    refuse_beyond_assistant_level,
)


def _mark(language: str) -> str:
    """The mark an assistant's name carries, in one language."""
    word = pick_by_lang(
        language,
        en='assistant',
        pl='asystent',
        de='Assistent',
        fr='assistant',
        es='asistente',
        pt='assistente',
    )
    return f' ({word})'


def marked_name(name: str, language: str) -> str:
    """The name the account is stored under.

    The mark is part of the name, so every place that names who did something
    — a history row, a printed document, the journal, an export — says it was
    an assistant without knowing there is such a thing.
    """
    bare = name.strip()
    if not bare:
        raise ServiceRejectionError('assistant_name_required')
    return f'{bare}{_mark(language)}'


def bare_name(full_name: str) -> str:
    """The stored name without its mark, as an administrator typed it."""
    for language in MAINTAINED_LANGUAGES:
        if full_name.endswith(_mark(language)):
            return full_name.removesuffix(_mark(language))
    return full_name


async def _to_dtos(
    db: AsyncSession, organization_id: uuid.UUID, users: list[User]
) -> list[AssistantDTO]:
    roles = await org_role_map_async(
        db, organization_id=organization_id, user_ids=[u.id for u in users]
    )
    dtos = []
    for user in users:
        role = roles.get(user.id)
        ignored = (
            sorted(set(role.permissions or []) - ASSISTANT_ALLOWED_PERMISSIONS)
            if role
            else []
        )
        dtos.append(
            AssistantDTO(
                id=user.id,
                name=bare_name(user.full_name or ''),
                display_name=user.full_name or '',
                is_active=user.is_active,
                role=user.role,
                role_id=role.id if role else None,
                role_name=role.name if role else None,
                ignored_permissions=ignored,
                created_at=user.created_at,
            )
        )
    return dtos


async def _assistant_or_404(
    db: AsyncSession, organization_id: uuid.UUID, assistant_id: uuid.UUID
) -> User:
    """The assistant of this organization; a person's id is no assistant."""
    user = await db.scalar(
        select(User)
        .where(
            User.id == assistant_id,
            User.organization_id == organization_id,
            User.is_assistant.is_(True),
        )
        .with_for_update()
    )
    if user is None:
        raise EntityNotFoundError('assistant')
    return user


async def get_assistant_async(
    db: AsyncSession, organization_id: uuid.UUID, assistant_id: uuid.UUID
) -> AssistantDTO:
    user = await _assistant_or_404(db, organization_id, assistant_id)
    return (await _to_dtos(db, organization_id, [user]))[0]


async def list_assistants_async(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[AssistantDTO]:
    """Every assistant of the organization, by name, switched-off ones too."""
    users = list(
        (
            await db.scalars(
                select(User)
                .where(
                    User.organization_id == organization_id,
                    User.is_assistant.is_(True),
                )
                .order_by(User.full_name, User.id)
            )
        ).all()
    )
    return await _to_dtos(db, organization_id, users)


async def create_assistant_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    *,
    actor_user_id: uuid.UUID,
    name: str,
    role: str | None,
    role_id: uuid.UUID | None,
    language: str,
) -> AssistantDTO:
    """Add an assistant holding a built-in level or a custom role."""
    if (role is None) == (role_id is None):
        raise ServiceRejectionError('member_role_exactly_one')
    if role is not None:
        refuse_beyond_assistant_level(role)

    user = User(
        id=uuid.uuid4(),
        email=f'assistant-{uuid.uuid4().hex}@{ASSISTANT_EMAIL_DOMAIN}',
        hashed_password=UNUSABLE_HASH,
        full_name=marked_name(name, language),
        # With a custom role the role row is the whole answer; the level
        # underneath is the narrowest there is.
        role=role or 'viewer',
        is_active=True,
        is_assistant=True,
        organization_id=organization_id,
        preferred_language=language,
    )
    db.add(user)
    await db.flush()
    if role_id is not None:
        await assign_role_async(
            db,
            organization_id=organization_id,
            user_id=user.id,
            role_id=role_id,
            actor_user_id=actor_user_id,
        )
    dto = (await _to_dtos(db, organization_id, [user]))[0]
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=actor_user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=user.id,
        snapshot={'name': dto.display_name, 'role': dto.role_name or dto.role},
    )
    return dto


async def update_assistant_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    assistant_id: uuid.UUID,
    *,
    actor_user_id: uuid.UUID,
    name: str | None,
    is_active: bool | None,
    language: str,
) -> AssistantDTO:
    """Rename an assistant, or switch it off and on.

    Switched off, its keys are refused on their next request: they are kept,
    so what it did stays named and switching it on restores them.
    """
    user = await _assistant_or_404(db, organization_id, assistant_id)
    before: dict[str, object] = {}
    after: dict[str, object] = {}
    if name is not None and name.strip() != bare_name(user.full_name or ''):
        before['name'] = user.full_name
        user.full_name = marked_name(name, language)
        after['name'] = user.full_name
    if is_active is not None and is_active != user.is_active:
        before['is_active'] = user.is_active
        user.is_active = is_active
        after['is_active'] = is_active
    if after:
        await db.flush()
        await log_action_async(
            db,
            organization_id=organization_id,
            user_id=actor_user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.ORG_MEMBER,
            target_id=user.id,
            snapshot={'name': user.full_name, 'before': before, 'after': after},
        )
    return (await _to_dtos(db, organization_id, [user]))[0]


async def switch_off_stranded_assistants_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    *,
    departing_user_id: uuid.UUID,
    actor_user_id: uuid.UUID | None,
) -> None:
    """Switch off the assistants when the organization's last person goes.

    Nobody would be left to reach them, and their keys would go on working.
    """
    others = await db.scalar(
        select(func.count())
        .select_from(User)
        .where(
            User.organization_id == organization_id,
            User.id != departing_user_id,
            User.is_assistant.is_(False),
            User.is_active.is_(True),
        )
    )
    if others:
        return
    assistants = await db.scalars(
        select(User)
        .where(
            User.organization_id == organization_id,
            User.is_assistant.is_(True),
            User.is_active.is_(True),
        )
        .with_for_update()
    )
    for assistant in assistants.all():
        assistant.is_active = False
        await db.flush()
        await log_action_async(
            db,
            organization_id=organization_id,
            user_id=actor_user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.ORG_MEMBER,
            target_id=assistant.id,
            snapshot={
                'name': assistant.full_name,
                'before': {'is_active': True},
                'after': {'is_active': False},
            },
        )
