"""A character a spreadsheet file cannot hold is left out of its cell.

Text pasted from a document or a PDF can carry control characters, and the
database keeps them. A workbook is XML, which has no place for them: the rest
of the text is written, and the sheet opens.
"""

import io
from collections.abc import Callable

import openpyxl
import pandas as pd
import pytest
from fastapi.responses import StreamingResponse

from app.core.xlsx_export import rows_to_xlsx_response, to_xlsx_response

_Writer = Callable[[pd.DataFrame, pd.DataFrame], StreamingResponse]


def _as_a_table(frame: pd.DataFrame, readme: pd.DataFrame) -> StreamingResponse:
    return to_xlsx_response(frame, sheet_name='S', filename_stem='t', readme=readme)


def _row_by_row(frame: pd.DataFrame, readme: pd.DataFrame) -> StreamingResponse:
    return rows_to_xlsx_response(
        list(frame.columns),
        frame.itertuples(index=False),
        sheet_name='S',
        filename_stem='t',
        readme=readme,
    )


async def _written(response: StreamingResponse) -> openpyxl.Workbook:
    body = b''.join([chunk async for chunk in response.body_iterator])
    return openpyxl.load_workbook(io.BytesIO(body))


@pytest.mark.parametrize('write', [_as_a_table, _row_by_row])
async def test_the_rest_of_the_text_is_written(write: _Writer) -> None:
    frame = pd.DataFrame(
        {
            'Na\x01me': ['Hex\x00 bo\x01lt\x1f', 'two\tcells\nlines\x0b'],
            'Note': ['￾edge￿', 'zażółć 🔩'],
        }
    )
    readme = pd.DataFrame({'Column': ['Na\x01me']})

    workbook = await _written(write(frame, readme))

    assert list(workbook['S'].values) == [
        ('Name', 'Note'),
        ('Hex bolt', 'edge'),
        ('two\tcells\nlines', 'zażółć 🔩'),
    ]
    assert list(workbook['Read me'].values) == [('Column',), ('Name',)]


@pytest.mark.parametrize('write', [_as_a_table, _row_by_row])
async def test_a_formula_behind_a_control_character_stays_text(write: _Writer) -> None:
    frame = pd.DataFrame({'Name': ['\x01=1+1']})

    workbook = await _written(write(frame, pd.DataFrame({'Column': ['Name']})))

    cell = workbook['S']['A2']
    assert (cell.value, cell.data_type) == ('=1+1', 's')
