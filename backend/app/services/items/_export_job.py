"""Exports that outgrew one request.

Writing a very large sheet takes minutes, longer than a phone or a proxy waits
on one request. Above :data:`INLINE_ROW_LIMIT` records the answer is therefore
a job: the screen reads it (:func:`read_job_async`) until it is done, then
fetches the file (:func:`read_file_async`).

The workbook is written by a process of its own
(:func:`app.services.items.export_service.write_workbook_file`): a thread would
take the interpreter from the event loop and slow the worker's other requests.
Such a process loads the application again, so one runs at a time
(:data:`WRITER_TURN`) and the other jobs wait for it.
The worker's task follows the process, reports progress and stores the file.
It owns the job's session, because the request's closes with the request. The
job row is committed before the answer goes out, so the first read finds it.
"""

from __future__ import annotations

import asyncio
import fcntl
import multiprocessing
import tempfile
from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import db_facade, worker_recycle
from app.core.contracts import UserContextDTO
from app.core.exceptions import (
    EntityNotFoundError,
)
from app.core.file_storage.errors import StoredFileNotFoundError
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger
from app.core.xlsx_export import XLSX_MEDIA_TYPE
from app.i18n._types import Language
from app.i18n.service import get_current_lang, get_error_message
from app.models.item_export_job import ItemExportJob

logger = get_logger(__name__)

#: Records a sheet may hold and still be written inside its request: a few
#: seconds, about what a job's process takes to start.
INLINE_ROW_LIMIT = 5_000

#: How long a running job may go without reporting before it counts as lost.
#: The task reports every :data:`REPORT_EVERY_SECONDS` while it lives.
STALE_AFTER = timedelta(minutes=5)

#: Seconds between two reports of how far the sheet has got.
REPORT_EVERY_SECONDS = 2.0

#: How long a job and its workbook are kept after the job started; the daily
#: table retention deletes them after that.
KEEP_FOR = timedelta(days=1)

#: The file whose lock a job holds while its process writes. It is in the
#: container's own temporary directory: the workers sharing one memory limit
#: take turns, and the lock goes with a worker that dies.
WRITER_TURN = Path(tempfile.gettempdir()) / 'inventari-export-writer.lock'

#: Tasks the event loop only holds weakly; kept here until they finish.
_running: set[asyncio.Task[None]] = set()

#: The catalogued reasons a job keeps in ``error``; :func:`reader_reason`
#: turns them into the reader's language.
_JOB_FAILED = 'export_job_failed'
_JOB_INTERRUPTED = 'export_job_interrupted'

#: A fresh interpreter for every process: a fork would copy the worker's
#: event loop, its open connections and its threads.
_PROCESSES = multiprocessing.get_context('spawn')

SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]

#: The body of the writing process, called with the database URL, the path to
#: write the workbook to and a shared integer to add one to per record. It
#: must pickle: a module-level function, or a ``functools.partial`` of one
#: over picklable arguments.
WorkbookWriter = Callable[[str, str, Any], None]


async def start_job_async(
    db: AsyncSession, user: UserContextDTO, total: int
) -> ItemExportJob:
    """Record the job. The caller commits it before the task is spawned."""
    assert user.organization_id is not None
    job = ItemExportJob(
        organization_id=user.organization_id, user_id=user.id, total=total
    )
    db.add(job)
    await db.flush()
    return job


def spawn(
    job_id: UUID, session_factory: SessionFactory, write: WorkbookWriter
) -> asyncio.Task[None]:
    """Write the workbook in the background; the job row carries the outcome."""
    task = asyncio.create_task(run_job_async(job_id, session_factory, write))
    _running.add(task)
    worker_recycle.hold_until_done(task)
    task.add_done_callback(_running.discard)
    return task


async def _record_async(db: AsyncSession, job_id: UUID, **values: Any) -> None:
    """Write how far the job has got, or how it ended, and commit it."""
    await db.execute(
        update(ItemExportJob)
        .where(ItemExportJob.id == job_id)
        .values(**values, updated_at=datetime.now(UTC))
    )
    await db.commit()


def file_path_of(job: ItemExportJob) -> str:
    """Where a job's workbook is stored: under its organization, by its id."""
    return f'{job.organization_id}/exports/{job.id}.xlsx'


def _database_url() -> str:
    """The database the worker reads, spelled for a process to connect to it."""
    with db_facade.SessionLocal() as db:
        url: str = db.get_bind().url.render_as_string(hide_password=False)
    return url


@asynccontextmanager
async def _writer_turn_async(db: AsyncSession, job_id: UUID) -> AsyncIterator[None]:
    """Wait for :data:`WRITER_TURN` and hold it.

    The job reports while it waits, so it does not read as lost.
    """
    with WRITER_TURN.open('a') as turn:  # closing the file gives the turn up
        while True:
            try:
                fcntl.flock(turn, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                await asyncio.sleep(REPORT_EVERY_SECONDS)
                await _record_async(db, job_id)
        yield


async def _write_in_a_process_async(
    db: AsyncSession, job_id: UUID, total: int, write: WorkbookWriter
) -> bytes:
    """Run *write* in a process of its own and return the workbook it wrote.

    The process starts once no other export's is running. The task reports every :data:`REPORT_EVERY_SECONDS`, which also keeps a
    long job from reading as lost. A process that ends without a workbook
    raises.
    """
    steps = _PROCESSES.Value('q', 0, lock=False)
    with tempfile.TemporaryDirectory(prefix='export-') as folder:
        path = str(Path(folder) / 'workbook.xlsx')
        # Daemonic: a worker that stops takes its unfinished export with it,
        # and the job then reads as interrupted.
        writer = _PROCESSES.Process(
            target=write, args=(_database_url(), path, steps), daemon=True
        )
        async with _writer_turn_async(db, job_id):
            writer.start()
            try:
                while writer.is_alive():
                    await asyncio.sleep(REPORT_EVERY_SECONDS)
                    done = min(total, steps.value)
                    await _record_async(db, job_id, processed=done)
            finally:  # the turn is not given up under a running process
                if writer.is_alive():
                    writer.kill()
                writer.join()
        if writer.exitcode != 0:
            raise RuntimeError(f'the export process ended with {writer.exitcode}')
        return await asyncio.to_thread(Path(path).read_bytes)


async def run_job_async(
    job_id: UUID, session_factory: SessionFactory, write: WorkbookWriter
) -> None:
    """Write the workbook, store it and write what happened onto the job.

    The task owns its session and commits its own transactions.
    """
    async with session_factory() as db:
        try:
            job = await db.get(ItemExportJob, job_id)
            if job is None:
                raise LookupError(f'export job {job_id} is not in the database')
            total, stored_at = job.total, file_path_of(job)
            workbook = await _write_in_a_process_async(db, job_id, total, write)
            await FileStorageService().save(
                stored_at, BytesIO(workbook), XLSX_MEDIA_TYPE
            )
            outcome: dict[str, Any] = {
                'status': 'done',
                'processed': total,
                'file_path': stored_at,
            }
        except Exception:  # the job is how the failure reaches the screen
            logger.exception('[export] job %s failed', job_id)
            await db.rollback()
            # The screen gets a catalogued reason, never driver or library text.
            outcome = {'status': 'failed', 'error': _JOB_FAILED}
        await _record_async(db, job_id, **outcome)


async def read_job_async(
    db: AsyncSession, user: UserContextDTO, job_id: UUID
) -> ItemExportJob:
    """The job the caller started, with a lost one reported as failed.

    A job whose worker was restarted would read ``running`` for ever, so one
    that has not moved for :data:`STALE_AFTER` is marked failed on the first
    read after that (the request commits it).
    """
    job = await db.get(ItemExportJob, job_id)
    if (
        job is None
        or job.organization_id != user.organization_id
        or job.user_id != user.id
    ):
        raise EntityNotFoundError('export_job')
    lost_before = datetime.now(UTC) - STALE_AFTER
    if job.status == 'running' and job.updated_at < lost_before:
        # Decided again under the row's lock: a worker committing its outcome
        # right now is waited for, and its word stands.
        await db.execute(
            update(ItemExportJob)
            .where(
                ItemExportJob.id == job_id,
                ItemExportJob.status == 'running',
                ItemExportJob.updated_at < lost_before,
            )
            .values(status='failed', error=_JOB_INTERRUPTED)
        )
        await db.refresh(job)
    return job


async def read_file_async(
    db: AsyncSession, user: UserContextDTO, job_id: UUID
) -> tuple[BytesIO, datetime]:
    """The workbook of the caller's finished job, and when it was asked for.

    A job that is not done, or is past :data:`KEEP_FOR`, is not found.
    """
    job = await read_job_async(db, user, job_id)
    if job.status != 'done' or not job.file_path:
        raise EntityNotFoundError('export_job')
    try:
        workbook = await FileStorageService().get(job.file_path)
    except StoredFileNotFoundError as exc:
        raise EntityNotFoundError('export_job') from exc
    return workbook, job.created_at


def reader_reason(error: str | None, lang: Language | None = None) -> str | None:
    """The job's failure as a sentence in *lang* (the request's by default)."""
    if error in (_JOB_FAILED, _JOB_INTERRUPTED):
        return get_error_message(error, lang or get_current_lang())
    return error
