"""A cancelled document's printout does not call its lines done."""

from io import BytesIO

import pytest
from pypdf import PdfReader

from app.modules.warehouse._pdf_labels import _get_line_status_map
from app.modules.warehouse.document_pdf_service import generate_pdf
from app.modules.warehouse.models import Document, DocumentProfile, DocumentStatus

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('layout', ['standard', 'pl_pz'])
def test_the_lines_carry_no_status_once_the_document_is_cancelled(
    layout: str, doc_draft_pz: Document
) -> None:
    profile = DocumentProfile(name='Plain')
    profile.print_template = layout
    line = doc_draft_pz.lines[0]
    line.done_quantity = line.quantity
    done = _get_line_status_map('pl')['DONE']

    def printed() -> str:
        pdf = PdfReader(BytesIO(generate_pdf(doc_draft_pz, profile, 'pl')))
        return ''.join(page.extract_text() for page in pdf.pages)

    assert done in printed()
    doc_draft_pz.status = DocumentStatus.CANCELLED.value

    assert done not in printed()
