# architecture: core_service_direct_db
"""The background job that makes an organization's copy.

The request records the job and the task builds the archive: the screen reads
the job (:func:`read_latest_async`) until it is done, then fetches the file
(:func:`read_done_async`). The task reports while it lives, so a job whose
worker is gone reads as failed after :data:`STALE_AFTER` instead of running
for ever. An organization keeps one finished archive at a time, for
:data:`KEEP_FOR`.
"""

from __future__ import annotations

import asyncio
import tempfile
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager, suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import worker_recycle
from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.demo_upload_cap import demo_upload_admission
from app.core.exceptions import EntityNotFoundError
from app.core.file_storage.errors import StoredFileNotFoundError
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger
from app.i18n._types import Language
from app.i18n.service import get_current_lang, get_error_message
from app.models.organization import Organization
from app.models.organization_export_job import OrganizationExportJob
from app.schemas.data_export import DataExportResponse
from app.services.audit_service import log_action_async
from app.services.organization_export._archive import (
    ARCHIVE_FOLDER,
    Progress,
    write_archive,
)

logger = get_logger(__name__)

#: How long a job and its archive are kept after it was asked for.
KEEP_FOR = timedelta(days=1)

#: How long a running job may go without reporting before it counts as lost.
STALE_AFTER = timedelta(minutes=5)

#: Seconds between two reports of how far the copy has got.
REPORT_EVERY_SECONDS = 2.0

#: Tasks the event loop only holds weakly; kept here until they finish.
_running: set[asyncio.Task[None]] = set()

_JOB_FAILED = 'data_export_failed'
_JOB_INTERRUPTED = 'data_export_interrupted'

SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


async def start_async(
    db: AsyncSession, user: UserContextDTO
) -> tuple[OrganizationExportJob, bool]:
    """Record a job, or answer with the one already running.

    The second value says whether the job is new; the caller commits it and
    then spawns its task.
    """
    assert user.organization_id is not None
    # One request at a time decides for an organization.
    name = await db.scalar(
        select(Organization.name)
        .where(Organization.id == user.organization_id)
        .with_for_update(key_share=True)
    )
    latest = await read_latest_async(db, user)
    if latest is not None and latest.status == 'running':
        return latest, False
    job = OrganizationExportJob(organization_id=user.organization_id, user_id=user.id)
    db.add(job)
    await db.flush()
    await db.refresh(job)
    await _journal_async(db, user, AuditAction.CREATE, job.id, name)
    return job, True


async def _journal_async(
    db: AsyncSession,
    user: UserContextDTO,
    action: AuditAction,
    job_id: UUID,
    organization_name: str | None,
) -> None:
    assert user.organization_id is not None
    await log_action_async(
        db,
        organization_id=user.organization_id,
        user_id=user.id,
        action=action,
        target_type=AuditTargetType.DATA_EXPORT,
        target_id=job_id,
        snapshot={'name': organization_name},
    )


def spawn(
    job_id: UUID, session_factory: SessionFactory, lang: Language
) -> asyncio.Task[None]:
    """Make the copy in the background; the job row carries the outcome."""
    task = asyncio.create_task(run_job_async(job_id, session_factory, lang))
    _running.add(task)
    worker_recycle.hold_until_done(task)
    task.add_done_callback(_running.discard)
    return task


async def _record_async(db: AsyncSession, job_id: UUID, **values: Any) -> None:
    """Write how far the job has got, or how it ended, and commit it."""
    await db.execute(
        update(OrganizationExportJob)
        .where(OrganizationExportJob.id == job_id)
        .values(**values, updated_at=datetime.now(UTC))
    )
    await db.commit()


async def _build_and_store_async(
    organization_id: UUID, stored_at: str, lang: Language, progress: Progress
) -> int:
    """Write the archive beside the server, store it and return its size."""
    with tempfile.TemporaryDirectory(prefix='data-export-') as folder:
        path = Path(folder) / 'copy.zip'
        await write_archive(organization_id, path, lang, progress)
        size = path.stat().st_size
        async with demo_upload_admission(size):
            await FileStorageService().save_path(stored_at, path, 'application/zip')
        return size


async def run_job_async(
    job_id: UUID, session_factory: SessionFactory, lang: Language
) -> None:
    """Make the copy, store it and write what happened onto the job.

    The task owns its session and commits its own transactions.
    """
    async with session_factory() as db:
        stored_at: str | None = None
        try:
            job = await db.get(OrganizationExportJob, job_id)
            if job is None:
                raise LookupError(f'data export {job_id} is not in the database')
            organization_id = job.organization_id
            stored_at = f'{organization_id}/{ARCHIVE_FOLDER}/{job_id}.zip'
            progress = Progress()
            work = asyncio.create_task(
                _build_and_store_async(organization_id, stored_at, lang, progress)
            )
            while not work.done():
                await asyncio.wait({work}, timeout=REPORT_EVERY_SECONDS)
                await _record_async(
                    db, job_id, total=progress.total, processed=progress.done
                )
            outcome: dict[str, Any] = {
                'status': 'done',
                'file_path': stored_at,
                'size_bytes': work.result(),
            }
        except Exception:  # the job is how the failure reaches the screen
            logger.exception('[data-export] job %s failed', job_id)
            await db.rollback()
            if stored_at is not None:  # a half-stored archive is nobody's
                await _remove_file_async(stored_at)
            await _record_async(db, job_id, status='failed', error=_JOB_FAILED)
            return
        await _record_async(db, job_id, **outcome)
        await _discard_older_async(db, organization_id, job_id)


async def _remove_file_async(path: str) -> None:
    with suppress(StoredFileNotFoundError):
        await FileStorageService().delete(path)


async def _discard_older_async(
    db: AsyncSession, organization_id: UUID, newest: UUID
) -> None:
    """Delete the organization's earlier jobs and their archives."""
    older = (
        OrganizationExportJob.organization_id == organization_id,
        OrganizationExportJob.id != newest,
        OrganizationExportJob.status != 'running',
    )
    paths = await db.scalars(select(OrganizationExportJob.file_path).where(*older))
    for path in paths.all():
        if path is not None:
            await _remove_file_async(path)
    await db.execute(delete(OrganizationExportJob).where(*older))
    await db.commit()


async def read_latest_async(
    db: AsyncSession, user: UserContextDTO
) -> OrganizationExportJob | None:
    """The organization's last job while it is kept, a lost one reported as
    failed (the request commits that)."""
    job = await db.scalar(
        select(OrganizationExportJob)
        .where(
            OrganizationExportJob.organization_id == user.organization_id,
            OrganizationExportJob.created_at >= datetime.now(UTC) - KEEP_FOR,
        )
        .order_by(OrganizationExportJob.created_at.desc())
        .limit(1)
    )
    lost_before = datetime.now(UTC) - STALE_AFTER
    if job is not None and job.status == 'running' and job.updated_at < lost_before:
        # Decided again under the row's lock: a worker committing its outcome
        # right now is waited for, and its word stands.
        await db.execute(
            update(OrganizationExportJob)
            .where(
                OrganizationExportJob.id == job.id,
                OrganizationExportJob.status == 'running',
                OrganizationExportJob.updated_at < lost_before,
            )
            .values(status='failed', error=_JOB_INTERRUPTED)
        )
        await db.refresh(job)
    return job


async def read_done_async(
    db: AsyncSession, user: UserContextDTO, job_id: UUID
) -> tuple[OrganizationExportJob, str]:
    """The organization's finished job and where its archive is, journalled as
    a download.

    A job that is not done, is past :data:`KEEP_FOR` or has lost its file is
    not found.
    """
    job = await db.get(OrganizationExportJob, job_id)
    if (
        job is None
        or job.organization_id != user.organization_id
        or job.status != 'done'
        or job.file_path is None
        or job.created_at < datetime.now(UTC) - KEEP_FOR
        or not await FileStorageService().exists(job.file_path)
    ):
        raise EntityNotFoundError('data_export')
    name = await db.scalar(
        select(Organization.name).where(Organization.id == job.organization_id)
    )
    await _journal_async(db, user, AuditAction.DOWNLOAD, job.id, name)
    return job, job.file_path


def describe(job: OrganizationExportJob) -> DataExportResponse:
    """The job as the screen reads it, its failure in the request's language."""
    error = job.error
    if error in (_JOB_FAILED, _JOB_INTERRUPTED):
        error = get_error_message(error, get_current_lang())
    return DataExportResponse.model_validate(
        {
            'id': job.id,
            'status': job.status,
            'total': job.total,
            'processed': job.processed,
            'size_bytes': job.size_bytes,
            'error': error,
            'created_at': job.created_at,
            'expires_at': job.created_at + KEEP_FOR,
        }
    )
