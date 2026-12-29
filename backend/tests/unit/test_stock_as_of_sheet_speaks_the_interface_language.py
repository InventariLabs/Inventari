"""The stock-on-a-day sheet words and dates itself like the screen does."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest

from app.core.contracts import StockAsOfReportDTO, StockAsOfRowDTO
from app.services import stock_report_pdf_service as svc


def _report() -> StockAsOfReportDTO:
    return StockAsOfReportDTO(
        as_of=datetime(2026, 9, 30, tzinfo=UTC),
        generated_at=datetime(2026, 10, 2, tzinfo=UTC),
        complete_from=datetime(2026, 9, 30, tzinfo=UTC),
        organization_name='Whatever Warehouse',
        currency='USD',
        items=[],
        total_value=Decimal('0'),
    )


async def _sheet_html(
    monkeypatch: pytest.MonkeyPatch,
    lang: str,
    country: str | None = None,
    search: str | None = None,
    report: StockAsOfReportDTO | None = None,
    location: str | None = None,
) -> str:
    async def no_issuer(organization: Any, lang: str = 'en') -> Any:
        return SimpleNamespace(name='Acme', logo_data_uri=None)

    monkeypatch.setattr(svc, 'build_issuer_context', no_issuer)
    monkeypatch.setattr(svc, 'page_size_of', lambda organization: 'A4')
    monkeypatch.setattr(svc._svc, 'render_to_pdf', lambda html: html.encode())
    pdf = await svc.generate_stock_as_of_pdf(
        report or _report(),
        SimpleNamespace(country=country),
        lang,
        search=search,
        location=location,
    )
    return pdf.decode()


@pytest.mark.anyio
async def test_a_sheet_of_former_currency_history_names_that_currency(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The paper is filed months later, so "no cost history" must not stand
    over a ledger that holds amounts in another currency."""
    report = _report().model_copy(
        update={
            'currency': 'PLN',
            'value_source': None,
            'total_value': None,
            'excluded_currency_rows': 1,
            'excluded_currency_products': 1,
            'excluded_currencies': ['USD'],
        }
    )

    html = await _sheet_html(monkeypatch, 'en', report=report)

    assert 'Cost history kept in another currency: USD (PLN)' in html
    assert 'no cost history, so no value is stated' not in html


@pytest.mark.anyio
async def test_a_former_currency_product_is_not_counted_as_unpriced_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The sheet names foreign-currency cost history once, in its own line.

    Five products priced in dollars and one with no cost history at all all
    hold no value in złoty. The screen counts one product as unpriced, not
    six, and the filed sheet must say the same.
    """

    def row(name: str, value: Decimal | None) -> StockAsOfRowDTO:
        return StockAsOfRowDTO(
            product_template_id=uuid4(),
            product_name=name,
            quantity=Decimal('1'),
            value=value,
        )

    report = _report().model_copy(
        update={
            'currency': 'PLN',
            'value_source': 'valuation_layers',
            'total_value': Decimal('30.00'),
            'items': [
                row('Mąka', Decimal('30.00')),
                *(row(f'Dolar {number}', None) for number in range(5)),
                row('Cukier', None),
            ],
            'total': 7,
            'unpriced': 1,
            'excluded_currency_rows': 5,
            'excluded_currency_products': 5,
            'excluded_currencies': ['USD'],
        }
    )

    html = await _sheet_html(monkeypatch, 'pl', report=report)

    assert 'Produkty bez historii kosztów, poza sumą: 1' in html
    assert 'Produkty bez historii kosztów, poza sumą: 6' not in html
    assert 'Wiersze pominięte z powodu obcej waluty: 5' in html


@pytest.mark.anyio
async def test_english_sheet_writes_the_ledger_start_like_the_interface(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    html = await _sheet_html(monkeypatch, 'en')
    assert 'The movement ledger starts on: Sep 30, 2026' in html


@pytest.mark.anyio
async def test_spanish_sheet_calls_the_ledger_what_the_screen_calls_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    html = await _sheet_html(monkeypatch, 'es')
    assert 'El libro de movimientos empieza el: 30/09/2026' in html
    assert 'registro de movimientos' not in html


@pytest.mark.anyio
async def test_sheet_header_dates_follow_the_language_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    en = await _sheet_html(monkeypatch, 'en')
    assert 'Sep 30, 2026' in en and 'Oct 2, 2026' in en
    assert '2026-09-30' not in en and '2026-10-02' not in en
    pl = await _sheet_html(monkeypatch, 'pl')
    assert '30.09.2026' in pl and '02.10.2026' in pl


@pytest.mark.anyio
async def test_english_sheet_of_an_organization_outside_the_us_is_day_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The screen reads 30 Sep 2026 there, so the sheet filed from it must too."""
    uk = await _sheet_html(monkeypatch, 'en', 'GB')
    assert '30 Sep 2026' in uk and '2 Oct 2026' in uk
    assert 'Sep 30, 2026' not in uk
    us = await _sheet_html(monkeypatch, 'en', 'US')
    assert 'Sep 30, 2026' in us


@pytest.mark.anyio
@pytest.mark.parametrize(
    ('lang', 'label'),
    [
        ('en', 'Narrowed to'),
        ('pl', 'Zawężone do'),
        ('de', 'Eingegrenzt auf'),
        ('fr', 'Limité à'),
        ('es', 'Limitado a'),
    ],
)
async def test_a_narrowed_sheet_names_its_search_in_the_reader_language(
    monkeypatch: pytest.MonkeyPatch, lang: str, label: str
) -> None:
    html = await _sheet_html(monkeypatch, lang, search='tomat')
    assert label in html and 'tomat' in html
    assert label not in await _sheet_html(monkeypatch, lang)


@pytest.mark.anyio
async def test_a_sheet_narrowed_to_one_place_says_values_need_the_whole_stock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Layers are kept per product, not per shelf, so the sheet must not
    call the ledger's cost history absent when only the place narrowed it."""
    report = _report().model_copy(update={'value_source': None, 'total_value': None})

    html = await _sheet_html(
        monkeypatch,
        'en',
        report=report,
        location='Site A / Warehouse / Rack 9',
    )

    assert 'values are shown for the whole stock only' in html
    assert 'no cost history, so no value is stated' not in html


@pytest.mark.anyio
@pytest.mark.parametrize(
    ('lang', 'ending'),
    [
        ('en', 'entered later with an earlier date.'),
        ('pl', 'wpisanymi później z wcześniejszą datą.'),
    ],
)
async def test_the_sheet_says_it_counts_by_the_date_on_each_document(
    monkeypatch: pytest.MonkeyPatch, lang: str, ending: str
) -> None:
    """A filed figure for a past day can grow by a document entered later."""
    html = await _sheet_html(monkeypatch, lang)

    assert ending in html
