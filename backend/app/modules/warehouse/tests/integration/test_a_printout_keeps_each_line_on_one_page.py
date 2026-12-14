"""A line is printed as one table row: its number, contents and status share a
page even when the table crosses a page boundary.
"""

import re
from datetime import date, timedelta
from io import BytesIO

import pytest
from pypdf import PdfReader

from app.modules.warehouse.document_pdf_service import generate_pdf
from app.modules.warehouse.models import Document, DocumentLine, DocumentProfile

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.mark.parametrize('layout', ['standard', 'pl_pz'])
def test_each_line_stays_on_one_page(layout: str, doc_draft_pz: Document) -> None:
    expiry = date.today() + timedelta(days=30)
    profile = DocumentProfile(name='Plain')
    profile.print_template = layout
    first = doc_draft_pz.lines[0]
    first.name = 'Crate 1'
    first.batch_number = 'BATCH-1'
    first.expiry_date = expiry
    while len(doc_draft_pz.lines) < 48:
        number = len(doc_draft_pz.lines) + 1
        doc_draft_pz.lines.append(
            DocumentLine(
                product_template_id=first.product_template_id,
                name=f'Crate {number}',
                quantity=1,
                expected_quantity=1,
                done_quantity=0,
                line_number=number,
                batch_number=f'BATCH-{number}',
                expiry_date=expiry,
            )
        )
    pages = PdfReader(BytesIO(generate_pdf(doc_draft_pz, profile, 'pl'))).pages
    assert len(pages) > 1, 'the lines did not reach a second page'
    seen = 0
    for number, page in enumerate(pages, start=1):
        text = page.extract_text()
        for match in re.finditer(r'Crate (\d+)', text):
            seen += 1
            line_number = match.group(1)
            after = text[match.end() :]
            next_line = re.search(r'Crate \d+', after)
            row = after[: next_line.start()] if next_line else after
            assert f'BATCH-{line_number}' in row, (
                f'page {number} holds line {line_number} without its lot'
            )
            assert 'Oczekuje' in row, (
                f'page {number} holds line {line_number} without its status'
            )
    assert seen == len(doc_draft_pz.lines)
