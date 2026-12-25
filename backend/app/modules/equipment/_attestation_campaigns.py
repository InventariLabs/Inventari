# module_writes: AttestationCampaign, AttestationResponse (module-local tables)
"""Attestation campaigns: create, launch, remind, close."""

import secrets
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta, tzinfo
from uuid import UUID

from sqlalchemy import Select, false, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import (
    ConflictException,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_module_error_message
from app.modules.equipment._attestation_email import (
    _build_email_html,
    _get_email_label,
)
from app.modules.equipment._status_labels import campaign_status_label
from app.modules.equipment.models import (
    AuditCampaign,
    AuditResponse,
    AuditResponseItem,
    EquipmentAssignment,
)

from ._org_day import org_day, pin_org_day_end
from ._schemas_attestation import CampaignCreate
from ._serial import serial_of
from ._types import (
    CampaignCounts,
    CampaignSnapshot,
    LaunchOutcome,
    ReminderOutcome,
    ScopeCounts,
)

logger = get_logger(__name__)

_TOKEN_BYTES = 64
_DEFAULT_TOKEN_TTL_DAYS = 30


def _campaign_snapshot(campaign: AuditCampaign, tz: tzinfo) -> CampaignSnapshot:
    """A campaign as the organization log names it."""
    return {
        'name': campaign.name,
        'scope_type': campaign.scope_type,
        'deadline': org_day(campaign.deadline, tz) if campaign.deadline else None,
        'status': campaign.status,
    }


async def _log_campaign_async(
    db: AsyncSession,
    campaign: AuditCampaign,
    *,
    org_id: UUID,
    user_id: UUID | None,
    action: AuditAction,
    snapshot: Mapping[str, object],
) -> None:
    """Record what was done to a campaign in the organization log.

    A launch puts a question to every holder and a cancel voids every link
    already in an inbox, and no other module can see either.

    *snapshot* leads with ``event``: the journal summarises an entry by its first
    fields, and scope and deadline are the same on each.
    """
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.EQUIPMENT_ATTESTATION,
        target_id=campaign.id,
        snapshot=dict(snapshot),
    )


async def create_campaign(
    db: AsyncSession,
    data: CampaignCreate,
    org_id: UUID,
    user_id: UUID,
) -> AuditCampaign:
    # A deadline is a day: a client that sends its midnight would expire every
    # token as the day begins. The end of the day is stored, read through the
    # organization's clock, because pinned in UTC it would fall on the next day
    # east of Greenwich.
    from datetime import datetime

    tz = await core_api.organizations.timezone_async(db, org_id)
    deadline = pin_org_day_end(data.deadline, tz)
    # Tested after the pin: the arrival is noon of the picked day, and comparing
    # that with now would refuse "today" for the whole afternoon.
    if deadline <= datetime.now(UTC):
        raise ServiceRejectionError('campaign_deadline_past')
    if data.scope_filter_id is not None:
        if (
            data.scope_type == 'STORAGE'
            and await core_api.locations.get_async(db, org_id, data.scope_filter_id)
            is None
        ):
            raise EntityNotFoundError('storage')
        if (
            data.scope_type == 'CATEGORY'
            and await core_api.categories.get_by_id_async(
                db, org_id, data.scope_filter_id
            )
            is None
        ):
            raise EntityNotFoundError('category')
    campaign = AuditCampaign(
        organization_id=org_id,
        name=data.name,
        description=data.description,
        scope_type=data.scope_type,
        scope_filter_id=data.scope_filter_id,
        deadline=deadline,
        reminder_days_before=data.reminder_days_before,
        email_subject=data.email_subject,
        email_body=data.email_body,
        created_by=user_id,
    )
    db.add(campaign)
    await db.flush()
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        snapshot={'event': 'CAMPAIGN_CREATED', **_campaign_snapshot(campaign, tz)},
    )
    await db.flush()
    await db.refresh(campaign)
    return campaign


async def _get_campaign(
    db: AsyncSession, campaign_id: UUID, org_id: UUID, *, for_update: bool = False
) -> AuditCampaign | None:
    """The organization's campaign; *for_update* locks its row until the commit.

    A caller that decides on the campaign's state takes the lock, so it waits for
    a launch, close or cancel in flight and reads the state that one left.
    """
    query = select(AuditCampaign).where(
        AuditCampaign.id == campaign_id,
        AuditCampaign.organization_id == org_id,
    )
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    result = await db.execute(query)
    return result.scalars().first()


async def list_campaigns(db: AsyncSession, org_id: UUID) -> list[AuditCampaign]:
    result = await db.execute(
        select(AuditCampaign)
        .where(AuditCampaign.organization_id == org_id)
        .order_by(AuditCampaign.created_at.desc())
    )
    return list(result.scalars().all())


async def get_campaign(
    db: AsyncSession, campaign_id: UUID, org_id: UUID
) -> AuditCampaign | None:
    return await _get_campaign(db, campaign_id, org_id)


def _calc_stats(responses: list[AuditResponse]) -> CampaignCounts:
    total = len(responses)
    confirmed = sum(1 for r in responses if r.status == 'CONFIRMED')
    disputed = sum(1 for r in responses if r.status == 'DISPUTED')
    # A response whose assets came back unanswered is closed, not pending:
    # counted as waiting, it would keep the campaign short of 100%. On a closed
    # campaign ``assets_returned`` counts only the returns made before the close.
    returned = sum(1 for r in responses if r.status == 'PENDING' and r.assets_returned)
    pending = sum(1 for r in responses if r.status == 'PENDING') - returned
    expired = sum(1 for r in responses if r.status == 'EXPIRED')
    return {
        'total': total,
        'confirmed': confirmed,
        'disputed': disputed,
        'pending': pending,
        'expired': expired,
        'returned': returned,
    }


async def get_campaign_detail(
    db: AsyncSession, campaign_id: UUID, org_id: UUID
) -> tuple[AuditCampaign, CampaignCounts] | None:
    campaign = await _get_campaign(db, campaign_id, org_id)
    if not campaign:
        return None
    _ = campaign.responses
    stats = _calc_stats(campaign.responses)
    return campaign, stats


_SCOPE_FETCH_LIMIT = 10000


async def _scope_item_ids(
    db: AsyncSession,
    organization_id: UUID,
    scope_type: str,
    scope_filter_id: UUID | None,
) -> list[UUID]:
    """Resolve all item IDs in a scope via CoreAPI.

    Refuses a scope of ``_SCOPE_FETCH_LIMIT`` items or more, because a truncated
    list would silently leave holders out of the campaign.
    """
    if scope_type == 'STORAGE':
        items = await core_api.items.list_async(
            db,
            organization_id,
            storage_location_id=scope_filter_id,
            limit=_SCOPE_FETCH_LIMIT,
        )
    elif scope_type == 'CATEGORY':
        items = await core_api.items.list_async(
            db,
            organization_id,
            category_id=scope_filter_id,
            limit=_SCOPE_FETCH_LIMIT,
        )
    else:
        items = []
    if len(items) >= _SCOPE_FETCH_LIMIT:
        raise ServiceRejectionError(
            'attestation_scope_exceeds_limit', limit=_SCOPE_FETCH_LIMIT
        )
    return [item.id for item in items]


async def _active_assignments_query(
    db: AsyncSession,
    organization_id: UUID,
    scope_type: str,
    scope_filter_id: UUID | None,
) -> Select[tuple[EquipmentAssignment]]:
    q = select(EquipmentAssignment).where(
        EquipmentAssignment.organization_id == organization_id,
        EquipmentAssignment.checked_in_at.is_(None),
    )
    if scope_type in ('STORAGE', 'CATEGORY'):
        item_ids = await _scope_item_ids(
            db, organization_id, scope_type, scope_filter_id
        )
        if not item_ids:
            return q.where(false())
        q = q.where(EquipmentAssignment.item_id.in_(item_ids))
    return q


async def _build_active_assignments_query(
    db: AsyncSession, campaign: AuditCampaign
) -> Select[tuple[EquipmentAssignment]]:
    return await _active_assignments_query(
        db, campaign.organization_id, campaign.scope_type, campaign.scope_filter_id
    )


async def scope_preview_async(
    db: AsyncSession,
    organization_id: UUID,
    scope_type: str,
    scope_filter_id: UUID | None = None,
) -> ScopeCounts:
    """How many assets and people a scope covers, before the irreversible launch.

    A scope nobody holds anything in is worth knowing about here: the equipment
    has to be assigned first.
    """
    result = await db.execute(
        await _active_assignments_query(
            db, organization_id, scope_type, scope_filter_id
        )
    )
    assignments = list(result.scalars().all())
    emails = {
        a.assigned_to_email.strip().lower()
        for a in assignments
        if a.assigned_to_email and a.assigned_to_email.strip()
    }
    return {
        'assets': len(assignments),
        'people': len(emails),
        'without_email': sum(
            1 for a in assignments if not (a.assigned_to_email or '').strip()
        ),
        'holders': sorted(
            {
                a.assigned_to_name.strip()
                for a in assignments
                if a.assigned_to_name.strip()
            },
            key=str.casefold,
        ),
    }


def _serial_of_assignment(assignment: EquipmentAssignment) -> str | None:
    item = assignment.item
    return serial_of(item) if item is not None else None


def _group_by_person(
    assignments: list[EquipmentAssignment],
) -> tuple[dict[str, list[EquipmentAssignment]], list[str], int]:
    """Assignments per person (by case-insensitive e-mail), then the names and the
    count of those without an address, who have to be asked in person."""
    grouped: dict[str, list[EquipmentAssignment]] = {}
    skipped_people: list[str] = []
    skipped_no_email = 0
    for assignment in assignments:
        if not assignment.assigned_to_email:
            skipped_no_email += 1
            name = (assignment.assigned_to_name or '').strip()
            if name and name not in skipped_people:
                skipped_people.append(name)
            continue
        grouped.setdefault(assignment.assigned_to_email.lower(), []).append(assignment)
    return grouped, skipped_people, skipped_no_email


async def launch_campaign(
    db: AsyncSession,
    campaign_id: UUID,
    org_id: UUID,
    frontend_url: str = 'http://localhost:5173',
    lang: str = 'en',
    *,
    user_id: UUID,
) -> LaunchOutcome:
    campaign = await _get_campaign(db, campaign_id, org_id, for_update=True)
    if not campaign:
        raise ServiceRejectionError('campaign_not_found')
    if campaign.status != 'DRAFT':
        raise ServiceRejectionError(
            'attestation_not_draft', status=campaign_status_label(campaign.status)
        )

    result = await db.execute(await _build_active_assignments_query(db, campaign))
    assignments = list(result.scalars().all())
    if not assignments:
        raise ServiceRejectionError('attestation_no_active_assignments')

    now = datetime.now(UTC)
    token_expires = max(campaign.deadline, now + timedelta(hours=1))

    email_subject = campaign.email_subject or _get_email_label(lang, 'subject')

    grouped, skipped_people, skipped_no_email = _group_by_person(assignments)

    # Without a mail server the links are still made, to be copied from the
    # campaign page and handed over, but nothing is queued that could never leave.
    email_unavailable = not await core_api.email.can_send_async(db, org_id)

    created_count = 0
    email_sent = 0
    email_failed = 0

    # The invitation prints the deadline as the organization's day, not UTC's.
    deadline_tz = await core_api.organizations.timezone_async(db, org_id)
    organization = await core_api.organizations.get_async(db, org_id)
    country = organization.country if organization else None

    for email_key, group in grouped.items():
        first = group[0]
        token = secrets.token_urlsafe(_TOKEN_BYTES)
        response = AuditResponse(
            campaign_id=campaign.id,
            organization_id=org_id,
            assignment_id=None,
            # The grouping key is the lowercase e-mail, the form lookups expect.
            assignee_email=email_key,
            assignee_name=first.assigned_to_name,
            token=token,
            token_expires_at=token_expires,
        )
        db.add(response)
        await db.flush()

        item_names: list[str] = []
        for assignment in group:
            item_name = getattr(assignment.item, 'name', '') or 'your assigned item'
            item_names.append(item_name)
            db.add(
                AuditResponseItem(
                    response_id=response.id,
                    assignment_id=assignment.id,
                    item_id=assignment.item_id,
                    item_name=item_name,
                    serial_number=_serial_of_assignment(assignment),
                    status='PENDING',
                )
            )
        await db.flush()

        attestation_url = f'{frontend_url.rstrip("/")}/public/attestation/{token}'

        html = _build_email_html(
            assignee_name=first.assigned_to_name,
            item_name=item_names[0],
            item_names=item_names,
            attestation_url=attestation_url,
            deadline=campaign.deadline,
            custom_body=campaign.email_body,
            lang=lang,
            deadline_tz=deadline_tz,
            country=country,
        )

        sent = not email_unavailable and await core_api.email.send_async(
            to_email=email_key,
            subject=email_subject,
            html_content=html,
            organization_id=org_id,
        )
        if sent:
            response.email_sent_at = now
            email_sent += 1
        elif not email_unavailable:
            logger.warning(
                '[attestation] Email delivery failed to %s (campaign %s)',
                first.assigned_to_email,
                campaign_id,
            )
            email_failed += 1

        created_count += 1

    campaign.status = 'ACTIVE'
    campaign.launched_at = now
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={
            'event': 'CAMPAIGN_LAUNCHED',
            'name': campaign.name,
            'old_status': 'DRAFT',
            'new_status': campaign.status,
            'responses_created': created_count,
            'emails_sent': email_sent,
            'skipped_no_email': skipped_no_email,
        },
    )
    await db.flush()

    return {
        'responses_created': created_count,
        'skipped_no_email': skipped_no_email,
        'skipped_people': skipped_people,
        'emails_sent': email_sent,
        'emails_failed': email_failed,
        'email_unavailable': email_unavailable,
    }


async def send_reminders(
    db: AsyncSession,
    campaign_id: UUID,
    org_id: UUID,
    frontend_url: str = 'http://localhost:5173',
    lang: str = 'en',
    *,
    user_id: UUID | None = None,
) -> ReminderOutcome:
    """Remind the people who have not answered.

    The outcome says why a run sent nothing (no mail server, nobody left to ask,
    everyone reminded within the day), so a zero is not read as reminders sent.
    """
    campaign = await _get_campaign(db, campaign_id, org_id, for_update=True)
    if not campaign:
        raise ServiceRejectionError('campaign_not_found')
    if campaign.status != 'ACTIVE':
        raise ServiceRejectionError('attestation_reminders_not_active')

    now = datetime.now(UTC)
    sent_count = 0
    reminded_recently = 0
    not_delivered = 0
    # The queue accepts a message whether or not anything can deliver it.
    email_unavailable = not await core_api.email.can_send_async(db, org_id)

    # The reminder prints the deadline as the organization's day, not UTC's.
    deadline_tz = await core_api.organizations.timezone_async(db, org_id)
    organization = await core_api.organizations.get_async(db, org_id)
    country = organization.country if organization else None

    awaiting = []
    for response in campaign.responses:
        if response.status != 'PENDING' or response.assets_returned:
            continue
        if response.token_expires_at < now:
            response.status = 'EXPIRED'
            continue
        awaiting.append(response)

    for response in awaiting:
        if response.reminder_sent_at and (now - response.reminder_sent_at) < timedelta(
            hours=24
        ):
            reminded_recently += 1
            continue
        if email_unavailable:
            continue

        attestation_url = (
            f'{frontend_url.rstrip("/")}/public/attestation/{response.token}'
        )
        item_names = [item.item_name for item in response.items]
        html = _build_email_html(
            assignee_name=response.assignee_name,
            item_name=item_names[0] if item_names else 'your assigned item',
            item_names=item_names,
            attestation_url=attestation_url,
            deadline=campaign.deadline,
            custom_body=None,
            lang=lang,
            deadline_tz=deadline_tz,
            country=country,
        )
        prefix = _get_email_label(lang, 'reminder_prefix')
        subject = (
            f'{prefix}{campaign.email_subject or _get_email_label(lang, "subject")}'
        )
        sent = await core_api.email.send_async(
            to_email=response.assignee_email,
            subject=subject,
            html_content=html,
            organization_id=org_id,
        )
        if sent:
            response.reminder_sent_at = now
            sent_count += 1
        else:
            not_delivered += 1

    campaign.last_reminder_sent_at = now
    # ``user_id`` is None when the scheduler reminds; the log then names the
    # system.
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={
            'event': 'CAMPAIGN_REMINDED',
            'name': campaign.name,
            'reminders_sent': sent_count,
        },
    )
    return {
        'reminders_sent': sent_count,
        'awaiting_reply': len(awaiting),
        'reminded_recently': reminded_recently,
        'not_delivered': not_delivered,
        'email_unavailable': email_unavailable,
    }


async def response_link_async(
    db: AsyncSession,
    campaign_id: UUID,
    response_id: UUID,
    org_id: UUID,
    frontend_url: str,
) -> str | None:
    """The public link of one response, for handing over in person.

    A person without an e-mail address, or an organization that sends no mail,
    gets no invitation.
    """
    result = await db.execute(
        select(AuditResponse).where(
            AuditResponse.id == response_id,
            AuditResponse.campaign_id == campaign_id,
            AuditResponse.organization_id == org_id,
        )
    )
    response = result.scalars().first()
    if response is None:
        return None
    return f'{frontend_url.rstrip("/")}/public/attestation/{response.token}'


async def complete_campaign(
    db: AsyncSession, campaign_id: UUID, org_id: UUID, *, user_id: UUID
) -> AuditCampaign:
    campaign = await _get_campaign(db, campaign_id, org_id, for_update=True)
    if not campaign:
        raise ServiceRejectionError('campaign_not_found')
    if campaign.status not in ('ACTIVE', 'DRAFT'):
        raise ServiceRejectionError(
            'attestation_complete_not_allowed',
            status=campaign_status_label(campaign.status),
        )
    old_status = campaign.status
    campaign.status = 'COMPLETED'
    campaign.closed_at = datetime.now(UTC)
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={
            'event': 'CAMPAIGN_CLOSED',
            'name': campaign.name,
            'old_status': old_status,
            'new_status': 'COMPLETED',
        },
    )
    await db.flush()
    await db.refresh(campaign)
    return campaign


async def delete_campaign(
    db: AsyncSession, campaign_id: UUID, org_id: UUID, *, user_id: UUID
) -> None:
    """Remove a campaign that never went out.

    A launched one is refused: ``audit_responses.campaign_id`` cascades, so the
    delete would take the confirmations and the reports of missing or damaged
    assets, the only trace an attestation leaves. Cancel it instead.
    """
    campaign = await _get_campaign(db, campaign_id, org_id, for_update=True)
    if not campaign:
        raise EntityNotFoundError('campaign')
    if campaign.launched_at is not None:
        raise ConflictException(
            code='CAMPAIGN_ALREADY_LAUNCHED',
            message=get_module_error_message(
                'equipment', 'campaign_cannot_delete_launched'
            ),
            details={'lang': get_current_lang()},
        )
    tz = await core_api.organizations.timezone_async(db, org_id)
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        snapshot={'event': 'CAMPAIGN_DELETED', **_campaign_snapshot(campaign, tz)},
    )
    await db.delete(campaign)
    await db.flush()


async def cancel_campaign(
    db: AsyncSession, campaign_id: UUID, org_id: UUID, *, user_id: UUID
) -> AuditCampaign:
    """Call off a campaign without erasing what came back.

    Every link already sent stops working, because an answer is refused unless
    the campaign is ACTIVE. Unlike completing, it says the campaign did not
    finish, so its stats must not be read as though it had.
    """
    campaign = await _get_campaign(db, campaign_id, org_id, for_update=True)
    if not campaign:
        raise EntityNotFoundError('campaign')
    if campaign.status in ('COMPLETED', 'CANCELLED'):
        raise ConflictException(
            code='CAMPAIGN_ALREADY_CLOSED',
            message=get_module_error_message(
                'equipment', f'campaign_already_{campaign.status.lower()}'
            ),
            details={'lang': get_current_lang()},
        )
    old_status = campaign.status
    campaign.status = 'CANCELLED'
    campaign.closed_at = datetime.now(UTC)
    await _log_campaign_async(
        db,
        campaign,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={
            'event': 'CAMPAIGN_CANCELLED',
            'name': campaign.name,
            'old_status': old_status,
            'new_status': 'CANCELLED',
        },
    )
    await db.flush()
    await db.refresh(campaign)
    return campaign
