# architecture: core_service_direct_db
"""How long the tables that would otherwise only grow keep their rows.

One daily run, one window per kind of row (``docs/SCALING.md`` lists every
growing table). Only rows that have finished their work qualify: an unpublished
event and mail still on its way stay however old they are. The windows apply to
the whole installation, not per organization: these rows are the system's own
bookkeeping.
"""

from collections.abc import Awaitable, Callable
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, CursorResult, delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.file_storage.errors import StoredFileNotFoundError
from app.core.file_storage.service import FileStorageService
from app.core.idempotency import KEPT_FOR as IDEMPOTENCY_KEPT_FOR
from app.core.logging import get_logger
from app.models.email_job import EmailJob
from app.models.event_outbox import EventOutbox
from app.models.idempotency_key import IdempotencyKey
from app.models.item_export_job import ItemExportJob
from app.models.item_import_job import ItemImportJob
from app.models.notification import Notification
from app.models.organization_export_job import OrganizationExportJob
from app.models.public_request import PublicRequest
from app.services.email_jobs import _STATUS_FAILED, _STATUS_SENT
from app.services.items._export_job import KEEP_FOR as EXPORT_KEPT_FOR
from app.services.items._import_job import KEEP_FOR as IMPORT_KEPT_FOR
from app.services.organization_export._job import (
    KEEP_FOR as ORGANIZATION_EXPORT_KEPT_FOR,
)

logger = get_logger(__name__)

_BATCH_SIZE = 5000


def _days_before_now(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


async def _delete_in_batches(
    db: AsyncSession, model: Any, *conditions: ColumnElement[bool]
) -> int:
    """Delete the matching rows in slices, committing each.

    Years of rows in one statement would be one long transaction. ``SKIP
    LOCKED`` keeps two nodes from waiting on each other when no Redis lock holds
    the tick to one of them; what one skips, the next run takes.
    """
    deleted = 0
    while True:
        batch = (
            select(model.id)
            .where(*conditions)
            .limit(_BATCH_SIZE)
            .with_for_update(skip_locked=True)
        )
        result = await db.execute(
            delete(model)
            .where(model.id.in_(batch))
            .execution_options(synchronize_session=False)
        )
        await db.commit()
        in_this_batch = result.rowcount if isinstance(result, CursorResult) else 0
        deleted += in_this_batch
        if in_this_batch < _BATCH_SIZE:
            return deleted


async def purge_published_outbox(db: AsyncSession) -> int:
    """Delete outbox rows published before the window.

    Nothing reads a published row again; the window only leaves a recent look
    at what was sent.
    """
    cutoff = _days_before_now(settings.EVENT_OUTBOX_RETENTION_DAYS)
    return await _delete_in_batches(db, EventOutbox, EventOutbox.published_at < cutoff)


async def purge_finished_email_jobs(db: AsyncSession) -> int:
    """Delete mail that was sent or gave up, once it is past the window.

    Counted from ``created_at``, the one date every row has; retries take only
    minutes.
    """
    cutoff = _days_before_now(settings.EMAIL_JOB_RETENTION_DAYS)
    return await _delete_in_batches(
        db,
        EmailJob,
        EmailJob.status.in_((_STATUS_SENT, _STATUS_FAILED)),
        EmailJob.created_at < cutoff,
    )


async def purge_old_notifications(db: AsyncSession) -> int:
    """Delete read notifications past their window, unread ones past a longer one."""
    read_cutoff = _days_before_now(settings.NOTIFICATION_READ_RETENTION_DAYS)
    unread_cutoff = _days_before_now(settings.NOTIFICATION_UNREAD_RETENTION_DAYS)
    return await _delete_in_batches(
        db,
        Notification,
        or_(
            Notification.created_at < unread_cutoff,
            Notification.is_read.is_(True) & (Notification.created_at < read_cutoff),
        ),
    )


async def purge_due_public_requests(db: AsyncSession) -> int:
    """Delete requests from public pages, names included, after their module's day."""
    today = datetime.now(UTC).date()
    return await _delete_in_batches(
        db, PublicRequest, PublicRequest.delete_after < today
    )


async def purge_old_export_jobs(db: AsyncSession) -> int:
    """Delete export jobs a day after they started, each with its workbook.

    A workbook is a copy of the catalogue, kept only long enough to be fetched.
    Files go first; one already gone (another node on the same tick) does not
    keep the row.
    """
    started_before = datetime.now(UTC) - EXPORT_KEPT_FOR
    paths = await db.scalars(
        select(ItemExportJob.file_path).where(ItemExportJob.created_at < started_before)
    )
    storage = FileStorageService()
    for path in paths.all():
        if path is None:  # the job never finished: there is no file
            continue
        with suppress(StoredFileNotFoundError):
            await storage.delete(path)
    return await _delete_in_batches(
        db, ItemExportJob, ItemExportJob.created_at < started_before
    )


async def purge_old_organization_exports(db: AsyncSession) -> int:
    """Delete the copies of an organization's data past their time, each with
    its archive: it holds everything, so it is not left lying about."""
    asked_before = datetime.now(UTC) - ORGANIZATION_EXPORT_KEPT_FOR
    paths = await db.scalars(
        select(OrganizationExportJob.file_path).where(
            OrganizationExportJob.created_at < asked_before
        )
    )
    storage = FileStorageService()
    for path in paths.all():
        if path is None:  # the job never finished: there is no file
            continue
        with suppress(StoredFileNotFoundError):
            await storage.delete(path)
    return await _delete_in_batches(
        db, OrganizationExportJob, OrganizationExportJob.created_at < asked_before
    )


async def purge_old_import_jobs(db: AsyncSession) -> int:
    """Delete import jobs a week after they last moved, each with its answer.

    Aged from the last report, not the start: a running import reports every
    batch, so a job still for the whole window is finished or its worker is
    gone, even if it reads "running".
    """
    still_since = datetime.now(UTC) - IMPORT_KEPT_FOR
    return await _delete_in_batches(
        db, ItemImportJob, ItemImportJob.updated_at < still_since
    )


async def purge_expired_idempotency_keys(db: AsyncSession) -> int:
    """Delete the answers kept for idempotency keys once their keys expired.

    An expired key is read as absent already; this only stops the rows piling up.
    """
    written_before = datetime.now(UTC) - IDEMPOTENCY_KEPT_FOR
    return await _delete_in_batches(
        db, IdempotencyKey, IdempotencyKey.created_at < written_before
    )


_PURGES: tuple[tuple[str, Callable[[AsyncSession], Awaitable[int]]], ...] = (
    ('event_outbox', purge_published_outbox),
    ('email_jobs', purge_finished_email_jobs),
    ('notifications', purge_old_notifications),
    ('item_export_jobs', purge_old_export_jobs),
    ('organization_export_jobs', purge_old_organization_exports),
    ('item_import_jobs', purge_old_import_jobs),
    ('idempotency_keys', purge_expired_idempotency_keys),
    ('public_requests', purge_due_public_requests),
)


async def run_table_retention_once() -> None:
    """Scheduled-task entry point: trim each table on a session of its own.

    A table that fails is logged and waits for tomorrow's run; the others are
    still trimmed today.
    """
    from app.core import db_facade

    if db_facade.AsyncSessionLocal is None:
        return
    for table, purge in _PURGES:
        async with db_facade.AsyncSessionLocal() as db:
            try:
                deleted = await purge(db)
                if deleted:
                    logger.info('[table-retention] %s: deleted %d', table, deleted)
            except Exception:  # worker loop must never crash
                logger.exception('[table-retention] %s failed', table)
                await db.rollback()
