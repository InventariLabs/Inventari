"""The asset timeline, assembled in one server-side read.

Its spine is the register's ``item_history``. Handover and maintenance records
add what a history row does not keep: who handed the asset over, who signed the
return off, what a repair cost.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, tzinfo
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.public_api import core_api

from ._assets_service import get_asset_async
from ._holder import holder_of_parts
from ._schemas_equipment import AssetTimelineEvent, AssetTimelineResponse
from .status_machine import resolve_previous_status

logger = get_logger(__name__)

# The history rows the timeline shows. CREATED is not one of them: the opening
# entry is built from the item row, so an asset whose history begins later still
# has one and it never doubles (the CREATED row is read only for the file it
# names). Handovers and maintenance come from their own records.
_STATUS_ACTION = 'STATUS_CHANGED'
_OPENING_ACTION = 'CREATED'
_RECORD_ACTIONS = (
    'UPDATED',
    'MOVED',
    'QUANTITY_CHANGED',
    'QUANTITY_INCREASED_VIA_SCAN',
    'USED',
    'DISPOSED',
    'DELETED',
    'RESTORED',
)
_TIMELINE_ACTIONS = (_STATUS_ACTION, *_RECORD_ACTIONS)


def _moment(value: datetime | date, timezone: tzinfo) -> datetime:
    """The instant an entry sorts by.

    A bare day (a maintenance log's ``performed_at``) sorts as the end of that
    day; midnight would bury a repair under every other event of the day.
    """
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    return datetime.combine(value, time.max, tzinfo=timezone).astimezone(UTC)


async def get_asset_timeline_async(
    db: AsyncSession,
    organization_id: UUID,
    item_id: UUID,
    limit: int = 200,
) -> AssetTimelineResponse:
    """Compose the asset's timeline: created, history, handovers, maintenance."""
    # Imported here: these services and services.py form an import cycle that
    # resolves only in the order the router package imports them.
    from ._assignment_service import get_item_assignment_history
    from ._maintenance_service import get_item_logs

    # An archived asset is still linked from history and its card still renders,
    # so its timeline answers too.
    item = await get_asset_async(db, organization_id, item_id, include_archived=True)
    if item is None:
        from app.core.exceptions import NotFoundException
        from app.i18n.service import get_current_lang

        raise NotFoundException('item', get_current_lang())

    events: list[AssetTimelineEvent] = [
        AssetTimelineEvent(
            kind='created', id=f'created:{item.id}', date=item.created_at
        )
    ]

    history = await core_api.item_history.list_for_item_async(
        db,
        item_id,
        organization_id,
        limit=limit,
        # Filtered in the query: filtering after the cut would drop the changes
        # of a heavily handled asset.
        actions=(*_TIMELINE_ACTIONS, _OPENING_ACTION),
    )
    skipped: dict[str, int] = {}
    for entry in history:
        # Checked again although the query filters: an action the timeline
        # cannot name is skipped, never shown as an empty status change.
        changes = entry.changes or {}
        if entry.action == _OPENING_ACTION:
            if 'import_file' in changes:
                events[0].changes = {'import_file': changes['import_file']}
            continue
        if entry.action in _RECORD_ACTIONS:
            events.append(
                AssetTimelineEvent(
                    kind='record_changed',
                    id=f'record_changed:{entry.id}',
                    date=entry.created_at,
                    action=entry.action,
                    changes=changes,
                )
            )
            continue
        if entry.action != _STATUS_ACTION:
            skipped[entry.action] = skipped.get(entry.action, 0) + 1
            continue
        events.append(
            AssetTimelineEvent(
                kind='status_changed',
                id=f'status_changed:{entry.id}',
                date=entry.created_at,
                # Older rows carry the UNKNOWN sentinel as the old status, a
                # word no screen can translate.
                old_status=resolve_previous_status(changes.get('old_status')),
                new_status=changes.get('new_status'),
            )
        )

    if skipped:
        # Logged so that a new kind of row does not disappear unnoticed.
        logger.warning(
            'asset timeline for item %s skipped history rows it cannot name: %s',
            item_id,
            skipped,
        )

    for assignment in await get_item_assignment_history(
        db, organization_id, item_id, limit=limit
    ):
        # The same holder rule as the list, the overdue row and the export.
        holder = holder_of_parts(
            partner_name=assignment.partner_name,
            assigned_to_name=assignment.assigned_to_name,
            checkout_location_name=assignment.checkout_location_name,
        )
        holder_name = holder.name if holder is not None else None
        holder_kind = holder.kind if holder is not None else None
        events.append(
            AssetTimelineEvent(
                kind='checkout',
                id=f'checkout:{assignment.id}',
                date=assignment.checked_out_at,
                holder_name=holder_name,
                holder_kind=holder_kind,
                holder_email=assignment.assigned_to_email,
                issued_by_name=assignment.checked_out_by_name,
                expected_return_at=assignment.expected_return_at,
                notes=assignment.checkout_notes,
            )
        )
        if assignment.checked_in_at is not None:
            events.append(
                AssetTimelineEvent(
                    kind='checkin',
                    id=f'checkin:{assignment.id}',
                    date=assignment.checked_in_at,
                    holder_name=holder_name,
                    holder_kind=holder_kind,
                    operator_name=assignment.checked_in_by_name,
                    condition=assignment.checkin_condition,
                    notes=assignment.checkin_notes,
                )
            )

    org_timezone = await core_api.organizations.timezone_async(db, organization_id)
    maintenance_moments: dict[str, datetime] = {}
    for log in await get_item_logs(db, organization_id, item_id, limit=limit):
        created = _moment(log.created_at, org_timezone)
        if created.astimezone(org_timezone).date() == log.performed_at:
            maintenance_moments[f'maintenance:{log.id}'] = created
        events.append(
            AssetTimelineEvent(
                kind='maintenance',
                id=f'maintenance:{log.id}',
                date=log.performed_at,
                maintenance_type=log.maintenance_type,
                title=log.title,
                cost=log.cost,
                currency=log.currency,
                description=log.description,
                next_maintenance_at=log.next_maintenance_at,
                actor=log.performed_by,
            )
        )

    # A problem the holder reported in an attestation belongs here too.
    from ._attestation_responses import disputes_for_item_async

    for line, response, campaign_name in await disputes_for_item_async(
        db, organization_id, item_id, limit=limit
    ):
        events.append(
            AssetTimelineEvent(
                kind='attestation_disputed',
                id=f'attestation_disputed:{line.id}',
                date=line.responded_at or response.responded_at or response.created_at,
                holder_name=response.assignee_name,
                holder_email=response.assignee_email,
                title=campaign_name,
                condition=line.dispute_type,
                notes=line.dispute_reason,
            )
        )

    events.sort(
        key=lambda event: (
            maintenance_moments.get(event.id or '') or _moment(event.date, org_timezone)
        ),
        reverse=True,
    )
    return AssetTimelineResponse(events=events)
