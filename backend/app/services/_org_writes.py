import secrets
import string
from typing import Any
from uuid import UUID

from pydantic import ValidationError as PydanticValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.contracts import AuditAction, AuditTargetType
from app.core.currencies import default_currency_for
from app.core.exceptions import (
    EntityNotFoundError,
    FieldRejectionError,
    ServiceRejectionError,
)
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger
from app.i18n._validation import translate_validation_error
from app.models.organization import Organization
from app.models.user import User
from app.schemas._smtp import SmtpConfig
from app.schemas.organization import (
    OrganizationAddress,
    OrganizationCreate,
    OrganizationUpdate,
)
from app.services._org_reads import get_by_id_async, get_for_settings_write_async
from app.services.audit_service import log_action_async
from app.services.crypto_service import (
    laid_over,
    mask_settings,
    merge_incoming_settings,
)

logger = get_logger(__name__)

#: The port of a mail server saved without one, which the settings form shows.
_DEFAULT_SMTP_PORT = 587


def generate_short_id(length: int = 6) -> str:
    """Generate a random ``ORG-XXXXXX`` short id for an organization."""
    chars = string.ascii_uppercase + string.digits
    return 'ORG-' + ''.join(secrets.choice(chars) for _ in range(length))


async def seed_new_organization_async(
    db: AsyncSession, organization_id: UUID, user_id: UUID
) -> None:
    """Give a new organization its storage types and virtual places.

    Types are tenant-owned, and the virtual places stand on SYSTEM. Those places
    are made up front: emptying a record locks its place's group with the
    shelf's, and two operations creating one at once would collide on its name.
    """
    from app.seed_profiles.base import seed_neutral_storage_types
    from app.services.storage._defaults import ensure_virtual_locations_async

    await db.run_sync(
        lambda session: seed_neutral_storage_types(
            session, organization_id=organization_id, commit=False
        )
    )
    await ensure_virtual_locations_async(db, str(organization_id), str(user_id))


async def create_organization(
    db: AsyncSession, org_in: OrganizationCreate, creator: User
) -> Organization:
    from app.services.auth_service import default_organization_name

    org_name = org_in.name or default_organization_name(
        creator.full_name, creator.preferred_language
    )
    organization = Organization(
        name=org_name,
        currency=org_in.currency
        or default_currency_for(
            language=creator.preferred_language,
            country=org_in.country,
        ),
        country=org_in.country,
        settings=org_in.settings or {},
        short_id=generate_short_id(),
        created_by=creator.id,
    )
    db.add(organization)
    await db.flush()
    creator.organization_id = organization.id
    creator.role = 'admin'
    await seed_new_organization_async(db, organization.id, creator.id)
    # Founding a tenant is an access act; the entry shares the row's transaction.
    await log_action_async(
        db,
        organization_id=organization.id,
        user_id=creator.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.ORGANIZATION,
        target_id=organization.id,
        snapshot={
            'name': organization.name,
            'short_id': organization.short_id,
            'currency': organization.currency,
        },
    )
    await db.flush()
    await db.refresh(organization)
    return organization


#: The legacy home of an AI purpose binding, read as a fallback by
#: ``app.core.llm.registry.binding_from_settings``.
_LEGACY_BINDING_SLOT = 'ai_default_connection_id'


def _keep_the_ai_bindings(
    incoming: dict[str, Any], stored: dict[str, Any] | None
) -> dict[str, Any]:
    """*incoming* with the AI purpose bindings put back as *stored* has them.

    This route writes any settings key under ``admin:access``, but the
    bindings belong to ``PUT /ai-connections/bindings`` (``org:settings:write``),
    and a stale save must not roll one back. Both their homes are restored:
    ``ai`` and the legacy ``modules.<owner>.ai_default_connection_id``.
    """
    stored = stored or {}
    result = {**incoming}
    if 'ai' in stored:
        result['ai'] = stored['ai']
    else:
        result.pop('ai', None)

    stored_slots = {
        name: block[_LEGACY_BINDING_SLOT]
        for name, block in (stored.get('modules') or {}).items()
        if isinstance(block, dict) and block.get(_LEGACY_BINDING_SLOT)
    }
    modules_in = result.get('modules')
    if not isinstance(modules_in, dict):
        modules_in = {}
    if not modules_in and not stored_slots:
        return result
    modules = {
        name: (
            {k: v for k, v in block.items() if k != _LEGACY_BINDING_SLOT}
            if isinstance(block, dict)
            else block
        )
        for name, block in modules_in.items()
    }
    for name, slot in stored_slots.items():
        block = modules.get(name)
        modules[name] = {
            **(block if isinstance(block, dict) else {}),
            _LEGACY_BINDING_SLOT: slot,
        }
    result['modules'] = modules
    return result


async def apply_organization_update(
    db: AsyncSession, organization: Organization, org_in: OrganizationUpdate
) -> Organization:
    """Write the submitted fields onto *organization* and flush; no commit."""
    update_data = org_in.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        if field == 'settings' and value is not None:
            value = merge_incoming_settings(value, organization.settings)
            value = _keep_the_ai_bindings(value, organization.settings)
        if field == 'address' and value is not None:
            # Line by line: a line the write does not name stays as stored
            value = {**(organization.address or {}), **value}
        if hasattr(organization, field):
            setattr(organization, field, value)
    await db.flush()
    return organization


def refuse_smtp_settings_in_demo(settings_blob: dict[str, Any] | None) -> None:
    """Refuse organization-level SMTP settings on the public demo.

    The demo publishes its admin login, so a saved host would be dialled by the
    demo server at a stranger's request, escaping the Mailpit capture. The send
    path ignores stored settings too (``email_service._resolve_smtp_config``).
    """
    if not settings.INVENTARI_DEMO or not settings_blob:
        return
    if 'smtp' in settings_blob:
        raise ServiceRejectionError('demo_smtp_settings_locked')


def changed_fields(
    before: dict[str, Any], after: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    """Top-level keys whose value differs, as ``{'before': …, 'after': …}``.

    Both sides arrive masked, so no secret is recorded.
    """
    keys = set(before) | set(after)
    changed = {k for k in keys if before.get(k) != after.get(k)}
    return {
        'before': {k: before.get(k) for k in sorted(changed)},
        'after': {k: after.get(k) for k in sorted(changed)},
    }


def _address_line(address: dict[str, Any] | None) -> str | None:
    """The address as one line, ``None`` when empty; the journal would show an
    object as raw JSON."""
    lines = (address or {}).get
    parts = [
        str(lines(k)).strip() for k in OrganizationAddress.model_fields if lines(k)
    ]
    return ', '.join(p for p in parts if p) or None


def _audited_view(organization: Organization) -> dict[str, Any]:
    # Printed documents state these, so a change to them is journalled too.
    return {
        'name': organization.name,
        'currency': organization.currency,
        'tax_id': organization.tax_id,
        'country': organization.country,
        'address': _address_line(organization.address),
        **mask_settings(organization.settings or {}),
    }


def _checked_mail_server(stored: object, sent: object) -> dict[str, object]:
    """The mail server fields to write, once what they make of *stored* is valid."""
    # The stored password is sealed text, which the length rule is not about
    known = (
        {k: v for k, v in stored.items() if k != 'password'}
        if isinstance(stored, dict)
        else {}
    )
    block: object = laid_over(known, sent) if isinstance(sent, dict) else sent
    changes: dict[str, object] = dict(sent) if isinstance(sent, dict) else {}
    if isinstance(block, dict) and 'port' not in block:
        block['port'] = changes['port'] = _DEFAULT_SMTP_PORT
    try:
        SmtpConfig.model_validate(block)
    except PydanticValidationError as exc:
        refused = exc.errors()[0]
        raise FieldRejectionError(
            'smtp_config_invalid',
            field=str(refused['loc'][0]) if refused['loc'] else 'smtp',
            reason=translate_validation_error(dict(refused)),
        ) from exc
    return changes


async def update_organization_audited(
    db: AsyncSession,
    organization_id: UUID,
    org_in: OrganizationUpdate,
    *,
    actor_user_id: UUID,
) -> Organization:
    """Edit the organization's settings and journal what changed.

    SMTP is validated on save too, or a bad port or sender would persist. The row
    and the journal entry share the caller's transaction.
    """
    refuse_smtp_settings_in_demo(org_in.settings)
    organization = await get_for_settings_write_async(db, organization_id)
    if not organization:
        raise EntityNotFoundError('organization')

    # A null ``smtp`` removes the block: there is nothing to validate
    if org_in.settings and org_in.settings.get('smtp') is not None:
        smtp = _checked_mail_server(
            (organization.settings or {}).get('smtp'), org_in.settings['smtp']
        )
        org_in = org_in.model_copy(
            update={'settings': {**org_in.settings, 'smtp': smtp}}
        )

    before = _audited_view(organization)
    await apply_organization_update(db, organization, org_in)
    changed = changed_fields(before, _audited_view(organization))
    if changed['after']:
        await log_action_async(
            db,
            organization_id=organization.id,
            user_id=actor_user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.ORGANIZATION,
            target_id=organization.id,
            snapshot={'name': organization.name, **changed},
        )
    return organization


async def set_organization_logo(
    db: AsyncSession,
    organization_id: UUID,
    path: str | None,
    *,
    actor_user_id: UUID,
) -> None:
    """Point the organization at the logo stored at *path* (``None`` removes it).

    Column and journal entry ride the caller's transaction; the superseded file is
    deleted last. The column holds the absolute storage path, hence the storage
    service rather than the module-facing facade.
    """
    organization = await get_by_id_async(db, organization_id)
    if not organization:
        raise EntityNotFoundError('organization')

    previous = organization.logo_url
    organization.logo_url = path
    await db.flush()
    await log_action_async(
        db,
        organization_id=organization.id,
        user_id=actor_user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ORGANIZATION,
        target_id=organization.id,
        snapshot={'logo': 'uploaded' if path else 'removed'},
    )
    # Drop a previous file at another path (e.g. a new extension).
    if previous and previous != path:
        await FileStorageService().delete(previous)


async def create_default_locations(
    db: AsyncSession,
    organization_id: UUID,
    user_id: UUID,
) -> list[Any]:
    from app.services.storage._defaults import (
        create_default_storage_locations_async,
    )

    locations = await create_default_storage_locations_async(
        db, str(organization_id), str(user_id)
    )
    # One entry per location, in the same transaction as the rows.
    for location in locations:
        await log_action_async(
            db,
            organization_id=organization_id,
            user_id=user_id,
            action=AuditAction.CREATE,
            target_type=AuditTargetType.STORAGE,
            target_id=location.id,
            snapshot={'name': location.name, 'usage': location.usage},
        )
    await db.flush()
    return locations
