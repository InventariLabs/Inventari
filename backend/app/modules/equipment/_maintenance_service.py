from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import AuditAction, AuditTargetType, ItemDTO, UserContextDTO
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.i18n import Language
from app.i18n.service import get_current_lang, get_error_message

from ._assets_service import get_asset_async
from ._inspection_service import refuse_a_future_date_async
from ._inspection_state import sync_use_state_async
from ._unit_identity import audit_identity
from .models import EquipmentAssignment, EquipmentMaintenanceLog
from .schemas import MaintenanceLogCreate, MaintenanceLogSchema, MaintenanceLogUpdate
from .services import (
    _get_log_or_404,
    _log_item_history,
    _to_maintenance_schema,
    _update_equipment_status,
)
from .status_machine import resolve_previous_status

logger = get_logger(__name__)

#: The return conditions that put an asset into service, shared by the status
#: change and the service case, which must agree.
SERVICE_CONDITIONS: tuple[str, ...] = ('DAMAGED', 'NEEDS_REPAIR')

#: The title of the service case a damaged return opens. Stored as text, in the
#: language of the return.
SERVICE_CASE_TITLE: dict[str, dict[str, str]] = {
    'NEEDS_REPAIR': {
        'en': 'Returned — needs repair',
        'pl': 'Zwrócony — wymaga naprawy',
        'de': 'Zurückgegeben — Reparatur nötig',
        'fr': 'Retourné — réparation nécessaire',
        'es': 'Devuelto — necesita reparación',
        'pt': 'Devolvido — precisa de reparo',
    },
    'DAMAGED': {
        'en': 'Returned damaged',
        'pl': 'Zwrócony uszkodzony',
        'de': 'Beschädigt zurückgegeben',
        'fr': 'Retourné endommagé',
        'es': 'Devuelto dañado',
        'pt': 'Devolvido danificado',
    },
}


def _log_snapshot(
    log: EquipmentMaintenanceLog, item: ItemDTO | None = None
) -> dict[str, object]:
    """What a maintenance entry looks like in the organization log.

    The values go into a JSON column; the cost is a string, because a float would
    lose its exact digits. ``item_name`` goes beside ``item_id`` so the reader
    sees which asset it was. Pass *item* for a log row only just added: its
    relationship is empty, and reading it would lazy-load on an async session.
    """
    the_item = item if item is not None else log.item
    return {
        **audit_identity(the_item),
        'item_id': str(log.item_id),
        'item_name': getattr(the_item, 'name', None),
        'maintenance_type': log.maintenance_type,
        'title': log.title,
        'cost': str(log.cost) if log.cost is not None else None,
        'currency': log.currency,
        'performed_at': log.performed_at.isoformat() if log.performed_at else None,
        'inspection_result': log.inspection_result,
    }


async def _assert_partner_is_ours(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None, lang: Language
) -> None:
    """Refuse a service partner of another organization.

    The foreign key is not tenant-scoped, so a payload could name one.
    """
    if partner_id is None:
        return
    from app.core.public_api import core_api

    if await core_api.partners.get_async(db, org_id, partner_id) is None:
        raise ServiceRejectionError('partner_not_found')


async def create_log(
    db: AsyncSession,
    org_id: UUID,
    data: MaintenanceLogCreate,
    user_id: UUID,
) -> MaintenanceLogSchema:
    from app.core.public_api import core_api

    lang = get_current_lang()
    item = await get_asset_async(db, org_id, data.item_id)
    if not item:
        raise NotFoundException('item', lang)

    await _assert_partner_is_ours(db, org_id, data.service_partner_id, lang)

    log = EquipmentMaintenanceLog(
        organization_id=org_id,
        item_id=data.item_id,
        maintenance_type=data.maintenance_type,
        title=data.title,
        description=data.description,
        cost=data.cost,
        currency=data.currency,
        performed_at=data.performed_at,
        performed_by=data.performed_by,
        service_partner_id=data.service_partner_id,
        next_maintenance_at=data.next_maintenance_at,
        created_by=user_id,
    )
    db.add(log)

    await _log_item_history(
        db,
        data.item_id,
        org_id,
        user_id,
        'MAINTENANCE',
        {
            'type': data.maintenance_type,
            'title': data.title,
            'cost': float(data.cost) if data.cost else None,
        },
    )
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.EQUIPMENT_MAINTENANCE,
        target_id=log.id,
        snapshot=_log_snapshot(log, item),
    )
    await db.flush()
    await db.refresh(log)
    return _to_maintenance_schema(log)


async def open_service_case(
    db: AsyncSession,
    org_id: UUID,
    item_id: UUID,
    user_id: UUID,
    *,
    condition: str,
    notes: str | None = None,
    item: ItemDTO | None = None,
) -> EquipmentMaintenanceLog:
    """File the reason a return put the asset into service, as a REPAIR entry.

    It names work still to be done: cost and technician stay empty until the
    repair is filed. Only flushes; the caller owns the transaction. It does not
    touch the status, which the check-in has already set: a second transition
    would write a second history row.
    """
    from app.core.public_api import core_api

    lang = get_current_lang()
    titles = SERVICE_CASE_TITLE.get(condition) or SERVICE_CASE_TITLE['NEEDS_REPAIR']
    title = titles.get(lang, titles['en'])

    log = EquipmentMaintenanceLog(
        organization_id=org_id,
        item_id=item_id,
        maintenance_type='REPAIR',
        title=title,
        description=notes,
        performed_at=await core_api.organizations.today_async(db, org_id),
        created_by=user_id,
    )
    db.add(log)
    await _log_item_history(
        db,
        item_id,
        org_id,
        user_id,
        'MAINTENANCE',
        {'type': 'REPAIR', 'title': title},
    )
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.EQUIPMENT_MAINTENANCE,
        target_id=log.id,
        snapshot=_log_snapshot(log, item),
    )
    return log


async def _reject_if_assigned(
    db: AsyncSession, org_id: UUID, item_id: UUID, lang: Language
) -> None:
    """Raise 409 when *item_id* has an open assignment.

    The same status and code as the delete interceptor answers.
    """
    open_assignment = (
        await db.execute(
            select(EquipmentAssignment.id).where(
                EquipmentAssignment.organization_id == org_id,
                EquipmentAssignment.item_id == item_id,
                EquipmentAssignment.checked_in_at.is_(None),
            )
        )
    ).first()
    if open_assignment is not None:
        raise ConflictException(
            code='EQUIPMENT_ASSIGNED',
            message=get_error_message('equipment_still_assigned', lang),
        )


async def retire_item(
    db: AsyncSession,
    org_id: UUID,
    item_id: UUID,
    user: UserContextDTO,
    *,
    bulk: bool = False,
) -> None:
    """Retire an asset: set ``equipment_status=RETIRED``.

    It stays in the register; ``archive_item`` is the soft delete. An asset
    someone still holds is refused: it would count as both checked out and
    retired, and the check-in would silently set it back to AVAILABLE.
    """
    from app.core.public_api import core_api

    lang = get_current_lang()
    item = await get_asset_async(db, org_id, item_id)
    if not item:
        raise NotFoundException('item', lang)

    await _reject_if_assigned(db, org_id, item_id, lang)

    # None, not the UNKNOWN sentinel, for an asset that never had a status.
    old_status = resolve_previous_status(
        ((item.meta_data or {}).get('equipment', {})).get('equipment_status')
    )
    await _update_equipment_status(db, item_id, org_id, 'RETIRED')

    await _log_item_history(
        db,
        item_id,
        org_id,
        user.id,
        'STATUS_CHANGED',
        {'old_status': old_status, 'new_status': 'RETIRED'},
    )
    # One entry per asset even in a batch, flagged as one, as the core's bulk
    # edits do.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.EQUIPMENT_ASSET,
        target_id=item_id,
        snapshot={
            **audit_identity(item),
            'before': {'equipment_status': old_status},
            'after': {'equipment_status': 'RETIRED'},
        },
        meta_data={'bulk': True} if bulk else None,
    )
    await db.flush()


async def archive_item(
    db: AsyncSession,
    org_id: UUID,
    item_id: UUID,
    user: UserContextDTO,
) -> None:
    """Archive an asset: soft delete it out of the register."""
    from app.core.public_api import core_api

    lang = get_current_lang()
    if await get_asset_async(db, org_id, item_id) is None:
        raise NotFoundException('item', lang)
    deleted = await core_api.items.soft_delete_async(
        db, org_id, item_id, user, reason='ARCHIVED'
    )
    if not deleted:
        raise NotFoundException('item', lang)
    await db.flush()


async def count_item_logs(db: AsyncSession, org_id: UUID, item_id: UUID) -> int:
    return (
        await db.scalar(
            select(func.count())
            .select_from(EquipmentMaintenanceLog)
            .where(
                EquipmentMaintenanceLog.organization_id == org_id,
                EquipmentMaintenanceLog.item_id == item_id,
            )
        )
    ) or 0


async def get_item_logs(
    db: AsyncSession, org_id: UUID, item_id: UUID, limit: int = 50, offset: int = 0
) -> list[MaintenanceLogSchema]:
    lang = get_current_lang()
    # An archived asset keeps its maintenance log.
    item = await get_asset_async(db, org_id, item_id, include_archived=True)
    if not item:
        raise NotFoundException('item', lang)
    result = await db.execute(
        select(EquipmentMaintenanceLog)
        .options(selectinload(EquipmentMaintenanceLog.item))
        .where(
            EquipmentMaintenanceLog.organization_id == org_id,
            EquipmentMaintenanceLog.item_id == item_id,
        )
        .order_by(
            EquipmentMaintenanceLog.performed_at.desc(),
            EquipmentMaintenanceLog.id.desc(),
        )
        .limit(limit)
        .offset(offset)
    )
    rows = result.scalars().all()
    return [_to_maintenance_schema(r) for r in rows]


async def update_log(
    db: AsyncSession,
    org_id: UUID,
    log_id: UUID,
    data: MaintenanceLogUpdate,
    user_id: UUID,
) -> MaintenanceLogSchema:
    from app.core.public_api import core_api

    log = await _get_log_or_404(db, log_id, org_id)
    await _assert_partner_is_ours(
        db, org_id, data.service_partner_id, get_current_lang()
    )
    before = _log_snapshot(log)
    changes = data.model_dump(exclude_unset=True)
    if log.inspection_result and changes.get('performed_at'):
        await refuse_a_future_date_async(db, org_id, changes['performed_at'])
    for field, value in changes.items():
        setattr(log, field, value)
    await db.flush()
    if log.inspection_result:
        await sync_use_state_async(db, org_id, log.item_id, user_id)
    after = _log_snapshot(log)
    moved = {key for key, value in after.items() if before[key] != value}
    if moved:
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.EQUIPMENT_MAINTENANCE,
            target_id=log.id,
            snapshot={
                **audit_identity(log.item),
                'before': {key: before[key] for key in moved},
                'after': {key: after[key] for key in moved},
            },
        )
    await db.flush()
    await db.refresh(log)
    return _to_maintenance_schema(log)


async def delete_log(
    db: AsyncSession, org_id: UUID, log_id: UUID, user_id: UUID
) -> None:
    log = await _get_log_or_404(db, log_id, org_id)

    from app.core.public_api import core_api

    # Written before the row goes: this entry is the only account of the repair
    # that survives.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.EQUIPMENT_MAINTENANCE,
        target_id=log.id,
        snapshot=_log_snapshot(log),
    )
    item_id, was_inspection = log.item_id, log.inspection_result is not None
    await db.delete(log)
    await db.flush()
    if was_inspection:
        await sync_use_state_async(db, org_id, item_id, user_id)
