from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import build_module_context
from app.core.contracts import UserContextDTO
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import ConflictRejectionError, ServiceRejectionError
from app.core.interceptors import interceptor_pipeline
from app.core.logging import get_logger
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.category import Category
from app.schemas.category import CategoryCreate, CategoryUpdate
from app.services.audit_service import audit_key, audit_value, log_action_async

from ._category_reads import _merge_field_definitions

logger = get_logger(__name__)


def _org_id(user: UserContextDTO) -> UUID:
    """The caller's organization; every write path has refused to run without one."""
    assert user.organization_id is not None
    return user.organization_id


async def _get_or_create_fork(
    db: AsyncSession,
    category: Category,
    org_id: UUID | None,
    *,
    is_active: bool,
    deactivate_existing: bool = False,
) -> Category:
    """Return the org's fork of a system category, creating it if missing.

    A new fork copies the full visual identity and takes *is_active*;
    ``deactivate_existing`` switches off one that already exists.
    """
    # A NULL code cannot be matched (several system categories may lack one), and
    # the category must not match itself.
    result = await db.scalars(
        select(Category).where(
            Category.code == category.code,
            Category.code.is_not(None),
            Category.organization_id == org_id,
            Category.id != category.id,
        )
    )
    existing = result.first()
    if existing:
        if deactivate_existing:
            existing.is_active = False
        return existing
    new_cat = Category(
        name=category.name,
        code=category.code,
        organization_id=org_id,
        context_tag=category.context_tag,
        group_label=category.group_label,
        icon=category.icon,
        emoji=category.emoji,
        color=category.color,
        sort_order=category.sort_order,
        meta_data=category.meta_data,
        field_definitions=category.field_definitions,
        is_active=is_active,
    )
    db.add(new_cat)
    return new_cat


def _category_snapshot(category: Category) -> dict[str, object]:
    """A category as the journal records it whole: created, or gone for good."""
    return {
        'name': category.name,
        'code': category.code,
        'icon': category.icon,
        'emoji': category.emoji,
        'color': category.color,
        'group_label': category.group_label,
        'context_tag': category.context_tag,
        'field_definitions': category.field_definitions,
    }


async def create_category(
    db: AsyncSession, category_in: CategoryCreate, user: UserContextDTO
) -> Category:
    """Create a new category after running interceptors."""
    category_data = category_in.model_dump(exclude_unset=True)

    # is_system is granted by module declarations and seed profiles, never by
    # clients; the update merge strips it too.
    if category_data.get('field_definitions'):
        category_data['field_definitions'] = [
            {k: v for k, v in fd.items() if k != 'is_system'}
            for fd in category_data['field_definitions']
        ]

    context = build_module_context(db, user.organization_id, user)

    # Run before-create interceptors
    category_data = await interceptor_pipeline.run_before_category_create(
        category_data, context
    )

    # Check if category with this name already exists for this org (or global)
    result = await db.scalars(
        select(Category).where(
            Category.name == category_data['name'],
            (Category.organization_id == user.organization_id)
            | (Category.organization_id.is_(None)),
        )
    )
    existing = result.first()

    if existing:
        raise ConflictRejectionError('category_name_taken')

    # Remove fields not in model
    model_columns = Category.__table__.columns.keys()
    final_data = {k: v for k, v in category_data.items() if k in model_columns}

    category = Category(**final_data)
    category.organization_id = user.organization_id

    db.add(category)
    # The id is assigned by the database; flush before the journal names it.
    await db.flush()
    await log_action_async(
        db,
        organization_id=_org_id(user),
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.CATEGORY,
        target_id=category.id,
        snapshot=_category_snapshot(category),
    )
    await db.flush()
    await db.refresh(category)
    await event_bus.emit_transactional(
        db,
        SystemEvent.CATEGORY_CREATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'category_id': str(category.id),
            }
        ),
    )
    await interceptor_pipeline.run_after_category_create(
        category.id, category_data, context
    )
    return category


# Schema and model behind this module's journal keys: the update path's `before`
# comes from the payload. backend/scripts/export_audit_snapshot_keys.py reads it;
# another writer of this shape declares its own pair.
AUDIT_PAYLOAD_SCHEMA = ('CategoryUpdate', 'Category')


async def update_category(
    db: AsyncSession,
    category: Category,
    category_in: CategoryUpdate,
    user: UserContextDTO,
) -> Category:
    """Update category after running interceptors and handling forking."""
    update_data = category_in.model_dump(exclude_unset=True)

    context = build_module_context(db, user.organization_id, user)

    # Run before-update interceptors
    update_data = await interceptor_pipeline.run_before_category_update(
        category.id, update_data, context
    )

    # Read before the fork below, so the diff shows what the reader changed.
    audited_fields = [f for f in update_data if hasattr(category, f)]
    before = {f: getattr(category, f) for f in audited_fields}

    # If it's a system category, fork it for the organization
    if category.organization_id is None:
        category = await _get_or_create_fork(
            db, category, user.organization_id, is_active=category.is_active
        )

    for field, value in update_data.items():
        if field == 'field_definitions':
            # A system field is shown under the translated catalog label (see
            # _merge_field_definitions), so a rename is refused. Only a differing
            # label is one; an absent or `null` label leaves the stored name.
            existing_by_key = {f['key']: f for f in (category.field_definitions or [])}
            for incoming in value or []:
                prior = existing_by_key.get(incoming.get('key'))
                if (
                    prior
                    and prior.get('is_system')
                    and incoming.get('label') is not None
                    and incoming.get('label') != prior.get('label')
                ):
                    # The message names the stored label, not the key, which no
                    # screen shows; the backend has no per-locale field labels.
                    # The key is the backstop for a definition without a label.
                    raise ServiceRejectionError(
                        'category_system_field_label_locked',
                        field=prior.get('label') or prior.get('key'),
                    )
            setattr(
                category,
                field,
                _merge_field_definitions(category.field_definitions, value),
            )
        elif hasattr(category, field):
            setattr(category, field, value)
    await db.flush()
    await db.refresh(category)

    after = {f: getattr(category, f) for f in audited_fields}
    # audit_key compares numbers: `1` against a stored `1.000` is no change.
    changed = {f for f in audited_fields if audit_key(before[f]) != audit_key(after[f])}
    if changed:
        await log_action_async(
            db,
            organization_id=_org_id(user),
            user_id=user.id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.CATEGORY,
            target_id=category.id,
            snapshot={
                'name': category.name,
                'before': {f: audit_value(before[f]) for f in changed},
                'after': {f: audit_value(after[f]) for f in changed},
            },
        )
    await event_bus.emit_transactional(
        db,
        SystemEvent.CATEGORY_UPDATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'category_id': str(category.id),
            }
        ),
    )
    await interceptor_pipeline.run_after_category_update(
        category.id, update_data, context
    )
    return category


async def rename_category_group(
    db: AsyncSession,
    *,
    organization_id: UUID,
    user: UserContextDTO,
    current_name: str,
    new_name: str | None,
    category_ids: list[UUID] | None = None,
) -> list[UUID]:
    """Give every category of a group another group label, or none.

    A group is only a label on its categories. Each goes through
    :func:`update_category`, so a shared catalogue category forks instead of being
    renamed for every organization.

    ``category_ids`` selects by id instead of current label, to put a removed
    group back; pass the ids this returned. Returns the changed ids.
    """
    from ._category_reads import get_categories_async

    categories = [
        category
        for category in await get_categories_async(
            db, organization_id, include_inactive=True
        )
        if (
            category.id in category_ids
            if category_ids is not None
            else category.group_label == current_name
        )
    ]
    changed: list[UUID] = []
    for category in categories:
        updated = await update_category(
            db, category, CategoryUpdate(group_label=new_name), user
        )
        changed.append(updated.id)
    logger.info(
        'Category group renamed: %r -> %r org=%s categories=%d',
        current_name,
        new_name,
        organization_id,
        len(categories),
    )
    return changed


async def delete_category(
    db: AsyncSession, category: Category, user: UserContextDTO
) -> None:
    """Delete category after running interceptors and handling system categories."""
    from sqlalchemy import func

    from app.models.item import Item

    context = build_module_context(db, user.organization_id, user)

    # Run before-delete interceptors
    await interceptor_pipeline.run_before_category_delete(category.id, context)

    if category.organization_id is None:
        fork = await _get_or_create_fork(
            db,
            category,
            user.organization_id,
            is_active=False,
            deactivate_existing=True,
        )
        # The fork may have been created here; flush so its id exists for
        # the journal entry below.
        await db.flush()
        await log_action_async(
            db,
            organization_id=_org_id(user),
            user_id=user.id,
            # Only this organization's fork is deactivated; the shared row stays.
            action=AuditAction.SOFT_DELETE,
            target_type=AuditTargetType.CATEGORY,
            target_id=fork.id,
            snapshot={'name': category.name},
        )
        await db.flush()
        category_id = fork.id

        await event_bus.emit_transactional(
            db,
            SystemEvent.CATEGORY_DELETED,
            TenantEventPayload.model_validate(
                {
                    'organization_id': str(user.organization_id),
                    'category_id': str(category_id),
                }
            ),
        )
        return

    # Check if items are using this category
    count_result = await db.scalars(
        select(func.count(Item.id)).where(Item.category_id == category.id)
    )
    items_count = count_result.first() or 0
    if items_count > 0:
        raise ServiceRejectionError(
            'category_delete_blocked_by_items', count=items_count
        )

    category_id = category.id
    # Permanent, so this entry, written first, is the only copy of the category's
    # configuration.
    await log_action_async(
        db,
        organization_id=_org_id(user),
        user_id=user.id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.CATEGORY,
        target_id=category_id,
        snapshot=_category_snapshot(category),
    )
    await db.delete(category)
    await db.flush()
    await event_bus.emit_transactional(
        db,
        SystemEvent.CATEGORY_DELETED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'category_id': str(category_id),
            }
        ),
    )
    await interceptor_pipeline.run_after_category_delete(category_id, context)
