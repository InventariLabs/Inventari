"""A printout uses the words of its document type, and states each fact once.

Goods that left the shelf are not headed "received" and nobody is asked to
sign as their supplier; a value the header or a banner already states is not
printed again further down.
"""

import re
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.orm import Session

from app.core.datetimes import format_date_for
from app.modules.warehouse.document_pdf_service import render_document_html
from app.modules.warehouse.models import Document, DocumentProfile

pytestmark = pytest.mark.integration

_LAYOUTS = ['standard', 'pl_pz']


def _render(doc: Document, layout: str, lang: str = 'pl') -> str:
    profile = DocumentProfile(name='Plain')
    profile.print_template = layout
    return render_document_html(doc, profile, lang=lang)


def _headings(html: str) -> list[str]:
    return [h.strip() for h in re.findall(r'<th\b[^>]*>(.*?)</th>', html, re.S)]


def _signers(html: str) -> list[str]:
    return [
        name.strip() for name in re.findall(r'class="sig-(?:box|role)">([^<]+)<', html)
    ]


@pytest.mark.parametrize('layout', _LAYOUTS)
@pytest.mark.parametrize(
    ('doc_type', 'planned', 'done'),
    [
        ('IN', 'Zamówiono', 'Przyjęto'),
        ('OUT', 'Zamówiono', 'Wydano'),
        ('INTERNAL_IN', 'Plan', 'Przyjęto'),
        ('INTERNAL_OUT', 'Plan', 'Wydano'),
        ('INT', 'Plan', 'Przeniesiono'),
        ('SCRAP', 'Plan', 'Zezłomowano'),
    ],
)
def test_the_quantity_columns_name_what_happened(
    layout: str, doc_type: str, planned: str, done: str, doc_draft_pz: Document
) -> None:
    doc_draft_pz.type = doc_type

    headings = _headings(_render(doc_draft_pz, layout))

    assert headings[2:4] == [planned, done]


@pytest.mark.parametrize(
    ('lang', 'done', 'recipient'),
    [
        ('en', 'Issued', 'Recipient / Driver'),
        ('pl', 'Wydano', 'Odbiorca / Kierowca'),
        ('de', 'Ausgegeben', 'Empfänger / Fahrer'),
        ('fr', 'Sorti', 'Destinataire / Chauffeur'),
        ('es', 'Expedido', 'Destinatario / Conductor'),
        ('pt', 'Expedido', 'Destinatário / Motorista'),
    ],
)
def test_an_issue_is_signed_by_who_takes_the_goods(
    lang: str, done: str, recipient: str, doc_draft_pz: Document
) -> None:
    doc_draft_pz.type = 'OUT'

    html = _render(doc_draft_pz, 'standard', lang)

    assert _headings(html)[3] == done
    assert _signers(html)[1] == recipient


@pytest.mark.parametrize('layout', _LAYOUTS)
def test_a_write_off_names_its_place_and_no_counterparty(
    layout: str, doc_draft_pz: Document
) -> None:
    doc_draft_pz.type = 'SCRAP'
    doc_draft_pz.source_location = doc_draft_pz.target_location
    doc_draft_pz.target_location = None
    doc_draft_pz.partner = None

    html = _render(doc_draft_pz, layout)

    assert _signers(html) == ['Sporządził', 'Sprawdził', 'Zatwierdził']
    assert doc_draft_pz.source_location is not None
    assert doc_draft_pz.source_location.name in html
    for receipt_only in ('Dostawca', 'Magazyn docelowy', '<h3>Magazyn</h3>'):
        assert receipt_only not in html, receipt_only


@pytest.mark.parametrize('layout', _LAYOUTS)
def test_a_count_states_its_difference_once(
    layout: str, doc_draft_pz: Document
) -> None:
    doc_draft_pz.type = 'ADJUSTMENT'
    doc_draft_pz.status = 'COMPLETED'
    doc_draft_pz.partner = None
    doc_draft_pz.lines[0].expected_quantity = Decimal('-3')
    doc_draft_pz.lines[0].done_quantity = Decimal('-3')

    html = _render(doc_draft_pz, layout)

    assert 'Różnica' in _headings(html)
    assert 'Zamówiono' not in html
    assert 'Przyjęto' not in html
    # The line's cell, and the column total the Polish form adds under it.
    body = html.split('<tbody>')[1].split('</tbody>')[0]
    assert len(re.findall(r'>\s*-3\s*<', body)) == 1


@pytest.mark.parametrize('layout', _LAYOUTS)
def test_a_correction_names_the_corrected_document_once(
    layout: str, db_session: Session, doc_draft_pz: Document
) -> None:
    original = Document(
        organization_id=doc_draft_pz.organization_id,
        type='IN',
        number='PZ/2026/0001',
        status='COMPLETED',
        created_by=doc_draft_pz.created_by,
    )
    db_session.add(original)
    db_session.flush()
    doc_draft_pz.type = 'CORRECTION'
    doc_draft_pz.corrected_document = original
    doc_draft_pz.external_reference = original.number
    db_session.commit()

    assert _render(doc_draft_pz, layout).count('PZ/2026/0001') == 1


@pytest.mark.parametrize('layout', _LAYOUTS)
@pytest.mark.parametrize('status', ['CONFIRMED', 'COMPLETED'])
def test_the_scheduled_date_is_printed_once_in_one_format(
    layout: str, status: str, db_session: Session, doc_draft_pz: Document
) -> None:
    doc_draft_pz.status = status
    doc_draft_pz.scheduled_date = date(2026, 11, 10)
    db_session.commit()

    html = _render(doc_draft_pz, layout)

    assert html.count(format_date_for('pl', date(2026, 11, 10))) == 1
    assert '2026-11-10' not in html
