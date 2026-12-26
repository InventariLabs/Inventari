# architecture: core_service_direct_db
"""Writing an organization's records and uploaded files into one ZIP.

The records are read in one repeatable-read transaction, a few hundred at a
time, and the files one piece at a time, so the archive's size is bounded by the
disk and not by memory.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
import zipfile
from collections.abc import Iterator
from contextlib import aclosing
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, Text, cast, func, select

from app.core import db_facade
from app.core.file_storage.errors import StoredFileNotFoundError
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger
from app.core.module_registry import module_registry
from app.core.settings_validator import iter_secret_paths
from app.i18n._types import Language
from app.services.crypto_service import SENSITIVE_PATHS
from app.services.organization_export._readme import Contents, TableFile, readme
from app.services.organization_export._scope import (
    ExportedTable,
    plan_export,
    redact,
)

logger = get_logger(__name__)

#: Rows the database hands over at a time.
ROWS_PER_FETCH = 500

#: The folder, under an organization's, where its own archives are stored.
ARCHIVE_FOLDER = 'data-exports'

#: A row's JSON that may carry a secret and has to be looked into.
_MAY_HOLD_SECRET = re.compile(
    r'"enc:|(?:password|passwd|secret|token|api_?key|private_key|credential'
    r'|_enc|_sealed|hashed_)[^"]*"\s*:\s*"',
    re.IGNORECASE,
)


@dataclass
class Progress:
    """Records and files to write, and how many are in."""

    total: int = 0
    done: int = 0


def _blank(settings: Any, path: tuple[str, ...]) -> None:
    for segment in path[:-1]:
        settings = settings.get(segment) if isinstance(settings, dict) else None
    if isinstance(settings, dict) and settings.get(path[-1]):
        settings[path[-1]] = None


def _secret_paths() -> Iterator[tuple[str, ...]]:
    """Where an organization's settings keep secrets, plain ones of old included."""
    yield from SENSITIVE_PATHS
    for module in module_registry.get_all():
        try:
            schema = module.get_settings_schema()
        except Exception:  # a module's own code; its sealed values still go
            logger.exception('[data-export] settings schema of a module failed')
            continue
        for path in iter_secret_paths(schema or {}):
            yield (f'module:{module.metadata.name}', *path)


def _without_secrets(table: str, line: str) -> str:
    """A row's JSON on one line, with the secrets inside its documents gone."""
    # A json column keeps its own line breaks; they are only ever spacing.
    line = line.replace('\n', ' ').replace('\r', ' ')
    if _MAY_HOLD_SECRET.search(line):
        line = redact(line)
    if table != 'organizations':
        return line
    row = json.loads(line)
    for path in _secret_paths():
        _blank(row.get('settings'), path)
    return json.dumps(row, ensure_ascii=False)


def _write_table(
    connection: Connection,
    archive: zipfile.ZipFile,
    table: ExportedTable,
    organization_id: UUID,
    progress: Progress,
) -> None:
    exported = table.rows().subquery('exported_row')
    lines = connection.execute(
        select(cast(func.row_to_json(exported.table_valued()), Text)),
        {'org': organization_id},
        execution_options={'yield_per': ROWS_PER_FETCH},
    ).scalars()
    with archive.open(f'data/{table.name}.jsonl', 'w', force_zip64=True) as entry:
        for line in lines:
            entry.write(_without_secrets(table.name, line).encode() + b'\n')
            progress.done += 1


def _write_records(
    archive: zipfile.ZipFile,
    organization_id: UUID,
    files: int,
    progress: Progress,
) -> Contents:
    """Every record of the organization, as of one moment."""
    with db_facade.SessionLocal() as session:
        engine = session.get_bind()
    with engine.connect().execution_options(
        isolation_level='REPEATABLE READ', postgresql_readonly=True
    ) as connection:
        plan = plan_export(connection)
        counted = [
            (
                table,
                connection.execute(
                    table.count(), {'org': organization_id}
                ).scalar_one(),
            )
            for table in plan.tables
        ]
        progress.total = sum(rows for _, rows in counted) + files
        contents = Contents(str(organization_id), left_out=plan.left_out)
        for table, rows in counted:
            if not rows:
                continue
            _write_table(connection, archive, table, organization_id, progress)
            contents.tables.append(
                TableFile(table.name, rows, table.omitted, table.references)
            )
    return contents


async def _uploaded_files(organization_id: UUID) -> list[str]:
    """The organization's uploads, without the downloads prepared from them."""
    folder = f'{organization_id}/'
    return [
        path
        for path in await FileStorageService().list_files(folder)
        if not path.startswith(f'{folder}{ARCHIVE_FOLDER}/')
        and not (path.startswith(f'{folder}exports/') and path.endswith('.xlsx'))
    ]


async def _write_file(archive: zipfile.ZipFile, path: str, name: str) -> None:
    """Copy one stored file into the archive as *name*."""
    async with aclosing(FileStorageService().iter_chunks(path)) as chunks:
        first = await anext(chunks, b'')
        # Photos and documents are compressed already.
        info = zipfile.ZipInfo(name, date_time=time.localtime()[:6])
        with archive.open(info, 'w', force_zip64=True) as entry:
            await asyncio.to_thread(entry.write, first)
            async for chunk in chunks:
                await asyncio.to_thread(entry.write, chunk)


async def write_archive(
    organization_id: UUID, target: Path, lang: Language, progress: Progress
) -> None:
    """Write the organization's copy to *target*, reporting into *progress*."""
    paths = await _uploaded_files(organization_id)
    with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        contents = await asyncio.to_thread(
            _write_records, archive, organization_id, len(paths), progress
        )
        for path in paths:
            name = f'files/{path.removeprefix(f"{organization_id}/")}'
            try:
                await _write_file(archive, path, name)
                contents.files += 1
            except StoredFileNotFoundError:  # deleted while the copy was made
                contents.missing_files.append(name)
            progress.done += 1
        archive.writestr('README.md', readme(contents, lang))
