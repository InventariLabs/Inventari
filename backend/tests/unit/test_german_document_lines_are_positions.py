"""German calls a line of a warehouse document a Position in its refusals.

The document, picking and receiving screens say ``Position``; a refusal that
says ``Zeile`` reads as being about something else on the screen. A row of a
pasted table or an imported file stays a ``Zeile``.
"""

import re

import pytest

from app.i18n._errors_de import ERRORS_DE

_ABOUT_A_DOCUMENT_LINE = (
    'transfer_more_than_the_record_holds',
    'wms_line_document_closed',
    'wms_short_pick_needs_outcome',
    'wms_line_not_found',
    'wms_line_not_pending',
    'wms_cannot_complete_no_lines',
    'wms_cannot_complete_lines_pending',
    'wms_nothing_to_undo',
    'document_execution_line_foreign',
    'document_execution_line_repeated',
    'document_line_needs_identity',
    'document_lines_quantity_not_positive',
)


@pytest.mark.parametrize('code', _ABOUT_A_DOCUMENT_LINE)
def test_a_refusal_about_a_document_line_says_position(code):
    text = ERRORS_DE[code]
    assert 'Position' in text
    assert not re.search('zeile', text, re.IGNORECASE)


def test_a_refused_transfer_names_the_position_twice():
    text = ERRORS_DE['transfer_more_than_the_record_holds']
    assert 'die Position verschiebt {requested}' in text
    assert 'Menge der Position' in text
