"""The rows an import refused, as a file the reader corrects and uploads.

It has the upload's columns plus the reason, in the upload's format and
delimiter, so a second attempt maps the same way and adds only what the first
did not.
"""

from __future__ import annotations

import base64
import csv
import io
from pathlib import PurePath
from typing import Any

import pandas as pd

from app.core.export_hygiene import defuse
from app.core.import_sheet import CSV_DELIMITER_ATTR, SheetColumns
from app.core.xlsx_export import write_rows_xlsx
from app.i18n.service import get_current_lang, get_error_message
from app.schemas._common import RefusedRowsFile

__all__ = ['RefusedRowsFile', 'refused_rows_file']

_SUFFIX = '-refused'


def refused_rows_file(
    df: pd.DataFrame,
    errors: list[dict[str, Any]],
    filename: str,
    sheet: SheetColumns | None = None,
) -> dict[str, str] | None:
    """The refused rows of *df* as a :class:`RefusedRowsFile`, or ``None``.

    *errors* number the data rows from 1. An import that read dates or numbers
    by the whole column passes the *sheet* it read them with. A dict, so a
    background job can keep it in its result.
    """
    reasons: dict[int, list[str]] = {}
    for error in errors:
        reasons.setdefault(error['row'] - 1, []).append(error['error'])
    if not reasons:
        return None
    reason_column = get_error_message('import_reason_column', get_current_lang())
    # A file that already went round has the column: write it anew.
    columns = [column for column in df.columns if str(column) != reason_column]
    header = [str(column) for column in columns] + [reason_column]
    refused = sorted(reasons)
    cells = df[columns].iloc[refused].to_numpy(dtype=object)
    rows = [
        [
            _cell(sheet, column, value)
            for column, value in zip(columns, values, strict=True)
        ]
        + ['; '.join(reasons[index])]
        for index, values in zip(refused, cells, strict=True)
    ]

    name = PurePath(filename or 'import.csv')
    stem = name.stem.removesuffix(_SUFFIX) + _SUFFIX
    if name.suffix.lower() == '.csv':
        extension = 'csv'
        content = _delimited(header, rows, df.attrs.get(CSV_DELIMITER_ATTR, ','))
    else:
        extension = 'xlsx'
        with write_rows_xlsx(header, rows, sheet_name='Refused') as workbook:
            content = workbook.read()
    return RefusedRowsFile(
        filename=f'{stem}.{extension}',
        content_base64=base64.b64encode(content).decode('ascii'),
    ).model_dump()


def _cell(sheet: SheetColumns | None, column: str, value: Any) -> str | None:
    if pd.isna(value):
        return None
    restated = sheet.restate(value, column) if sheet else None
    return str(value) if restated is None else restated


def _delimited(header: list[str], rows: list[list[Any]], delimiter: str) -> bytes:
    """*rows* as delimited text a spreadsheet opens as UTF-8.

    Every cell, header included, is user text and defused; the import strips
    the added tab.
    """
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=delimiter)
    writer.writerows([defuse(value) for value in row] for row in [header, *rows])
    return buffer.getvalue().encode('utf-8-sig')
