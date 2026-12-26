"""Imports that outgrew one request.

Every row goes through the door the form uses, tens of milliseconds each, so a
large sheet takes longer than a browser or a proxy waits on one request. Above
:data:`INLINE_ROW_LIMIT` rows the answer is therefore a job: a task that
outlives the request imports the rows, and the screen reads the job
(:func:`read_job_async`) until it is done. A Grocy database file does the same,
its products and batches counting as rows (:mod:`._grocy_import`).

The task owns its session, because the request's closes with the request. The
job row is committed before the answer goes out, so the first read finds it.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import worker_recycle
from app.core.contracts import UserContextDTO
from app.core.exceptions import (
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.import_run import ImportRun, current_import
from app.core.logging import get_logger
from app.i18n._types import Language
from app.i18n.service import get_current_lang, get_error_message
from app.models.item_import_job import ItemImportJob
from app.services.audit_service import log_action_async

from ._import import LabelMatch, import_items
from ._import_locations import LocationSlash

logger = get_logger(__name__)

#: Rows an import may have and still be answered inside its request: about
#: fifteen seconds at 60–70 ms a row.
INLINE_ROW_LIMIT = 200

#: How long a running job may go without committing a batch before it is
#: reported as lost. A batch is fifty rows, a few seconds.
STALE_AFTER = timedelta(minutes=5)

#: How long a job and its answer are kept after the job last moved, for
#: questions asked days later; the daily table retention then deletes them.
KEEP_FOR = timedelta(days=7)

#: Tasks the event loop only holds weakly; kept here until they finish.
_running: set[asyncio.Task[None]] = set()

#: The catalogued reasons a job keeps in ``error`` when it holds no sentence of
#: its own; :func:`reader_reason` turns them into the reader's language.
_JOB_FAILED = 'import_job_failed'
_JOB_INTERRUPTED = 'import_job_interrupted'

SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


async def start_job_async(
    db: AsyncSession, user: UserContextDTO, filename: str, total: int
) -> ItemImportJob:
    """Record the job. The caller commits it before the task is spawned."""
    assert user.organization_id is not None
    job = ItemImportJob(
        organization_id=user.organization_id,
        user_id=user.id,
        filename=filename[:255],
        total=total,
    )
    db.add(job)
    await db.flush()
    return job


def spawn(
    job_id: UUID,
    session_factory: SessionFactory,
    **import_arguments: Any,
) -> asyncio.Task[None]:
    """Run the import in the background; the job row carries the outcome."""
    task = asyncio.create_task(
        run_job_async(job_id, session_factory, **import_arguments)
    )
    _running.add(task)
    worker_recycle.hold_until_done(task)
    task.add_done_callback(_running.discard)
    return task


async def _record_progress_async(db: AsyncSession, job_id: UUID, **values: Any) -> None:
    """Write what the job has done so far and commit it, for the screen to read.

    The commit also carries the rows imported since the last report, because
    the import itself never commits.
    """
    await db.execute(
        update(ItemImportJob)
        .where(ItemImportJob.id == job_id)
        .values(**values, updated_at=datetime.now(UTC))
    )
    await db.commit()


#: What a job does with the session it owns: run the import, tell the callback
#: how many steps are done, and return the summary a synchronous import answers.
Work = Callable[
    [AsyncSession, Callable[[int], Awaitable[None]]], Awaitable[dict[str, Any]]
]


def _sheet_work(
    *,
    file_content: bytes,
    filename: str,
    mapping: dict[str, Any],
    user: UserContextDTO,
    create_missing_locations: bool,
    create_missing_categories: bool,
    on_label_match: LabelMatch,
    location_slash: LocationSlash = 'path',
    count_as_one: bool = False,
) -> Work:
    async def work(
        db: AsyncSession, on_batch: Callable[[int], Awaitable[None]]
    ) -> dict[str, Any]:
        return await import_items(
            db=db,
            file_content=file_content,
            filename=filename,
            mapping=mapping,
            user=user,
            create_missing_locations=create_missing_locations,
            create_missing_categories=create_missing_categories,
            on_label_match=on_label_match,
            on_batch=on_batch,
            location_slash=location_slash,
            count_as_one=count_as_one,
        )

    return work


async def run_job_async(
    job_id: UUID,
    session_factory: SessionFactory,
    *,
    work: Work | None = None,
    **sheet: Any,
) -> None:
    """Run the import and write what happened onto the job.

    ``work`` is the import to run; without it the job imports the sheet the
    remaining arguments describe (:func:`_sheet_work`). The task owns its
    session and commits its own transactions.
    """
    work = work or _sheet_work(**sheet)
    async with session_factory() as db:
        # The import as of the last committed batch: what a job that fails
        # afterwards has still written, and so what the journal is owed.
        kept: ImportRun | None = None

        async def on_batch(processed: int) -> None:
            nonlocal kept
            run = current_import()
            written = replace(run) if run is not None else None
            await _record_progress_async(db, job_id, processed=processed)
            kept = written

        try:
            result = await work(db, on_batch)
            outcome: dict[str, Any] = {
                'status': 'done',
                'processed': result['total'],
                'result': result,
            }
        except Exception as exc:  # the job is how the failure reaches the screen
            logger.exception('[import] job %s failed', job_id)
            await db.rollback()
            if kept is not None:
                await _journal_part_async(db, job_id, kept)
            # Only a refusal is written for the reader; any other exception
            # carries driver or parser text the screen must not show.
            reason = (
                str(exc)[:2000]
                if isinstance(exc, ServiceRejectionError)
                else _JOB_FAILED
            )
            outcome = {'status': 'failed', 'error': reason}
        await _record_progress_async(db, job_id, **outcome)


async def _journal_part_async(db: AsyncSession, job_id: UUID, run: ImportRun) -> None:
    """The journal entry of an import that stopped part way; the caller commits."""
    job = await db.get(ItemImportJob, job_id)
    if job is not None:
        await log_action_async(
            db,
            organization_id=job.organization_id,
            user_id=job.user_id,
            **run.journal_entry(),
        )


async def read_job_async(
    db: AsyncSession, user: UserContextDTO, job_id: UUID
) -> ItemImportJob:
    """The job the caller started, with a lost one reported as failed.

    A job whose worker was restarted would read ``running`` for ever, so one
    that has not moved for :data:`STALE_AFTER` is marked failed on the first
    read after that (the request commits it).
    """
    job = await db.get(ItemImportJob, job_id)
    if (
        job is None
        or job.organization_id != user.organization_id
        or job.user_id != user.id
    ):
        raise EntityNotFoundError('import_job')
    lost_before = datetime.now(UTC) - STALE_AFTER
    if job.status == 'running' and job.updated_at < lost_before:
        # Decided again under the row's lock: a worker committing its outcome
        # right now is waited for, and its word stands.
        await db.execute(
            update(ItemImportJob)
            .where(
                ItemImportJob.id == job_id,
                ItemImportJob.status == 'running',
                ItemImportJob.updated_at < lost_before,
            )
            .values(status='failed', error=_JOB_INTERRUPTED)
        )
        await db.refresh(job)
    return job


def reader_reason(error: str | None, lang: Language | None = None) -> str | None:
    """The job's failure as a sentence in *lang* (the request's by default).

    The job holds either a refusal's sentence, in the language of the request
    that started it, or the key of a catalogued reason, translated here.
    """
    if error in (_JOB_FAILED, _JOB_INTERRUPTED):
        return get_error_message(error, lang or get_current_lang())
    return error
