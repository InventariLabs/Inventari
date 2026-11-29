"""A retry of a print job decides on the status a change in flight left."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException
from app.models.organization import Organization
from app.modules.printing.models import PrintAgent, PrintJob
from app.modules.printing.services import print_queue_service as queue
from tests.integration._held_row import meet_a_held_row

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_a_job_another_retry_took_is_not_queued_again(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    org = Organization(name=f'Print {uuid.uuid4().hex[:6]}')
    db.add(org)
    await db.flush()
    agent = PrintAgent(organization_id=org.id, name='office', printer_type='cups')
    db.add(agent)
    await db.flush()
    job = PrintJob(
        organization_id=org.id,
        agent_id=agent.id,
        status=queue.FAILED,
        labels=[],
        read_permissions=['items:read'],
    )
    db.add(job)
    await db.commit()

    async def go(session: AsyncSession) -> Any:
        return await queue.retry_job_async(session, org.id, job.id)

    # The other retry queued it and its agent has it already.
    outcome = await meet_a_held_row(
        update(PrintJob).where(PrintJob.id == job.id).values(status=queue.PRINTING),
        go,
    )

    assert isinstance(outcome, AppException), outcome
    assert (
        await db.scalar(select(PrintJob.status).where(PrintJob.id == job.id))
        == queue.PRINTING
    )
