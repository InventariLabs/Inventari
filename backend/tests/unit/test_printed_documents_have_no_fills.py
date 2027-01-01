"""A printed document spends no ink on filled areas.

Table heads, rows and totals stand out by weight and lines; a fill that would carry
a meaning is said in words inside a border. The codes and the logo are images, so
this does not touch them.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

_APP = Path(__file__).resolve().parents[2] / 'app'

#: An e-mail is read on a screen: its button is the only fill outside the prints.
_NOT_PRINTED = {'services/email_service.py'}

_NO_INK = {'white', '#fff', '#ffffff', 'none', 'transparent'}

_FILL = re.compile(
    r'\bbackground(?:-color|-image)?\s*:\s*(?P<css>[#\w][^;}"\'\n]*)'
    r'|\bbgcolor\s*=\s*["\']?(?P<attribute>[#\w]+)',
    re.IGNORECASE,
)
_WHITE_TEXT = re.compile(
    r'(?<![-\w])color\s*:\s*(?:#fff(?:fff)?\b|white\b)', re.IGNORECASE
)


def _fills(source: str) -> list[str]:
    return [
        match.group(0)
        for match in _FILL.finditer(source)
        if (match['css'] or match['attribute']).strip().lower() not in _NO_INK
    ]


def _sources() -> dict[str, str]:
    """Everything a print can take its markup or CSS from, by path under ``app``."""
    return {
        name: path.read_text(encoding='utf-8')
        for path in sorted(_APP.rglob('*'))
        if path.suffix in {'.py', '.html', '.css'}
        and 'tests' not in path.parts
        and (name := path.relative_to(_APP).as_posix()) not in _NOT_PRINTED
    }


@pytest.mark.unit
class TestPrintedDocumentsHaveNoFills:
    def test_no_printed_template_fills_an_area(self) -> None:
        sources = _sources()
        # The scan reaches the templates on disk, the shared partials and the
        # layouts kept in Python.
        assert {
            'core/print_templates/print_tables.css',
            'core/print_templates/print_header.html',
            'modules/warehouse/templates/standard.html',
            'modules/sales/templates/order_confirmation.html',
            'modules/rentals/_documents.py',
            'modules/equipment/_protocol_templates.py',
        } <= sources.keys()

        filled = {
            name: fills for name, text in sources.items() if (fills := _fills(text))
        }
        assert filled == {}, (
            'A printed document has no filled areas: part rows with a line and '
            'say a meaning in words (see core/print_templates/print_tables.css)'
        )

    def test_no_printed_template_writes_in_white(self) -> None:
        """White text shows only on a fill, and there is none."""
        white = [name for name, text in _sources().items() if _WHITE_TEXT.search(text)]
        assert white == []

    @pytest.mark.parametrize(
        'source',
        [
            'thead tr { background: #1a1a2e; }',
            'tr { background-color:#f7f7fb }',
            '<tr style="background:#fff3f3;">',
            '<td bgcolor="#eeeeee">',
            'th { BACKGROUND: LightGrey }',
            '.head { background: linear-gradient(#000, #333); }',
        ],
    )
    def test_a_fill_is_recognised(self, source: str) -> None:
        assert _fills(source)

    @pytest.mark.parametrize(
        'source',
        ['background: #fff;', 'background-color: White', 'background: none;'],
    )
    def test_paper_white_is_not_a_fill(self, source: str) -> None:
        assert _fills(source) == []
