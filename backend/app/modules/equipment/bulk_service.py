from collections.abc import Awaitable, Callable, Mapping
from datetime import datetime
from typing import Any, NamedTuple
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, ItemDTO, UserContextDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import (
    EntityNotFoundError,
    NotFoundException,
    ServiceRejectionError,
    is_reader_facing_value_error,
    refusal_code_of,
    rejection_code,
)
from app.core.interceptors import InterceptorError
from app.core.logging import get_logger
from app.i18n.service import get_current_lang, get_error_message

from ._assets_service import get_asset_async
from ._departure import is_gone
from ._inspection_state import has_open_failure_async
from ._org_day import org_day, pin_org_day_end
from ._returns import EquipmentReturnDTO, tell_return_async
from ._unit_identity import audit_identity
from .models import EquipmentAssignment
from .status_machine import OUT_OF_USE, resolve_previous_status, validate_transition

logger = get_logger(__name__)

#: What keeps an asset from being handed out, and the refusal of each. A checkout
#: must not write DEPLOYED over a retired asset, nor over one in maintenance,
#: whose repair entry would stay open on an asset out on loan. ``GONE`` is not a
#: status: it is an asset with no stock left.
CHECKOUT_REFUSALS: dict[str, str] = {
    'GONE': 'equipment_cannot_checkout_gone',
    'RETIRED': 'equipment_cannot_checkout_retired',
    'MAINTENANCE': 'equipment_cannot_checkout_in_maintenance',
    'OUT_OF_USE': 'equipment_cannot_checkout_out_of_use',
}


def checkout_block(item: ItemDTO) -> str | None:
    """The ``CHECKOUT_REFUSALS`` key that applies; both checkouts ask here."""
    if is_gone(item.quantity):
        return 'GONE'
    status = (item.meta_data or {}).get('equipment', {}).get('equipment_status')
    return status if status in CHECKOUT_REFUSALS else None


def row_error(exc: Exception) -> dict[str, str]:
    """The ``error`` a per-row result carries for a caught exception, and its ``code``.

    A refusal this codebase wrote (an app-defined ``ValueError``, an interceptor
    veto, a nested envelope) is shown to the reader, with its code when it has
    one. Anything else, such as a library's ``ValueError`` or a database error
    carrying SQL, is logged with its traceback and answered with a generic
    translated sentence.
    """
    if isinstance(exc, EntityNotFoundError):
        exc = NotFoundException(exc.resource)
    if isinstance(exc, HTTPException):
        detail = exc.detail
        text = (
            str(detail.get('message', '')) if isinstance(detail, dict) else str(detail)
        )
    elif isinstance(exc, (InterceptorError, PermissionError)) or (
        isinstance(exc, ValueError) and is_reader_facing_value_error(exc)
    ):
        text = str(exc)
    else:
        logger.error('bulk row failed', exc_info=exc)
        return {
            'error': get_error_message(
                'equipment_bulk_item_failed', get_current_lang()
            ),
            'code': rejection_code('equipment_bulk_item_failed'),
        }
    code = refusal_code_of(exc)
    return {'error': text} if code is None else {'error': text, 'code': code}


async def _log_asset_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    item: ItemDTO,
    *,
    target_type: AuditTargetType,
    target_id: UUID,
    snapshot: Mapping[str, object],
    bulk: bool,
) -> None:
    """Log one row per asset, flagged when it came from a batch.

    The core's own bulk edits record the same shape, so the log does not depend
    on the route the edit took.
    """
    from app.core.public_api import core_api

    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=target_type,
        target_id=target_id,
        snapshot={**audit_identity(item), **snapshot},
        meta_data={'bulk': True} if bulk else None,
    )


class _PendingEvent(NamedTuple):
    """A domain event a handler produced, held back until the batch loop ends.

    Emitted inside the loop, it could announce a checkout that the item's own
    savepoint then rolls back.
    """

    event: Any
    payload: Any
    label: str


def _parse_uuid(value: object) -> UUID:
    """``UUID(value)``, with a malformed id refused as this row's, not as a library's."""
    try:
        return UUID(str(value))
    except ValueError:
        raise ServiceRejectionError('equipment_bulk_item_failed') from None


async def _active_assignment(
    db: AsyncSession, org_id: UUID, item_id: UUID
) -> EquipmentAssignment | None:
    """The open checkout for this asset, if there is one.

    No ``with_for_update()``: two checkouts race when the asset is free and there
    is no row to lock. The partial unique index
    ``uq_eq_assignments_active_per_item`` forbids a second open assignment, and
    the batch also takes an advisory lock per asset.
    """
    result = await db.scalars(
        select(EquipmentAssignment).where(
            EquipmentAssignment.item_id == item_id,
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    return result.first()


def _guard_status_assignment_consistency(
    target_status: str, active: EquipmentAssignment | None
) -> None:
    """Keep the status and the assignments in step.

    The "Checked Out" tile counts assignments and the asset list filters by
    ``equipment_status``. AVAILABLE would hide an open assignment; DEPLOYED
    without one would name no holder.
    """
    if target_status == 'AVAILABLE' and active is not None:
        raise ServiceRejectionError('equipment_still_assigned')
    if target_status == 'DEPLOYED' and active is None:
        raise ServiceRejectionError('equipment_deploy_requires_checkout')


async def _change_status(
    db: AsyncSession,
    org_id: UUID,
    item: ItemDTO,
    data: Mapping[str, object],
    user_id: UUID,
    *,
    bulk: bool = False,
) -> _PendingEvent | None:
    from app.core.public_api import core_api

    item_id = item.id
    new_status = data.get('status')
    if new_status is None:
        raise ServiceRejectionError('field_required')
    # The register and the journal record null where there was no status, never
    # the sentinel.
    old_status = resolve_previous_status(
        ((item.meta_data or {}).get('equipment', {})).get('equipment_status')
    )
    if old_status == str(new_status):
        # Already in the chosen status: nothing to change, nothing to refuse.
        return None
    validate_transition(old_status, str(new_status))

    # MAINTENANCE leaves the assignment open on purpose: the asset returns to the
    # same holder.
    target_status_str = str(new_status)
    active = await _active_assignment(db, org_id, item_id)
    _guard_status_assignment_consistency(target_status_str, active)

    if (
        old_status == 'RETIRED'
        and target_status_str == 'AVAILABLE'
        and await has_open_failure_async(db, org_id, item_id)
    ):
        # Coming back from retirement does not make it fit to use.
        new_status = target_status_str = OUT_OF_USE

    # A retired asset must not keep an open checkout.
    produced: _PendingEvent | None = None
    if target_status_str == 'RETIRED' and active is not None:
        from datetime import UTC, datetime

        from app.core.contracts.events import EquipmentCheckinPayload

        from .events import EquipmentEvent

        now = datetime.now(UTC)
        await tell_return_async(
            db,
            org_id,
            EquipmentReturnDTO(
                assignment_id=active.id,
                item_id=item_id,
                returned_at=now,
                condition=None,
                note=None,
            ),
            user_id,
        )
        active.checked_in_at = now
        active.checked_in_by = user_id
        # Journalled like a single check-in: the retire entry below does not say
        # that the holder let go of the asset.
        await _log_asset_async(
            db,
            org_id,
            user_id,
            item,
            target_type=AuditTargetType.EQUIPMENT_ASSIGNMENT,
            target_id=active.id,
            snapshot={
                'before': {'assigned_to': active.assigned_to_name},
                'after': {
                    'assigned_to': None,
                    'closed_by': 'RETIRED',
                },
            },
            bulk=bulk,
        )
        await core_api.item_history.log_async(
            db,
            item_id=item_id,
            organization_id=org_id,
            user_id=user_id,
            action='CHECKIN',
            changes={
                'reason': 'auto_closed_by_retired_status',
                'assignment_id': str(active.id),
            },
        )
        # Closing a checkout is a return, so it is announced like one. No
        # condition travels with it: nothing was inspected. The caller emits the
        # event, because this row's savepoint can still roll back.
        produced = _PendingEvent(
            event=EquipmentEvent.CHECKIN,
            payload=EquipmentCheckinPayload(
                organization_id=str(org_id),
                assignment_id=str(active.id),
                item_id=str(item_id),
                item_name=item.name,
                assigned_to_name=active.assigned_to_name,
                new_status=target_status_str,
                user_id=str(user_id),
            ),
            label='[equipment] CHECKIN',
        )

    await core_api.items.update_meta_data_async(
        db,
        org_id,
        item_id,
        'equipment',
        {'equipment_status': new_status},
    )
    if old_status != new_status:
        await core_api.item_history.log_async(
            db,
            item_id=item_id,
            organization_id=org_id,
            user_id=user_id,
            action='STATUS_CHANGED',
            changes={
                'old_status': old_status,
                'new_status': new_status,
            },
        )
    await _log_asset_async(
        db,
        org_id,
        user_id,
        item,
        target_type=AuditTargetType.EQUIPMENT_ASSET,
        target_id=item_id,
        snapshot={
            'before': {'equipment_status': old_status},
            'after': {'equipment_status': new_status},
        },
        bulk=bulk,
    )
    return produced


async def _change_location(
    db: AsyncSession,
    org_id: UUID,
    item: ItemDTO,
    data: Mapping[str, object],
    user_id: UUID,
    *,
    bulk: bool = False,
) -> None:
    # No entry of its own: the core's item update writes one.

    from app.core.contracts import ItemUpdateDTO
    from app.core.public_api import core_api

    location_id = data.get('location_id')
    if location_id:
        loc = await core_api.locations.get_async(db, org_id, _parse_uuid(location_id))
        if not loc:
            raise ServiceRejectionError('storage_not_found')

    await core_api.items.update_async(
        db,
        org_id,
        item.id,
        ItemUpdateDTO(location_id=_parse_uuid(location_id) if location_id else None),
        user=UserContextDTO(id=user_id, organization_id=org_id),
        bulk=bulk,
    )


async def _assign_to(
    db: AsyncSession,
    org_id: UUID,
    item: ItemDTO,
    data: Mapping[str, object],
    user_id: UUID,
    *,
    bulk: bool = False,
) -> _PendingEvent | None:

    from app.core.public_api import core_api

    item_id = item.id
    partner_id = data.get('partner_id')
    name = str(data.get('assigned_to_name') or '')
    email = data.get('assigned_to_email')

    block = checkout_block(item)
    if block is not None:
        raise ServiceRejectionError(CHECKOUT_REFUSALS[block])

    partner = None
    if partner_id:
        partner = await core_api.partners.get_async(db, org_id, _parse_uuid(partner_id))
        if not partner:
            raise ServiceRejectionError('partner_not_found')
        # A bare partner_id names the partner itself.
        name = name or partner.name
    if not name.strip():
        raise ServiceRejectionError('equipment_assignment_needs_person_or_location')

    if await _active_assignment(db, org_id, item_id) is not None:
        raise ServiceRejectionError('equipment_assignment_already_active')

    # The same approval gate as the single checkout. ``ApprovalError`` is a
    # ``ValueError``, so the batch loop reports it for this asset alone.
    if await core_api.organizations.is_module_enabled_async(db, org_id, 'approvals'):
        from app.modules.approvals.approvals_api import approvals_api

        # Somebody the workflow does not name is not held here either.
        if not await approvals_api.requester_exempt(
            db, org_id, 'equipment_checkout', user_id
        ):
            await approvals_api.check_and_block(
                db, org_id, 'equipment_checkout', item_id
            )
            # The approval covers only the holder its request named.
            from ._approval_checkout import ensure_approval_covers_checkout

            await ensure_approval_covers_checkout(
                db,
                org_id,
                item_id,
                assigned_to_name=name,
                assignee_partner_id=_parse_uuid(partner_id) if partner_id else None,
            )
            # Spent here too, or the grant would stay live for a later checkout.
            await approvals_api.consume_approval(
                db, org_id, 'equipment_checkout', item_id, user_id
            )

    # Pinned to the end of the organization's day, as the single checkout does,
    # so the overdue check reads one kind of instant; the journal keeps the day.
    expected_return_at = journaled_return = None
    if raw_return := data.get('expected_return_at'):
        tz = await core_api.organizations.timezone_async(db, org_id)
        expected_return_at = pin_org_day_end(_validated_instant(raw_return), tz)
        journaled_return = org_day(expected_return_at, tz)
    assignment = EquipmentAssignment(
        organization_id=org_id,
        item_id=item_id,
        assignee_partner_id=_parse_uuid(partner_id) if partner_id else None,
        assigned_to_name=name,
        # Stored lowercase, as in the single checkout: "My assets" and the
        # attestation find the holder by this field.
        assigned_to_email=_validated_assignee_email(email) if email else None,
        expected_return_at=expected_return_at,
        checked_out_by=user_id,
    )
    db.add(assignment)
    await core_api.items.update_meta_data_async(
        db,
        org_id,
        item_id,
        'equipment',
        {'equipment_status': 'DEPLOYED'},
    )
    await core_api.item_history.log_async(
        db,
        item_id=item_id,
        organization_id=org_id,
        user_id=user_id,
        action='CHECKOUT',
        changes={'assigned_to': name},
    )
    # The same entry and target type as the single checkout.
    await db.flush()
    await _log_asset_async(
        db,
        org_id,
        user_id,
        item,
        target_type=AuditTargetType.EQUIPMENT_ASSIGNMENT,
        target_id=assignment.id,
        snapshot={
            'before': {'assigned_to': None},
            'after': {
                'assigned_to': name,
                'expected_return_at': journaled_return,
            },
        },
        bulk=bulk,
    )

    from app.core.contracts.events import EquipmentCheckoutPayload

    from .events import EquipmentEvent

    # The caller emits it, because this row's savepoint can still roll back.
    return _PendingEvent(
        event=EquipmentEvent.CHECKOUT,
        payload=EquipmentCheckoutPayload(
            organization_id=str(org_id),
            assignment_id=str(assignment.id),
            item_id=str(item_id),
            item_name=item.name,
            assigned_to_name=name,
            user_id=str(user_id),
        ),
        label='[equipment] CHECKOUT',
    )


def _validated_assignee_email(raw: object) -> str:
    """Validate the address the way ``AssignmentCreate`` does for one checkout.

    The bulk request carries a free-form dict, and attestation sends mail to the
    stored address.
    """
    from pydantic import EmailStr, TypeAdapter, ValidationError

    try:
        return str(TypeAdapter(EmailStr).validate_python(raw)).lower()
    except ValidationError as exc:
        raise ServiceRejectionError('invalid_email') from exc


def _validated_instant(raw: object) -> datetime:
    """The instant a free-form request names, or this row's refusal."""
    from pydantic import TypeAdapter, ValidationError

    try:
        return TypeAdapter(datetime).validate_python(raw)
    except ValidationError as exc:
        raise ServiceRejectionError('invalid_date') from exc


_BULK_ACTIONS: dict[str, Callable[..., Awaitable[Any]]] = {
    'change_status': _change_status,
    'change_location': _change_location,
    'assign_to': _assign_to,
}


async def bulk_edit_items(
    db: AsyncSession,
    org_id: UUID,
    item_ids: list[UUID],
    action: str,
    data: Mapping[str, object],
    user_id: UUID,
) -> tuple[int, list[dict[str, str]]]:
    """Apply *action* to each item; one item's refusal never stops the batch.

    Each item runs under its own savepoint. Without it a database error poisons
    the transaction: every later ``execute`` raises ``PendingRollbackError`` and
    the good rows are lost with the bad one. Does not commit.
    """
    updated = 0
    errors: list[dict[str, str]] = []
    # A single asset edited through this path is not a batch.
    bulk = len(item_ids) > 1

    handler = _BULK_ACTIONS.get(action)
    pending_events: list[_PendingEvent] = []

    for item_id in item_ids:
        try:
            async with db.begin_nested():
                await acquire_advisory_lock(db, f'equipment:bulk_edit:{item_id}')
                item = await get_asset_async(db, org_id, item_id)
                if not item:
                    raise ServiceRejectionError('item_not_found')
                if handler is None:
                    raise ServiceRejectionError('unknown_bulk_action', action=action)

                produced = await handler(db, org_id, item, data, user_id, bulk=bulk)
            if produced is not None:
                pending_events.append(produced)
            updated += 1
        except (InterceptorError, ValueError, SQLAlchemyError) as exc:
            errors.append({'item_id': str(item_id), **row_error(exc)})

    await db.flush()

    # After the loop, so a webhook hears only about rows that kept their
    # savepoint.
    from app.core.events import emit_safe

    for produced in pending_events:
        await emit_safe(produced.event, produced.payload, label=produced.label)

    return updated, errors
