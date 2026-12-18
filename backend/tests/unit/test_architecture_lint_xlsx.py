"""Unit tests for the workbook-off-the-event-loop guardrail.

The check makes one claim: a synchronous workbook builder never runs in an
async body under the API or a module router. A 50,000-row movement ledger
takes 7.6 seconds to write, and on the event loop every other request of the
worker waits for it. Here: the old movement-export shape is a finding, a
route that awaits ``xlsx_response_async`` is not, and a call in a nested
function handed to an executor is not either.
"""

from __future__ import annotations

from pathlib import Path

from app.core.architecture_lint._constants import API_ROOT, MODULES_ROOT
from app.core.architecture_lint._quality_checks_xlsx import (
    _check_async_workbook_builds,
    collect_async_workbook_builds,
)

#: The shape the movement export had before the workbook moved to a process.
_MOVEMENTS_EXPORT = """
from fastapi import APIRouter

from app.core.xlsx_export import to_xlsx_response

router = APIRouter()


@router.get('/stock-moves/export/xlsx', response_model=None)
async def export_stock_moves_xlsx():
    return to_xlsx_response(
        rows,
        sheet_name='Movements',
        filename_stem='inventari_stock_moves',
    )
"""

_OFFLOADED = """
from fastapi import APIRouter

from app.core.xlsx_export import xlsx_response_async

router = APIRouter()


@router.get('/stock-moves/export/xlsx', response_model=None)
async def export_stock_moves_xlsx():
    return await xlsx_response_async(
        rows,
        sheet_name='Movements',
        filename_stem='inventari_stock_moves',
    )
"""

_SYNC_HELPER = """
from app.core.xlsx_export import to_xlsx_response


def build_movements_sheet(rows):
    return to_xlsx_response(
        rows, sheet_name='Movements', filename_stem='inventari_stock_moves'
    )
"""

_NESTED_OFFLOAD = """
from fastapi import APIRouter

from app.core.async_utils import run_sync_in_thread
from app.core.xlsx_export import to_xlsx_response

router = APIRouter()


@router.get('/stock-moves/export/xlsx', response_model=None)
async def export_stock_moves_xlsx():
    return await run_sync_in_thread(
        lambda: to_xlsx_response(
            rows, sheet_name='Movements', filename_stem='inventari_stock_moves'
        )
    )
"""

_ATTRIBUTE_CALL = """
from fastapi import APIRouter

from app.core import xlsx_export

router = APIRouter()


@router.get('/stock-as-of/export/xlsx', response_model=None)
async def stock_as_of_xlsx():
    return xlsx_export.to_xlsx_response(
        frame, sheet_name='Stock', filename_stem='inventari_stock'
    )
"""

_ALLOWED_RESPONSE = """
from fastapi import APIRouter

from app.core.xlsx_export import xlsx_file_response

router = APIRouter()


@router.get('/items/export/jobs/{job_id}/file', response_model=None)
async def read_export_file(job_id):
    workbook = await read_file_async(job_id)
    return xlsx_file_response(workbook, filename_stem='inventari_export')
"""


def _tree(tmp_path: Path, source: str, name: str = 'stock_moves.py') -> Path:
    app_root = tmp_path / 'app'
    api = app_root / 'api'
    api.mkdir(parents=True)
    (api / name).write_text(source, encoding='utf-8')
    return api


def _keys(source: str, tmp_path: Path) -> set[str]:
    builds = collect_async_workbook_builds([_tree(tmp_path, source)])
    return {f'{build.qualname}::{build.helper}' for build in builds}


class TestAsyncWorkbookBuilds:
    def test_the_old_movements_export_route_is_refused(self, tmp_path: Path):
        keys = _keys(_MOVEMENTS_EXPORT, tmp_path)

        assert keys == {'export_stock_moves_xlsx::to_xlsx_response'}

    def test_a_route_awaiting_the_async_helper_is_not_a_finding(self, tmp_path: Path):
        assert _keys(_OFFLOADED, tmp_path) == set()

    def test_a_sync_helper_that_builds_a_sheet_is_not_a_finding(self, tmp_path: Path):
        assert _keys(_SYNC_HELPER, tmp_path) == set()

    def test_a_nested_lambda_handed_to_an_executor_is_not_a_finding(
        self, tmp_path: Path
    ):
        assert _keys(_NESTED_OFFLOAD, tmp_path) == set()

    def test_a_builder_called_through_the_module_is_a_finding(self, tmp_path: Path):
        assert _keys(_ATTRIBUTE_CALL, tmp_path) == {
            'stock_as_of_xlsx::to_xlsx_response'
        }

    def test_streaming_an_already_built_workbook_is_not_a_finding(self, tmp_path: Path):
        assert _keys(_ALLOWED_RESPONSE, tmp_path) == set()

    def test_a_test_file_is_not_scanned(self, tmp_path: Path):
        root = _tree(tmp_path, _MOVEMENTS_EXPORT, name='test_stock_moves.py')

        assert collect_async_workbook_builds([root]) == []


class TestTheCheck:
    def test_the_old_route_is_an_error(self, tmp_path: Path):
        root = _tree(tmp_path, _MOVEMENTS_EXPORT)

        findings = _check_async_workbook_builds([root])

        assert len(findings) == 1
        assert findings[0].startswith('::error')
        assert 'export_stock_moves_xlsx' in findings[0]
        assert 'xlsx_response_async' in findings[0]

    def test_the_shipped_api_builds_no_workbook_in_an_async_body(self):
        assert _check_async_workbook_builds([API_ROOT, MODULES_ROOT]) == []
