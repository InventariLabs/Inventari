from typing import cast
from uuid import UUID

from sqlalchemy import and_, or_, select, true, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlalchemy.orm.attributes import flag_modified

from app.core.context import build_module_context
from app.core.contracts import UserContextDTO
from app.core.db_utils import (
    acquire_advisory_lock,
    constraint_name_of,
)
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import (
    CodedConflictError,
    ConflictRejectionError,
    EntityNotFoundError,
    FieldRejectionError,
    ServiceRejectionError,
)
from app.core.interceptors import interceptor_pipeline
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.label_pool import LabelPool
from app.models.partner import Partner
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.storage_type import StorageType
from app.schemas._common import keyed_by_column
from app.schemas.storage_location import (
    StorageArchiveRequest,
    StorageLocationCreate,
    StorageLocationUpdate,
)
from app.services.audit_service import audit_key, audit_value, log_action_async
from app.services.storage._codes import code_for_new_location_async
from app.services.storage._names import (
    check_name_unique_async as _check_name_unique,
)
from app.services.storage._names import (
    flush_under_the_name_rule as _flush_under_the_name_rule,
)
from app.services.storage._names import (
    name_rule_held_by_the_database as _name_rule_held_by_the_database,
)
from app.services.storage._queries import (
    is_descendant_async,
    item_counts_naming_locations_async,
    locations_holding_stock_async,
)
from app.services.storage._relocation import record_moved_location_async


def _org_id(user: UserContextDTO) -> UUID:
    """The caller's organization; every write path has already required one."""
    assert user.organization_id is not None
    return user.organization_id


async def _get_parent_in_org(
    db: AsyncSession, organization_id: UUID | None, parent_id: UUID
) -> StorageLocation:
    """Fetch the parent in the same organization or raise 404."""
    parent = await db.scalar(
        select(StorageLocation).where(
            StorageLocation.id == parent_id,
            StorageLocation.organization_id == organization_id,
        )
    )
    if parent is None:
        raise EntityNotFoundError('storage')
    return parent


async def _validate_parent_id(
    db: AsyncSession,
    organization_id: UUID | None,
    storage_id: UUID | None,
    parent_id: UUID | None,
) -> StorageLocation | None:
    """Validate a storage location's new parent and return it.

    Refused, in order: a parent outside the organization (404), the node
    itself (400), an archived parent, which would strand the child (400), a
    descendant of the node (409 STORAGE_CYCLE).
    """
    if parent_id is None:
        return None
    if storage_id is not None and parent_id == storage_id:
        raise ServiceRejectionError('storage_own_parent')
    parent = await _get_parent_in_org(db, organization_id, parent_id)
    if (parent.settings or {}).get('archived') is True:
        raise ServiceRejectionError('storage_parent_archived')
    if storage_id is not None and await is_descendant_async(
        db, parent.organization_id, storage_id, parent_id
    ):
        raise CodedConflictError('storage_would_cycle', code='STORAGE_CYCLE')
    return parent


async def _parent_name(
    db: AsyncSession, organization_id: UUID | None, parent_id: UUID | None
) -> str | None:
    """The parent's name for the journal, which keeps it as it was called then."""
    if parent_id is None:
        return None
    parent = await db.get(StorageLocation, parent_id)
    if parent is None or parent.organization_id != organization_id:
        return None
    return parent.name


async def _storage_type_name(
    db: AsyncSession, storage_type_id: UUID | None
) -> str | None:
    """The type's name for the journal, or ``None``.

    Not scoped to the organization: seeded system types carry none.
    """
    if storage_type_id is None:
        return None
    storage_type = await db.get(StorageType, storage_type_id)
    return storage_type.name if storage_type is not None else None


async def _partner_name(
    db: AsyncSession, organization_id: UUID, partner_id: UUID | None
) -> str | None:
    """The partner's name for the journal, or ``None``."""
    if partner_id is None:
        return None
    return cast(
        str | None,
        await db.scalar(
            select(Partner.name).where(
                Partner.id == partner_id, Partner.organization_id == organization_id
            )
        ),
    )


async def _assert_partner_available(
    db: AsyncSession, organization_id: UUID, partner_id: UUID
) -> None:
    """The partner a place is to stand at is one of this organization's."""
    if await _partner_name(db, organization_id, partner_id) is None:
        raise EntityNotFoundError('partner')


async def _assert_may_stand_at_partner(
    db: AsyncSession,
    storage: StorageLocation,
    organization_id: UUID,
    partner_id: UUID,
) -> None:
    """A place of the organization's own may name one of its partners.

    The virtual places count no stock, so a partner there would say nothing.
    """
    if storage.usage != LocationUsage.INTERNAL.value:
        raise FieldRejectionError('storage_partner_internal_only', field='partner_id')
    await _assert_partner_available(db, organization_id, partner_id)


async def _names_of_changed_links(
    db: AsyncSession,
    organization_id: UUID,
    changed: list[str],
    side: dict[str, object],
) -> dict[str, str | None]:
    """Names to journal beside the changed links, on one side of the change."""
    names: dict[str, str | None] = {}
    if 'parent_id' in changed:
        names['parent_name'] = await _parent_name(
            db, organization_id, cast(UUID | None, side['parent_id'])
        )
    if 'storage_type_id' in changed:
        names['storage_type_name'] = await _storage_type_name(
            db, cast(UUID | None, side['storage_type_id'])
        )
    if 'partner_id' in changed:
        names['partner_name'] = await _partner_name(
            db, organization_id, cast(UUID | None, side['partner_id'])
        )
    return names


async def _check_short_code_unique(
    db: AsyncSession,
    organization_id: UUID | None,
    short_code: str,
    exclude_id: UUID | None = None,
) -> None:
    """Raise if the organization already uses this short code.

    Only the organization's rows are checked: refusing another tenant's code
    would confirm that a row exists where the caller cannot see.
    """
    query = select(StorageLocation).where(
        StorageLocation.organization_id == organization_id,
        StorageLocation.short_code == short_code,
    )
    if exclude_id is not None:
        query = query.where(StorageLocation.id != exclude_id)
    result = await db.scalars(query)
    # A pool label's code counts too: a renumbered location's old sticker lives
    # on as one, and reusing its code would make it name another shelf.
    label = await db.scalar(
        select(LabelPool.id).where(
            LabelPool.organization_id == organization_id,
            LabelPool.short_code == short_code,
            or_(
                LabelPool.target_storage_location_id.is_(None),
                LabelPool.target_storage_location_id != exclude_id,
            )
            if exclude_id is not None
            else true(),
        )
    )
    if result.first() or label is not None:
        raise CodedConflictError(
            'storage_short_code_in_use',
            code='STORAGE_SHORT_CODE_CONFLICT',
            short_code=short_code,
        )


async def _assert_storage_type_available(
    db: AsyncSession, organization_id: UUID, storage_type_id: UUID
) -> None:
    """Mine or global, and nothing else.

    A foreign key is not a tenant boundary; system types carry no organization.
    """
    found = await db.scalars(
        select(StorageType).where(
            StorageType.id == storage_type_id,
            or_(
                StorageType.organization_id == organization_id,
                StorageType.organization_id.is_(None),
            ),
        )
    )
    if not found.first():
        raise EntityNotFoundError('storage_type')


async def create_storage(
    db: AsyncSession, storage_in: StorageLocationCreate, user: UserContextDTO
) -> StorageLocation:
    """Create a new storage location after running interceptors."""
    storage_data = keyed_by_column(storage_in.model_dump(exclude_unset=True))

    context = build_module_context(db, user.organization_id, user)

    storage_data = await interceptor_pipeline.run_before_storage_create(
        storage_data, context
    )

    parent_id = storage_data.get('parent_id')
    parent = await _validate_parent_id(db, user.organization_id, None, parent_id)

    # A child of a module's location inherits its context tag, or it would stay
    # on the general lists its parent is left out of. A tag already set wins.
    if parent is not None and not storage_data.get('context_tag'):
        if parent.context_tag:
            storage_data['context_tag'] = parent.context_tag

    await _check_name_unique(
        db,
        user.organization_id,
        storage_data.get('name', ''),
        parent_id=parent_id,
    )

    if storage_data.get('storage_type_id'):
        await _assert_storage_type_available(
            db, _org_id(user), storage_data['storage_type_id']
        )
    if storage_data.get('partner_id'):
        await _assert_partner_available(db, _org_id(user), storage_data['partner_id'])

    model_columns = StorageLocation.__table__.columns.keys()
    final_data = {k: v for k, v in storage_data.items() if k in model_columns}

    storage = StorageLocation(**final_data)
    storage.organization_id = user.organization_id  # type: ignore[assignment]
    storage.created_by = user.id
    # Overrides any payload or interceptor: virtual places are only seeded,
    # straight through the model.
    storage.usage = LocationUsage.INTERNAL.value
    if storage.short_code:
        # The unique constraint alone would answer with a 500.
        await _check_short_code_unique(db, user.organization_id, storage.short_code)
    else:
        storage.short_code = await code_for_new_location_async(
            db, _org_id(user), storage.parent_id, storage_data.get('short_code_prefix')
        )

    async with _name_rule_held_by_the_database(db, storage.name):
        db.add(storage)
        await db.flush()
    await log_action_async(
        db,
        organization_id=_org_id(user),
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.STORAGE,
        target_id=storage.id,
        snapshot={
            'name': storage.name,
            'parent_id': audit_value(storage.parent_id),
            'parent_name': await _parent_name(db, _org_id(user), storage.parent_id),
            'usage': audit_value(storage.usage),
            **(
                {
                    'partner_name': await _partner_name(
                        db, _org_id(user), storage.partner_id
                    )
                }
                if storage.partner_id
                else {}
            ),
        },
    )
    # No commit: the caller owns the unit of work. The refresh lets the caller
    # read back what the interceptors may have changed.
    await db.refresh(storage)
    await event_bus.emit_transactional(
        db,
        SystemEvent.STORAGE_CREATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'location_id': str(storage.id),
            }
        ),
    )
    await interceptor_pipeline.run_after_storage_create(
        storage.id, storage_data, context
    )
    return storage


# The schema and model the update journal's keys come from, read by
# backend/scripts/export_audit_snapshot_keys.py. A writer of the same shape
# declares its own pair.
AUDIT_PAYLOAD_SCHEMA = ('StorageLocationUpdate', 'StorageLocation')


async def update_storage(
    db: AsyncSession,
    storage: StorageLocation,
    storage_in: StorageLocationUpdate,
    user: UserContextDTO,
) -> StorageLocation:
    """Update storage location after running interceptors."""
    update_data = keyed_by_column(storage_in.model_dump(exclude_unset=True))
    # What a change of parent means, not a field of the location: see
    # ``StorageLocationUpdate.relocation``.
    relocation = update_data.pop('relocation', None)
    # Judged before any interceptor rewrites the payload. A virtual usage would
    # take the shelf and its contents out of stock, reports, suggestions, scan
    # lookup and the tree, leaving no way back.
    if 'usage' in update_data and update_data['usage'] != storage.usage:
        raise FieldRejectionError('storage_usage_immutable', field='usage')

    if update_data.get('storage_type_id'):
        await _assert_storage_type_available(
            db, _org_id(user), update_data['storage_type_id']
        )
    if update_data.get('partner_id'):
        await _assert_may_stand_at_partner(
            db, storage, _org_id(user), update_data['partner_id']
        )

    context = build_module_context(db, user.organization_id, user)

    update_data = await interceptor_pipeline.run_before_storage_update(
        storage.id, update_data, context
    )

    new_name = update_data.get('name', storage.name)
    new_parent_id = update_data.get('parent_id', storage.parent_id)
    name_changed = 'name' in update_data and update_data['name'] != storage.name
    parent_changed = (
        'parent_id' in update_data and update_data['parent_id'] != storage.parent_id
    )
    if parent_changed:
        # ADR-018: depth is not a reason to refuse a move; parent integrity is.
        new_parent = await _validate_parent_id(
            db, user.organization_id, storage.id, new_parent_id
        )
        # Inherited as on create. A move never rewrites a tag already carried.
        if (
            new_parent is not None
            and not storage.context_tag
            and new_parent.context_tag
        ):
            update_data['context_tag'] = new_parent.context_tag
    if name_changed or parent_changed:
        await _check_name_unique(
            db,
            user.organization_id,
            new_name,
            parent_id=new_parent_id,
            exclude_id=storage.id,
        )

    if 'short_code' in update_data and update_data['short_code'] != storage.short_code:
        new_code = update_data['short_code']
        if new_code:
            await _check_short_code_unique(
                db, user.organization_id, new_code, exclude_id=storage.id
            )

    audited_fields = [f for f in update_data if hasattr(storage, f)]
    before = {f: getattr(storage, f) for f in audited_fields}

    for field, value in update_data.items():
        if hasattr(storage, field):
            setattr(storage, field, value)
            if field in ('settings', 'context_schema', 'field_definitions'):
                flag_modified(storage, field)
    await _flush_under_the_name_rule(db, storage.name)

    # An update that changed nothing is not journalled.
    after = {f: getattr(storage, f) for f in audited_fields}
    # A list: its order is the order the Detail column prints the changes in.
    changed = [f for f in audited_fields if audit_key(before[f]) != audit_key(after[f])]
    if changed:
        before_values = {f: audit_value(before[f]) for f in changed}
        after_values = {f: audit_value(after[f]) for f in changed}
        # `Parent: 67d57628` answers nothing: each changed link is named.
        for side, values in ((before, before_values), (after, after_values)):
            values.update(
                await _names_of_changed_links(db, _org_id(user), changed, side)
            )
        await log_action_async(
            db,
            organization_id=_org_id(user),
            user_id=user.id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.STORAGE,
            target_id=storage.id,
            snapshot={
                'name': storage.name,
                'before': before_values,
                'after': after_values,
            },
        )

    if parent_changed and relocation == 'physical':
        await db.flush()
        await record_moved_location_async(
            db,
            organization_id=_org_id(user),
            user_id=user.id,
            location=storage,
            from_parent_id=before['parent_id'],
        )

    await event_bus.emit_transactional(
        db,
        SystemEvent.STORAGE_UPDATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'location_id': str(storage.id),
                'changes': update_data,
            }
        ),
    )
    await db.flush()
    await db.refresh(storage)
    await interceptor_pipeline.run_after_storage_update(
        storage.id, update_data, context
    )
    return storage


async def archive_storage(
    db: AsyncSession,
    storage: StorageLocation,
    data: StorageArchiveRequest,
    user: UserContextDTO,
) -> StorageLocation:
    """Archive a location, optionally relocating its items first.

    The flag is ``settings['archived']``. Items on the location itself move to
    *move_items_to*; without it, a location that holds items is refused. Child
    locations are not archived, keep their stock and are valid targets.
    """
    from app.models.item import Item
    from app.schemas.item import ItemMove
    from app.services.items import get_by_id_for_update_async, move_item
    from app.services.storage._queries import get_storage_async

    if user.organization_id is None:
        raise ServiceRejectionError('organization_required')
    org_id: UUID = user.organization_id
    target = None
    if data.move_items_to is not None:
        if data.move_items_to == storage.id:
            raise ServiceRejectionError('storage_archive_target_is_self')
        target = await get_storage_async(db, org_id, data.move_items_to)
        if target is None:
            raise EntityNotFoundError('storage')
        if (target.settings or {}).get('archived') is True:
            raise ServiceRejectionError('storage_archive_target_archived')

    item_ids = list(
        (
            await db.scalars(
                select(Item.id).where(
                    Item.organization_id == org_id,
                    Item.storage_location_id == storage.id,
                    Item.is_deleted.is_(False),
                )
            )
        ).all()
    )
    if item_ids and target is None:
        raise ServiceRejectionError(
            'storage_archive_blocked_by_items',
            plural=len(item_ids),
            count=len(item_ids),
        )
    for item_id in item_ids:
        assert target is not None  # guaranteed: items exist ⇒ target required
        # Lock the item for the move (it mutates location + stock); two
        # concurrent transfers of the same item must serialize.
        item = await get_by_id_for_update_async(db, org_id, item_id)
        if item is None:
            continue
        await move_item(
            db=db,
            item=item,
            move_data=ItemMove(to_location_id=target.id, notes=None),
            user=UserContextDTO(id=user.id, organization_id=org_id),
        )

    settings = dict(storage.settings or {})
    settings['archived'] = True
    storage.settings = settings
    flag_modified(storage, 'settings')
    await log_action_async(
        db,
        organization_id=_org_id(user),
        user_id=user.id,
        action=AuditAction.SOFT_DELETE,
        target_type=AuditTargetType.STORAGE,
        target_id=storage.id,
        snapshot={
            'name': storage.name,
            'before': {'archived': False},
            'after': {'archived': True},
        },
        reason='ARCHIVED',
    )
    await db.flush()
    await db.refresh(storage)
    return storage


async def unarchive_storage(
    db: AsyncSession,
    storage: StorageLocation,
    user: UserContextDTO,
) -> StorageLocation:
    """Put an archived location back on the lists, trees and pickers.

    Archiving is where an undeletable location goes, so there must be a way
    back. Refused under a still-archived parent.
    """
    from app.services.storage._queries import get_storage_async

    if user.organization_id is None:
        raise ServiceRejectionError('organization_required')
    if storage.parent_id is not None:
        parent = await get_storage_async(db, user.organization_id, storage.parent_id)
        if parent is not None and (parent.settings or {}).get('archived') is True:
            raise ServiceRejectionError('storage_restore_parent_archived')

    settings = dict(storage.settings or {})
    was_archived = settings.pop('archived', None) is True
    storage.settings = settings
    flag_modified(storage, 'settings')
    if was_archived:
        await log_action_async(
            db,
            organization_id=_org_id(user),
            user_id=user.id,
            action=AuditAction.RESTORE,
            target_type=AuditTargetType.STORAGE,
            target_id=storage.id,
            snapshot={
                'name': storage.name,
                'before': {'archived': True},
                'after': {'archived': False},
            },
            reason='RESTORED',
        )
    await db.flush()
    await db.refresh(storage)
    return storage


async def _lifted_child_meeting_a_namesake(
    db: AsyncSession, storage: StorageLocation
) -> str | None:
    """The name of a child that would collide once lifted, or ``None``.

    A child bearing the deleted place's own name does not count: the place
    gives its name up before the lift.
    """
    sibling = aliased(StorageLocation)
    return cast(
        str | None,
        await db.scalar(
            select(StorageLocation.name)
            .join(
                sibling,
                and_(
                    sibling.organization_id == StorageLocation.organization_id,
                    sibling.name == StorageLocation.name,
                    sibling.id != storage.id,
                    sibling.parent_id.is_not_distinct_from(storage.parent_id),
                ),
            )
            .where(
                StorageLocation.organization_id == storage.organization_id,
                StorageLocation.parent_id == storage.id,
            )
            .order_by(StorageLocation.name)
            .limit(1)
        ),
    )


async def delete_storage(
    db: AsyncSession, storage: StorageLocation, user: UserContextDTO
) -> None:
    """Delete storage location after running interceptors."""
    # No delete while records stand here, at home or checked out to it: an open
    # assignment would name a row that is gone.
    from sqlalchemy import func

    from app.models.stock_move import StockMove

    # The lock serializes deletes of this location only. A stock move inserted
    # after the count below surfaces as the IntegrityError handled further down.
    await acquire_advisory_lock(db, f'storage_delete:{storage.id}')

    named = await item_counts_naming_locations_async(db, _org_id(user), [storage.id])
    if named.get(storage.id, 0) > 0:
        raise ConflictRejectionError('storage_delete_failed_items')

    # A location in the movement history is not deleted: the FKs are ON DELETE
    # SET NULL, which breaks ck_stock_moves_at_least_one_location for a move
    # with no other location. Archiving is the way out.
    move_count = await db.scalar(
        select(func.count())
        .select_from(StockMove)
        .where(
            (StockMove.from_location_id == storage.id)
            | (StockMove.to_location_id == storage.id)
        )
    )
    if move_count and move_count > 0:
        raise ConflictRejectionError(
            'storage_delete_blocked_by_movements',
            plural=move_count,
            count=move_count,
        )

    # Nor one the register holds stock on (a live record or a reservation): the
    # stock would leave with it, and no movement would say so.
    if await locations_holding_stock_async(db, _org_id(user), [storage.id]):
        raise ConflictRejectionError('storage_delete_blocked_by_stock')

    # The children move up a level. A name clash there is refused here, naming
    # the child, rather than as a violation of the sibling-name index.
    namesake = await _lifted_child_meeting_a_namesake(db, storage)
    if namesake is not None:
        raise ConflictRejectionError(
            'storage_delete_blocked_by_child_name',
            location=storage.name,
            name=namesake,
        )

    # A movement can still arrive after the count above and violate the CHECK:
    # answered as a retryable refusal, not a 500. Modules guard their own
    # references with the before-delete interceptors; any other constraint is
    # named in a generic refusal.
    from sqlalchemy.exc import IntegrityError

    context = build_module_context(db, user.organization_id, user)
    await interceptor_pipeline.run_before_storage_delete(storage.id, context)

    # Journalled before the delete: afterwards only the journal has the name.
    await log_action_async(
        db,
        organization_id=_org_id(user),
        user_id=user.id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.STORAGE,
        target_id=storage.id,
        snapshot={
            'name': storage.name,
            'parent_id': audit_value(storage.parent_id),
            'parent_name': await _parent_name(db, _org_id(user), storage.parent_id),
            'usage': audit_value(storage.usage),
        },
    )

    # The children move up a level, as the confirmations promise; ON DELETE SET
    # NULL would send them to the top of the tree. Grandchildren keep their
    # parent. The doomed row gives up its name first (the journal holds it), or
    # a child of the same name would collide with it; a child matching a
    # surviving sibling still does, rightly.
    try:
        await db.execute(
            update(StorageLocation)
            .where(StorageLocation.id == storage.id)
            .values(name=str(storage.id))
            .execution_options(synchronize_session=False)
        )
        await db.execute(
            update(StorageLocation)
            .where(
                StorageLocation.organization_id == _org_id(user),
                StorageLocation.parent_id == storage.id,
            )
            .values(parent_id=storage.parent_id)
        )
        await db.delete(storage)
        await db.flush()
    except IntegrityError as exc:
        # No rollback: the transaction is the caller's, and it would erase what
        # the caller wrote, journal entries included. The failed flush has
        # poisoned it, so the caller ends it.
        constraint = constraint_name_of(exc)
        if constraint == 'ck_stock_moves_at_least_one_location':
            raise ConflictRejectionError(
                'storage_delete_concurrent_movements', error=exc.orig
            ) from exc
        raise ConflictRejectionError(
            'storage_delete_blocked_by_references', constraint=constraint
        ) from exc

    # Flushed, not committed: the commit is the caller's.
    storage_id = storage.id
    await event_bus.emit_transactional(
        db,
        SystemEvent.STORAGE_DELETED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'location_id': str(storage_id),
            }
        ),
    )
    await interceptor_pipeline.run_after_storage_delete(storage_id, context)
