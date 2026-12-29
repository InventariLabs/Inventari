"""The installation's backups as its superuser reads them."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

BackupPart = Literal['database', 'files']
BackupPeriod = Literal['daily', 'weekly', 'monthly']


class BackupOut(BaseModel):
    """One backup. A count is None when the backup carries no record of it."""

    taken_at: datetime
    #: The schedules that keep this copy; it is deleted when the last one ends.
    kept_as: list[BackupPeriod]
    database_bytes: int
    #: None when the archive of the uploaded files is missing.
    files_bytes: int | None
    files: int | None
    people: int | None
    products: int | None
    stock_records: int | None


class BackupFailure(BaseModel):
    part: BackupPart = Field(description='What could not be copied.')
    since: datetime = Field(description='The first failure since the last success.')


class BackupsOut(BaseModel):
    #: False on an installation that runs no backup service of ours.
    is_set_up: bool = False
    #: Whether the backup service has shown a sign of life in the last minutes.
    is_responding: bool = False
    is_ordered: bool = False
    is_running: bool = False
    #: No backup for longer than a day and its margin.
    is_stopped: bool = False
    #: Set while the last run is a failed one.
    failure: BackupFailure | None = None
    is_encrypted: bool = False
    #: When a restore was last tried out with ``make backup-verify``.
    restore_checked_at: datetime | None = None
    #: The uploaded files are in S3, which these backups do not reach.
    files_are_elsewhere: bool = False
    #: Newest first.
    backups: list[BackupOut] = []
