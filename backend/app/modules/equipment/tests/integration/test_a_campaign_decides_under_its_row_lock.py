"""A campaign and a holder's answer are decided under their row locks.

Each door of a campaign, and each of the two answers a holder can give,
decides on a status. A change to that status still in flight is waited for,
and the door decides on what it left.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictException, ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment import _attestation_campaigns as campaigns
from app.modules.equipment import _attestation_responses as responses
from app.modules.equipment.models import (
    AuditCampaign,
    AuditResponse,
    AuditResponseItem,
    EquipmentAssignment,
)
from tests.integration._held_row import meet_a_held_row
from tests.integration._shelf import put_on_shelf

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


async def _campaign(db: AsyncSession, status: str) -> AuditCampaign:
    org = Organization(
        name=f'Held {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'equipment'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'held_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    campaign = AuditCampaign(
        organization_id=org.id,
        name='Q4 check',
        deadline=datetime.now(UTC) + timedelta(days=14),
        status=status,
        launched_at=None if status == 'DRAFT' else datetime.now(UTC),
        created_by=user.id,
    )
    db.add(campaign)
    await db.commit()
    return campaign


def _moved(campaign: AuditCampaign, **values: Any) -> Any:
    return update(AuditCampaign).where(AuditCampaign.id == campaign.id).values(**values)


async def _campaign_status(db: AsyncSession, campaign_id: uuid.UUID) -> str | None:
    status: str | None = await db.scalar(
        select(AuditCampaign.status).where(AuditCampaign.id == campaign_id)
    )
    return status


@pytest.mark.parametrize(
    ('door', 'before', 'after', 'refusal'),
    [
        ('launch_campaign', 'DRAFT', 'CANCELLED', 'attestation_not_draft'),
        (
            'complete_campaign',
            'ACTIVE',
            'CANCELLED',
            'attestation_complete_not_allowed',
        ),
        ('cancel_campaign', 'ACTIVE', 'COMPLETED', 'CAMPAIGN_ALREADY_CLOSED'),
        ('send_reminders', 'ACTIVE', 'CANCELLED', 'attestation_reminders_not_active'),
    ],
)
async def test_a_campaign_door_decides_on_the_status_in_flight(
    real_async_db_session: AsyncSession,
    door: str,
    before: str,
    after: str,
    refusal: str,
) -> None:
    db = real_async_db_session
    campaign = await _campaign(db, before)

    async def go(session: AsyncSession) -> Any:
        return await getattr(campaigns, door)(
            session,
            campaign.id,
            campaign.organization_id,
            user_id=campaign.created_by,
        )

    outcome = await meet_a_held_row(_moved(campaign, status=after), go)

    if isinstance(outcome, ConflictException):
        detail: Any = outcome.detail
        assert detail['code'] == refusal
    else:
        assert isinstance(outcome, ServiceRejectionError), outcome
        assert outcome.key == refusal
    assert await _campaign_status(db, campaign.id) == after


async def test_a_delete_decides_on_the_launch_in_flight(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    campaign = await _campaign(db, 'DRAFT')

    async def go(session: AsyncSession) -> None:
        await campaigns.delete_campaign(
            session,
            campaign.id,
            campaign.organization_id,
            user_id=campaign.created_by,
        )

    outcome = await meet_a_held_row(
        _moved(campaign, status='ACTIVE', launched_at=datetime.now(UTC)), go
    )

    assert isinstance(outcome, ConflictException), outcome
    assert await _campaign_status(db, campaign.id) == 'ACTIVE'


async def _asked_holder(db: AsyncSession) -> tuple[AuditResponse, AuditResponseItem]:
    """A launched campaign asking one holder about one asset."""
    campaign = await _campaign(db, 'ACTIVE')
    org_id, user_id = campaign.organization_id, campaign.created_by
    shelf = StorageLocation(organization_id=org_id, created_by=user_id, name='Store')
    template = ProductTemplate(
        organization_id=org_id, name='Laptop', sku=f'L-{uuid.uuid4().hex[:8]}'
    )
    db.add_all([shelf, template])
    await db.flush()
    user = await db.get_one(User, user_id)
    record = await put_on_shelf(db, user, template, shelf.id, Decimal('1'))
    assignment = EquipmentAssignment(
        organization_id=org_id,
        item_id=record.id,
        assigned_to_name='Alice',
        assigned_to_email='alice@example.com',
        checked_out_by=user_id,
    )
    db.add(assignment)
    await db.flush()
    response = AuditResponse(
        campaign_id=campaign.id,
        organization_id=org_id,
        assignee_email='alice@example.com',
        assignee_name='Alice',
        token=uuid.uuid4().hex,
        token_expires_at=datetime.now(UTC) + timedelta(days=14),
    )
    db.add(response)
    await db.flush()
    item = AuditResponseItem(
        response_id=response.id,
        assignment_id=assignment.id,
        item_id=record.id,
        item_name='Laptop',
    )
    db.add(item)
    await db.commit()
    return response, item


@pytest.mark.parametrize(
    ('answer', 'in_flight'), [('confirm', 'DISPUTED'), ('dispute', 'CONFIRMED')]
)
async def test_an_answer_does_not_overwrite_the_one_in_flight(
    real_async_db_session: AsyncSession, answer: str, in_flight: str
) -> None:
    db = real_async_db_session
    response, item = await _asked_holder(db)

    async def go(session: AsyncSession) -> Any:
        if answer == 'confirm':
            return await responses.confirm_response(session, response.token)
        return await responses.dispute_response(
            session, response.token, dispute_type='MISSING', reason='not here'
        )

    outcome = await meet_a_held_row(
        update(AuditResponse)
        .where(AuditResponse.id == response.id)
        .values(status=in_flight),
        go,
    )

    assert not isinstance(outcome, BaseException), outcome
    assert (
        await db.scalar(
            select(AuditResponse.status).where(AuditResponse.id == response.id)
        )
        == in_flight
    )
    assert (
        await db.scalar(
            select(AuditResponseItem.status).where(AuditResponseItem.id == item.id)
        )
        == 'PENDING'
    )
