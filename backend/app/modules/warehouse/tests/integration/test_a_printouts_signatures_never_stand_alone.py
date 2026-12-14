"""The signature rules of a printout never fill a page on their own.

A sheet that holds nothing but the signature fields signs for nothing: the
reader cannot tell which delivery it belongs to, so the fields share their
page with the end of the document.
"""

from io import BytesIO

import pytest
from pypdf import PdfReader

from app.modules.warehouse.document_pdf_service import generate_pdf
from app.modules.warehouse.models import Document, DocumentLine, DocumentProfile

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('layout', ['standard', 'pl_pz'])
def test_the_page_with_the_signatures_names_a_line(
    layout: str, doc_draft_pz: Document
) -> None:
    profile = DocumentProfile(name='Plain')
    profile.print_template = layout
    first = doc_draft_pz.lines[0]
    overflowed = 0

    for count in range(10, 45):
        while len(doc_draft_pz.lines) < count:
            number = len(doc_draft_pz.lines) + 1
            doc_draft_pz.lines.append(
                DocumentLine(
                    product_template_id=first.product_template_id,
                    name=f'Crate {number}',
                    quantity=1,
                    expected_quantity=1,
                    done_quantity=0,
                    line_number=number,
                )
            )
        pages = PdfReader(BytesIO(generate_pdf(doc_draft_pz, profile, 'pl'))).pages
        if len(pages) > 1:
            overflowed += 1
            last = pages[-1].extract_text()
            assert 'Crate' in last, f'{count} lines: {last!r}'
        if overflowed > 20:
            break

    assert overflowed, 'no count of lines reached a second page'
