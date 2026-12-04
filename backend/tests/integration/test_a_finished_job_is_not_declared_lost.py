"""A job its worker finishes while a read finds it stale keeps its outcome.

The read of a background job reports one that stopped moving as failed. The
worker may be committing its last word at that moment, and that word stands.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from types import ModuleType
from typing import Any

import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import ModuleTestHelper
from app.models.item_export_job import ItemExportJob
from app.models.item_import_job import ItemImportJob
from app.models.organization import Organization
from app.services.items import _export_job, _import_job
from tests.integration._held_row import meet_a_held_row

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


@pytest.mark.parametrize(
    ('service', 'model', 'columns'),
    [
        (_export_job, ItemExportJob, {}),
        (_import_job, ItemImportJob, {'filename': 'stock.csv'}),
    ],
    ids=['export', 'import'],
)
@pytest.mark.parametrize(
    ('worker_says', 'read_answers'), [('done', 'done'), (None, 'failed')]
)
async def test_a_stale_read_waits_for_the_worker(
    real_async_db_session: AsyncSession,
    service: ModuleType,
    model: Any,
    columns: dict[str, Any],
    worker_says: str | None,
    read_answers: str,
) -> None:
    db = real_async_db_session
    org = Organization(name=f'Jobs {uuid.uuid4().hex[:6]}')
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'job_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    long_ago = datetime.now(UTC) - service.STALE_AFTER - timedelta(minutes=1)
    job = model(
        organization_id=org.id,
        user_id=user.id,
        total=1,
        updated_at=long_ago,
        **columns,
    )
    db.add(job)
    await db.commit()

    async def go(session: AsyncSession) -> str:
        read = await service.read_job_async(session, user, job.id)
        return str(read.status)

    # A worker that reports nothing new still holds the row for a moment.
    said = {'status': worker_says} if worker_says else {'processed': 0}
    outcome = await meet_a_held_row(
        update(model).where(model.id == job.id).values(**said, updated_at=long_ago),
        go,
    )

    assert outcome == read_answers
