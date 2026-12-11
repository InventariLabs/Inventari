"""Turn a table into a downloadable sheet, once.

Two exports now write XLSX — the item list and the movement ledger — and
both need the same three things: the openpyxl writer, the formula-injection
defusing that must never be forgotten (see :mod:`app.core.export_hygiene`),
and a filename with a date in it. Copying that into the second export is how
the second export ends up without the defusing.
"""

from __future__ import annotations

import asyncio
import io
import math
import multiprocessing
import os
import re
import tempfile
from collections.abc import Iterable, Iterator, Sequence
from contextlib import suppress
from datetime import datetime
from typing import IO, Any

import pandas as pd
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell

from app.core.async_utils import run_sync_in_thread
from app.core.export_hygiene import defuse_worksheet, is_formula_like

XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

#: Rows a sheet takes before the next one starts. A sheet holds at most
#: 1 048 576 rows (``This sheet is too large!``), the header is one of them,
#: and the margin keeps a reader's own header or total row from overflowing it.
MAX_ROWS_PER_SHEET = 1_000_000

#: How much of the finished workbook one read of the response takes.
_STREAM_CHUNK = 64 * 1024

#: What a workbook's XML has no place for: the control characters other than
#: tab, line feed and carriage return, and U+FFFE and U+FFFF. openpyxl raises
#: on the former and writes the latter into a file nothing can open.
_UNWRITABLE = re.compile('[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]')

#: A fresh interpreter for a workbook long enough to go to a process: writing
#: a sheet is Python from the first row to the last, and on a thread it still
#: holds the interpreter the event loop needs. A fork would copy the worker's
#: loop, its connections and its threads.
_PROCESSES = multiprocessing.get_context('spawn')

#: How often a request checks whether its workbook process has ended. Short,
#: because the request waits for the file; the process reports no progress.
_PROCESS_POLL_SECONDS = 0.05

#: Rows a workbook may hold and still be written on a thread of the worker.
#: A process takes about as long to start as a sheet this size takes to
#: write; a longer sheet keeps the interpreter for seconds, which a thread
#: still shares with the event loop.
THREAD_ROW_LIMIT = 5_000


def _writable(value: Any) -> Any:
    """*value* without the characters of its text that no cell can hold."""
    return _UNWRITABLE.sub('', value) if isinstance(value, str) else value


def _writable_table(table: pd.DataFrame) -> pd.DataFrame:
    """*table* with :func:`_writable` applied to its cells and its header."""
    # A regex replacement touches only text and leaves each column its type.
    cells = table.replace(_UNWRITABLE, '', regex=True)
    return cells.rename(columns=_writable)


def _as_written(number: float) -> str:
    """*number* as the text a cell stores: what the screen showed for it.

    openpyxl writes a float with sixteen significant digits, and sixteen
    spell the double nearest to 95.35 as 95.34999999999999 — the text a CSV
    conversion, a script or the file itself then shows beside a screen and a
    printout that said 95.35. Fifteen is what a spreadsheet keeps, and
    fifteen read the same double back for every figure typed with up to
    fifteen digits; a double they cannot carry is written in full instead.
    """
    text = f'{number:.15g}'
    return text if float(text) == number else repr(float(number))


def _write_numbers_as_written(worksheet: Any) -> None:
    """Store every finite float of *worksheet* as :func:`_as_written` spells it.

    The cell stays a number — the text is what the file stores for it, and
    a spreadsheet reads the same double back.
    """
    for row in worksheet.iter_rows():
        for cell in row:
            if isinstance(cell.value, float) and math.isfinite(cell.value):
                cell.value = _as_written(cell.value)
                cell.data_type = 'n'


def _write_table(
    df: pd.DataFrame,
    target: IO[bytes] | str,
    *,
    sheet_name: str,
    readme: pd.DataFrame | None,
    readme_sheet: str,
) -> None:
    """Write *df*, defused, to *target* — a path or a file open for writing."""
    with pd.ExcelWriter(target, engine='openpyxl') as writer:
        _writable_table(df).to_excel(writer, index=False, sheet_name=sheet_name)
        # Every text column here came from a user at some point; openpyxl
        # would type a leading '=' as a formula.
        defuse_worksheet(writer.sheets[sheet_name])
        _write_numbers_as_written(writer.sheets[sheet_name])
        if readme is not None:
            _writable_table(readme).to_excel(
                writer, index=False, sheet_name=readme_sheet
            )
            defuse_worksheet(writer.sheets[readme_sheet])


def to_xlsx_response(
    df: pd.DataFrame,
    *,
    sheet_name: str,
    filename_stem: str,
    readme: pd.DataFrame | None = None,
    readme_sheet: str = 'Read me',
) -> StreamingResponse:
    """One data sheet, defused, as an attachment named after today.

    A route on the event loop calls :func:`xlsx_response_async` instead: this
    function writes the whole workbook before it answers.

    ``readme`` is an optional second sheet for what the data sheet cannot
    say about itself — which of its columns come back on import, say.
    """
    output = io.BytesIO()
    _write_table(
        df,
        output,
        sheet_name=sheet_name,
        readme=readme,
        readme_sheet=readme_sheet,
    )
    output.seek(0)
    filename = f'{filename_stem}_{datetime.now().strftime("%Y%m%d_%H%M")}.xlsx'
    return StreamingResponse(
        output,
        media_type=XLSX_MEDIA_TYPE,
        headers={'Content-Disposition': f'attachment; filename={filename}'},
    )


def _write_table_to_path(
    path: str,
    df: pd.DataFrame,
    sheet_name: str,
    readme: pd.DataFrame | None,
    readme_sheet: str,
) -> None:
    """The body of a workbook process: write *df* to *path*."""
    _write_table(
        df,
        path,
        sheet_name=sheet_name,
        readme=readme,
        readme_sheet=readme_sheet,
    )


def _open_and_unlink(path: str) -> IO[bytes]:
    """Open *path* for reading and drop its name; the open file still reads."""
    try:
        return open(path, 'rb')
    finally:
        os.unlink(path)


async def xlsx_response_async(
    df: pd.DataFrame,
    *,
    sheet_name: str,
    filename_stem: str,
    readme: pd.DataFrame | None = None,
    readme_sheet: str = 'Read me',
) -> StreamingResponse:
    """Like :func:`to_xlsx_response`, written off the event loop.

    ``to_excel`` holds the interpreter from the first row to the last, so on
    the event loop it stops every other request of the worker until the
    workbook is ready. A sheet within :data:`THREAD_ROW_LIMIT` is written on
    a thread; a longer one goes to a process of its own, where the sheet does
    not share the interpreter with the loop at all. Either way the request
    waits for the file, not for the interpreter. The frame reaches that
    process on a thread as well: starting it pickles the frame into the
    child's pipe, and a long frame takes about a second to write there. A
    workbook from a process is streamed from a temporary file that disappears
    once the response has it open.
    """
    if len(df) <= THREAD_ROW_LIMIT:
        return await run_sync_in_thread(
            lambda: to_xlsx_response(
                df,
                sheet_name=sheet_name,
                filename_stem=filename_stem,
                readme=readme,
                readme_sheet=readme_sheet,
            )
        )
    handle, path = tempfile.mkstemp(prefix='inventari-', suffix='.xlsx')
    os.close(handle)
    writer = _PROCESSES.Process(
        target=_write_table_to_path,
        args=(path, df, sheet_name, readme, readme_sheet),
        daemon=True,
    )
    try:
        # start() pickles the frame and writes it into the child's pipe; for a
        # long frame that is about a second, and on the loop every request of
        # the worker would wait for the child to read it.
        await run_sync_in_thread(writer.start)
        while writer.is_alive():
            await asyncio.sleep(_PROCESS_POLL_SECONDS)
        if writer.exitcode != 0:
            raise RuntimeError(f'the spreadsheet process ended with {writer.exitcode}')
        workbook = await asyncio.to_thread(_open_and_unlink, path)
    finally:
        if writer.is_alive():
            writer.terminate()
            writer.join()
        with suppress(FileNotFoundError):
            os.unlink(path)
    return xlsx_file_response(workbook, filename_stem=filename_stem)


def _defused(sheet: Any, value: Any) -> Any:
    """The cell for *value*, typed as text when a spreadsheet would run it.

    Text loses what no cell can hold (:func:`_writable`), and a float is
    written as :func:`_as_written` spells it, as the table export writes both.
    """
    value = _writable(value)
    if isinstance(value, float) and math.isfinite(value):
        number = WriteOnlyCell(sheet, value=_as_written(value))
        number.data_type = 'n'
        return number
    if not is_formula_like(value):
        return value
    cell = WriteOnlyCell(sheet, value=value)
    cell.data_type = 's'
    cell.quotePrefix = True
    return cell


def _stream_and_close(file: IO[bytes]) -> Iterator[bytes]:
    try:
        while chunk := file.read(_STREAM_CHUNK):
            yield chunk
    finally:
        file.close()


def xlsx_file_response(
    file: IO[bytes], *, filename_stem: str, made_at: datetime | None = None
) -> StreamingResponse:
    """A finished workbook in *file* as an attachment, closed once it is sent.

    The name carries when the workbook was made, now unless *made_at* says.
    """
    filename = (
        f'{filename_stem}_{(made_at or datetime.now()).strftime("%Y%m%d_%H%M")}.xlsx'
    )
    return StreamingResponse(
        _stream_and_close(file),
        media_type=XLSX_MEDIA_TYPE,
        headers={'Content-Disposition': f'attachment; filename={filename}'},
    )


def rows_to_xlsx_response(
    columns: Sequence[str],
    rows: Iterable[Sequence[Any]],
    *,
    sheet_name: str,
    filename_stem: str,
    readme: pd.DataFrame | None = None,
    readme_sheet: str = 'Read me',
) -> StreamingResponse:
    """A sheet written row by row (:func:`write_rows_xlsx`) as an attachment."""
    return xlsx_file_response(
        write_rows_xlsx(
            columns,
            rows,
            sheet_name=sheet_name,
            readme=readme,
            readme_sheet=readme_sheet,
        ),
        filename_stem=filename_stem,
    )


def write_rows_xlsx(
    columns: Sequence[str],
    rows: Iterable[Sequence[Any]],
    *,
    sheet_name: str,
    readme: pd.DataFrame | None = None,
    readme_sheet: str = 'Read me',
) -> IO[bytes]:
    """A sheet written row by row, so its size does not decide the memory taken.

    :func:`to_xlsx_response` takes a table that is whole in memory and builds
    the workbook in memory too: at 100 000 products the worker grew until its
    container killed it. Here each row goes to a temporary file as it comes
    from *rows*, and the finished workbook is that file, returned at its
    start, so only one row at a time is held. A sheet that reaches
    :data:`MAX_ROWS_PER_SHEET` continues on the next, named
    ``<sheet_name> 2``, ``<sheet_name> 3`` and so on, each with the header.

    Cells are cleaned and defused the way :func:`to_xlsx_response` does it.
    """
    workbook = Workbook(write_only=True)
    sheets = 0

    def _start_sheet() -> Any:
        nonlocal sheets
        sheets += 1
        started = workbook.create_sheet(
            sheet_name if sheets == 1 else f'{sheet_name} {sheets}'
        )
        started.append([_defused(started, column) for column in columns])
        return started

    sheet = None
    written = 0
    for row in rows:
        if sheet is None or written >= MAX_ROWS_PER_SHEET:
            sheet = _start_sheet()
            written = 0
        sheet.append([_defused(sheet, value) for value in row])
        written += 1
    if sheet is None:  # an empty export still has its header
        _start_sheet()

    if readme is not None:
        notes = workbook.create_sheet(readme_sheet)
        notes.append([_defused(notes, column) for column in readme.columns])
        for note_row in readme.itertuples(index=False):
            notes.append([_defused(notes, value) for value in note_row])

    output = tempfile.TemporaryFile()
    workbook.save(output)
    output.seek(0)
    return output
