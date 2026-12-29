# architecture: core_service_direct_db
"""The backups the ``db-backup`` service makes, as the application sees them.

The two share a small volume (``BACKUP_STATUS_DIR``) and nothing else: the
service writes there what it keeps, and the application may only leave an order
for a backup. The backups themselves never reach this process, and putting one
back stays a procedure run on the server (DEPLOYMENT.md, "Putting a backup
back"). ``docker/backup/backup.sh`` is the other half of the format.

Nothing here is open to modules: what a backup holds is the whole installation.
"""

import asyncio
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import get_args
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core import db_facade
from app.core.exceptions import ConflictRejectionError
from app.core.logging import get_logger
from app.i18n.service import SUPPORTED_LANGUAGES, get_error_message
from app.models.notification import Notification
from app.schemas.backups import (
    BackupFailure,
    BackupOut,
    BackupPeriod,
    BackupsOut,
)
from app.services.notification_service import notification_service

logger = get_logger(__name__)

#: A day and the margin a slow run needs, as in the service's own healthcheck
#: (docker-compose.prod.yml).
STOPPED_AFTER = timedelta(hours=26)
#: The service touches its sign of life every 30 seconds.
_SILENT_AFTER = timedelta(minutes=2)
_REMIND_AFTER = timedelta(days=7)
CHECK_INTERVAL = timedelta(hours=1)

_WARNING = 'backup_problem'
_LINK = '/settings/backups'
_KEPT_FILE = re.compile(r'-(\d+)\.(sql|tar)\.gz(?:\.age)?$')
_RECORD = re.compile(r'-(\d+)\.txt$')
_COUNTS = ('files', 'people', 'products', 'stock_records')


def _time(seconds: str | float) -> datetime:
    return datetime.fromtimestamp(float(seconds), UTC)


def _written_at(path: Path) -> datetime | None:
    try:
        return _time(path.stat().st_mtime)
    except OSError:
        return None


def _text(path: Path) -> str:
    try:
        return path.read_text(encoding='utf-8')
    except OSError:
        return ''


def _failure(line: str) -> BackupFailure | None:
    match line.split():
        case ['database' | 'files' as part, since]:
            return BackupFailure(part=part, since=_time(since))
    return None


class _Catalogue:
    """The service's list, one line a fact (``report`` in ``backup.sh``)."""

    def __init__(self, text: str) -> None:
        self.is_encrypted = False
        self.verified_at: datetime | None = None
        #: (folder, period) -> 'sql' or 'tar' -> (written at, bytes)
        self._files: dict[tuple[str, str], dict[str, tuple[datetime, int]]] = {}
        self._records: dict[tuple[str, str], dict[str, int]] = {}
        for line in text.splitlines():
            match line.split('\t'):
                case ['encrypted']:
                    self.is_encrypted = True
                case ['verified', at]:
                    self.verified_at = datetime.fromisoformat(at)
                case ['file', folder, size, at, name]:
                    self._add_file(folder, name, _time(at), int(size))
                case ['contents', folder, name, record]:
                    self._add_record(folder, name, record)

    def _add_file(self, folder: str, name: str, at: datetime, size: int) -> None:
        if found := _KEPT_FILE.search(name):
            kept = self._files.setdefault((folder, found[1]), {})
            # A plain and an encrypted one of the same day: the newer counts.
            kept[found[2]] = max(kept.get(found[2], (at, size)), (at, size))

    def _add_record(self, folder: str, name: str, record: str) -> None:
        if found := _RECORD.search(name):
            pairs = (entry.split('=') for entry in record.split())
            self._records[folder, found[1]] = {key: int(value) for key, value in pairs}

    def backups(self) -> list[BackupOut]:
        """One entry a run, however many folders keep it, newest first."""
        runs: dict[datetime, BackupOut] = {}
        for period in get_args(BackupPeriod):
            for (folder, stamp), kept in self._files.items():
                if folder != period or 'sql' not in kept:
                    continue
                record = self._records.get((folder, stamp), {})
                written_at, size = kept['sql']
                # The copies of one run are links to one file and share its
                # time; where the disk makes real copies, the record has it.
                taken_at = _time(record['taken_at']) if record else written_at
                if taken_at in runs:
                    runs[taken_at].kept_as.append(period)
                    continue
                counts = {key: record.get(key) for key in _COUNTS}
                runs[taken_at] = BackupOut(
                    taken_at=taken_at,
                    kept_as=[period],
                    database_bytes=size,
                    files_bytes=kept['tar'][1] if 'tar' in kept else None,
                    **counts,
                )
        return sorted(runs.values(), key=lambda run: run.taken_at, reverse=True)


def _read(now: datetime) -> BackupsOut:
    if not settings.BACKUP_STATUS_DIR:
        return BackupsOut()
    folder = Path(settings.BACKUP_STATUS_DIR)
    if not folder.is_dir():
        return BackupsOut()
    catalogue = _Catalogue(_text(folder / 'catalogue'))
    backups = catalogue.backups()
    alive_at = _written_at(folder / 'alive')
    is_responding = alive_at is not None and now - alive_at < _SILENT_AFTER
    # Before the first backup the volume's own age counts, so an installation
    # is not warned while it starts.
    newest = backups[0].taken_at if backups else _written_at(folder)
    return BackupsOut(
        is_set_up=True,
        is_responding=is_responding,
        is_ordered=(folder / 'requests' / 'now').exists(),
        # A service that died in the middle of a run left its mark behind.
        is_running=is_responding and (folder / 'running').exists(),
        is_stopped=newest is not None and now - newest > STOPPED_AFTER,
        failure=_failure(_text(folder / 'failed')),
        is_encrypted=catalogue.is_encrypted,
        restore_checked_at=catalogue.verified_at,
        files_are_elsewhere=settings.FILE_STORAGE_BACKEND != 'local',
        backups=backups,
    )


async def read_async() -> BackupsOut:
    return await asyncio.to_thread(_read, datetime.now(UTC))


async def order_async(actor_id: UUID) -> BackupsOut:
    """Ask the service for a backup now; it looks for orders every few seconds."""
    state = await read_async()
    if not state.is_responding:
        raise ConflictRejectionError('backup_service_silent')
    if state.is_running:
        raise ConflictRejectionError('backup_already_ordered')
    order = Path(settings.BACKUP_STATUS_DIR or '') / 'requests' / 'now'
    try:
        await asyncio.to_thread(order.touch, exist_ok=False)
    except FileExistsError as exc:
        raise ConflictRejectionError('backup_already_ordered') from exc
    logger.info('[backups] ordered by user %s', actor_id)
    return await read_async()


def _in_every_language(key: str) -> dict[str, str]:
    return {str(lang): get_error_message(key, lang) for lang in SUPPORTED_LANGUAGES}


async def warn_async(
    db: AsyncSession, state: BackupsOut, now: datetime
) -> list[Notification]:
    """Tell the superusers that backups stopped or fail, and again weekly.

    One warning stands for the whole problem, read or not: reading it mends
    nothing. A problem that comes back after a good backup is a new one.
    """
    since = now - _REMIND_AFTER
    if state.is_stopped:
        problem = 'backup_stopped'
        if state.backups:
            since = max(since, state.backups[0].taken_at)
    elif state.failure:
        problem = f'backup_{state.failure.part}_failed'
        since = max(since, state.failure.since)
    else:
        return []
    told = await db.scalar(
        select(Notification.id)
        .where(
            Notification.created_at >= since,
            Notification.meta_data['type'].as_string() == _WARNING,
            Notification.meta_data['problem'].as_string() == problem,
        )
        .limit(1)
    )
    if told is not None:
        return []
    logger.warning('[backups] %s', problem)
    return await notification_service.notify_superusers_async(
        db,
        title=_in_every_language(f'{problem}_title'),
        content=_in_every_language(f'{problem}_content'),
        type='error',
        link=_LINK,
        meta_data={'type': _WARNING, 'problem': problem},
    )


async def run_backup_check_once() -> None:
    """The hourly job: warn when the backups have stopped or fail."""
    if db_facade.AsyncSessionLocal is None:
        return
    state = await read_async()
    if not state.is_set_up:
        return
    async with db_facade.AsyncSessionLocal() as db:
        written = await warn_async(db, state, datetime.now(UTC))
        notices = [notification_service.to_dto(row) for row in written]
        await db.commit()
        await notification_service.publish_async(db, notices)
