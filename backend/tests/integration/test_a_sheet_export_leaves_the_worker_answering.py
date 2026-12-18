"""A spreadsheet export leaves the worker answering its other requests.

Writing a workbook is Python from the first row to the last: the 50,000-row
movement ledger takes seconds, and every request of that worker waits while
the sheet is written in the request body. The route hands the workbook to a
process of its own, so the list answers at its usual speed meanwhile.
"""

from __future__ import annotations

import asyncio
import io
import threading
import time
from datetime import UTC, datetime

import pandas as pd
import pytest
from httpx import AsyncClient

from app.api import stock_moves
from app.core import xlsx_export

pytestmark = [pytest.mark.integration]

_EXPORT = '/api/v1/stock-moves/export/xlsx'
_LIST = '/api/v1/stock-moves'

_COLUMNS = [
    'When',
    'Product',
    'Quantity',
    'Unit',
    'From',
    'To',
    'Batch',
    'Source',
    'Reference',
    'Who',
]


def _movements(rows: int) -> pd.DataFrame:
    """A workbook's worth of rows, as the export frame carries them."""
    when = datetime(2026, 1, 1, 12, 0, tzinfo=UTC).replace(tzinfo=None)
    return pd.DataFrame(
        [
            {
                'When': when,
                'Product': f'Product {index}',
                'Quantity': 1.25,
                'Unit': 'kg',
                'From': 'Receiving',
                'To': 'Shelf A',
                'Batch': f'LOT-{index}',
                'Source': 'document',
                'Reference': '00000000-0000-0000-0000-000000000000',
                'Who': 'A Person',
            }
            for index in range(rows)
        ],
        columns=_COLUMNS,
    )


class TestAWorkbookIsBuiltOffTheEventLoop:
    async def test_another_request_is_answered_while_a_50_000_row_export_is_written(
        self,
        real_async_client: AsyncClient,
        auth_headers: dict,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The list is answered while the movement sheet is still being built."""
        frame = _movements(50_000)
        building = asyncio.Event()

        def _frame(*_args, **_kwargs) -> pd.DataFrame:
            building.set()
            return frame

        monkeypatch.setattr(stock_moves, 'rows_to_export_frame', _frame)

        started = time.monotonic()
        exported = asyncio.create_task(
            real_async_client.get(_EXPORT, headers=auth_headers)
        )
        await asyncio.wait_for(building.wait(), timeout=30)
        # The loop reaches the frame while the workbook is still to be
        # written. Written in the request body it would reach it only after
        # the whole sheet, seconds later.
        assert time.monotonic() - started < 2.0, (
            'the loop was held until the workbook was written'
        )
        # The route holds the frame and is starting its workbook process; the
        # process has not written the sheet yet.
        await asyncio.sleep(0.1)
        assert not exported.done(), 'the export finished before the list was asked'

        listed = await real_async_client.get(
            _LIST, params={'limit': 1}, headers=auth_headers
        )

        assert listed.status_code == 200, listed.text
        assert not exported.done(), (
            'the loop answered only after the whole workbook was written'
        )

        response = await exported
        assert response.status_code == 200, response.text
        assert len(pd.read_excel(io.BytesIO(response.content))) == 50_000

    async def test_the_frame_is_pickled_into_the_child_pipe_off_the_event_loop(
        self,
        real_async_client: AsyncClient,
        auth_headers: dict,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The loop thread never pickles the frame into the child's pipe.

        ``start()`` pickles the frame and writes it into the child's pipe; for
        a sheet past ``THREAD_ROW_LIMIT`` that write takes about a second, and
        on the loop every other request of the worker waits for the child to
        read it.
        """
        loop_thread = threading.current_thread()
        started_on: list[threading.Thread] = []
        process_class = xlsx_export._PROCESSES.Process
        real_start = process_class.start

        def _recording_start(process) -> None:
            started_on.append(threading.current_thread())
            real_start(process)

        monkeypatch.setattr(process_class, 'start', _recording_start)
        frame = _movements(xlsx_export.THREAD_ROW_LIMIT + 1)
        monkeypatch.setattr(
            stock_moves, 'rows_to_export_frame', lambda *_args, **_kwargs: frame
        )

        response = await real_async_client.get(_EXPORT, headers=auth_headers)

        assert response.status_code == 200, response.text
        assert started_on, 'the frame never reached a process'
        assert loop_thread not in started_on, (
            'the frame was pickled into the child pipe on the event loop'
        )
