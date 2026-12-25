"""The file import in flight, so that what it writes can say so.

A row an import creates or changes goes through the same writers a form, an
API call and an assistant go through. The import therefore travels beside the
call rather than through it, the way the API key does (``audit_actor``): the
importer opens :func:`import_run`, and the history, the journal and the
movement writer ask :func:`current_import`. A background job runs the importer
in its own task, so the run it opens is its own.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import TypedDict
from uuid import UUID, uuid4

from app.core.contracts import AuditAction, AuditTargetType

#: The key a journal entry's ``meta_data`` names the imported file under.
IMPORT_KEY = 'import'


class ImportJournalEntry(TypedDict):
    """The arguments ``log_action_async`` takes for a whole import."""

    action: AuditAction
    target_type: AuditTargetType
    target_id: UUID
    snapshot: dict[str, object]


@dataclass
class ImportRun:
    """One import of one file, and what has become of its rows so far."""

    filename: str
    #: What the import does with a row naming stock already held.
    mode: str
    created: int = 0
    updated: int = 0
    skipped: int = 0
    failed: int = 0

    def snapshot(self) -> dict[str, object]:
        """What the import did, as the journal keeps it."""
        return {
            'name': self.filename,
            'mode': self.mode.upper(),
            'created': self.created,
            'updated': self.updated,
            'skipped': self.skipped,
            'failed': self.failed,
        }

    def journal_entry(self) -> ImportJournalEntry:
        """The one journal entry the whole import gets, beside its rows' own."""
        return {
            'action': AuditAction.IMPORT,
            'target_type': AuditTargetType.IMPORT,
            'target_id': uuid4(),
            'snapshot': self.snapshot(),
        }


_running: ContextVar[ImportRun | None] = ContextVar('import_run', default=None)


@contextmanager
def import_run(filename: str, mode: str) -> Iterator[ImportRun]:
    """Mark everything written inside the block as this file's import."""
    run = ImportRun(filename=filename, mode=mode)
    token = _running.set(run)
    try:
        yield run
    finally:
        _running.reset(token)


def current_import() -> ImportRun | None:
    """The import that is writing, or ``None`` outside one."""
    return _running.get()
