"""PDF/HTML render-context builder for Purchase Orders.

Extracted from ``_router_po.py`` to keep that file under the 400-LOC lint
limit. This is the SINGLE context builder for both output paths — the HTML
preview endpoint and ``generate_po_pdf`` render the same template with the
same context, so a placeholder that works in one works in both. Both paths
build the same keys, so the two cannot drift apart.

PDF helpers go through ``core_api.pdf`` — no direct
``app.services`` imports in module code.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import UUID

from app.core.datetimes import format_date_for
from app.core.money import ZERO, amounts_by_rate, line_amounts, quantise
from app.core.print_identity import IssuerContext, print_date_rows
from app.core.public_api import core_api
from app.core.utils import pick_by_lang

from .po_pdf_service import get_po_labels


class AmountNotKnown:
    """An amount no line price lets anyone state, as a template meets it.

    It prints its words, under ``{{ total_net }}`` and under the
    ``format_decimal`` every layout runs an amount through, so a layout says
    what the screens say without a change, a copy already saved included.

    An organization's template may also calculate with a total it was only
    ever tested on with prices. Anything calculated from this stays not known,
    and no comparison holds, which is why it is not ``None`` or a plain string:
    those stop the whole print with a ``TypeError`` at the first ``+`` or ``>``.
    Floating-point formatting has no words to offer and prints ``nan``.
    """

    def __init__(self, words: str) -> None:
        self._words = words

    def __str__(self) -> str:
        return self._words

    def __bool__(self) -> bool:
        return False

    def __float__(self) -> float:
        return float('nan')

    def _stays_not_known(self, *_: object) -> AmountNotKnown:
        return self

    def _does_not_hold(self, _other: object) -> bool:
        return False

    __add__ = __radd__ = __sub__ = __rsub__ = _stays_not_known
    __mul__ = __rmul__ = __truediv__ = __rtruediv__ = _stays_not_known
    __mod__ = __rmod__ = __floordiv__ = __rfloordiv__ = _stays_not_known
    __pow__ = __rpow__ = __round__ = __abs__ = __neg__ = _stays_not_known
    __lt__ = __le__ = __gt__ = __ge__ = _does_not_hold


#: A line without a price prints the dash its unit price already prints, as the
#: order's lines do on screen; the column is too narrow for the sentence.
_NO_LINE_AMOUNT = AmountNotKnown('—')


def _line_row(line: Any) -> dict[str, Any]:
    row: dict[str, Any] = {'line': line, 'tax_pct': line.tax_rate}
    if line.unit_price is None:
        return {
            **row,
            'net': _NO_LINE_AMOUNT,
            'tax': _NO_LINE_AMOUNT,
            'gross': _NO_LINE_AMOUNT,
        }
    # The same rounded amounts the screens show: the printed net and tax add
    # up to the printed gross, and the footer sums these lines.
    amounts = line_amounts(line.quantity_ordered, line.unit_price, line.tax_rate)
    return {**row, 'net': amounts.net, 'tax': amounts.tax, 'gross': amounts.gross}


def _totals(rows: list[dict[str, Any]], labels: dict[str, str]) -> dict[str, Any]:
    """The order's totals and its amounts per rate.

    One line without a price leaves the order without any of them, the way the
    order's schema and its approval rule read it: what the priced lines add up
    to is not what the order is worth.
    """
    if any(row['net'] is _NO_LINE_AMOUNT for row in rows):
        not_known = AmountNotKnown(labels['no_price_yet'])
        return {
            'total_net': not_known,
            'total_tax': not_known,
            'total_gross': not_known,
            'tax_by_rate': [],
        }
    return {
        # The sums of the rounded line amounts: every printed line adds up to
        # the footer, and a custom layout prints {{ total_net }} as the
        # order's amount.
        'total_net': quantise(sum((row['net'] for row in rows), ZERO)),
        'total_tax': quantise(sum((row['tax'] for row in rows), ZERO)),
        'total_gross': quantise(sum((row['gross'] for row in rows), ZERO)),
        # A reduced rate on some lines and the standard one on others: the
        # amounts per rate, rounded once per rate like the totals.
        'tax_by_rate': amounts_by_rate(
            (row['tax_pct'], row['net'], row['tax']) for row in rows
        ),
    }


def build_po_context(
    po: Any, lang: str, issuer: IssuerContext | None = None
) -> dict[str, Any]:
    """Return the template render context for a Purchase Order.

    ``issuer`` supplies the letterhead the shared header prints. When
    it is absent — the HTML preview, which renders without reading the
    organization's logo from storage — the identity falls back to what the
    order itself knows, so the preview shows the same block minus the image
    rather than an empty one.
    """
    labels = get_po_labels(lang)
    partner = po.partner
    partner_ctx = {
        'name': partner.name if partner else None,
        'tax_id': getattr(partner, 'tax_id', None),
        'address': core_api.pdf.format_partner_address(
            getattr(partner, 'address', None) if partner else None, lang
        ),
    }
    lines_data = [_line_row(line) for line in po.lines]
    status_map = core_api.pdf.get_doc_status_map(lang)
    issuer = issuer or IssuerContext.from_organization(po.organization, lang)
    country = getattr(po.organization, 'country', None)
    created_at_text = format_date_for(lang, po.created_at, country=country)
    status_text = status_map.get(po.status, po.status)
    codes = core_api.pdf.printed_codes(po.number)
    return {
        'po': po,
        'partner': partner_ctx,
        'issuer': issuer,
        'labels': labels,
        'lang': lang,
        # The shared header — the same names every print family reads.
        'print_title': labels['document'],
        'print_subtitle': None,
        'print_number': po.number,
        'print_status': status_text,
        'print_dates': print_date_rows(
            [
                (labels['created'], po.created_at),
                (labels['date'], po.scheduled_date),
            ],
            lang,
            country,
        ),
        # The two dates the info block prints outside the shared header, in
        # the document's own language — the template used the Polish-shaped
        # filter whatever language the order was printed in.
        'scheduled_date_text': format_date_for(
            lang, po.scheduled_date or po.created_at, country=country
        ),
        'created_at_text': created_at_text,
        'lines': lines_data,
        **_totals(lines_data, labels),
        # The placeholder catalogue advertises names of its own — a layout
        # written against the list the editor shows printed every one of
        # these empty, because the context only held them under the names
        # above.
        'po_number': po.number,
        'po_date': created_at_text,
        'po_status': status_text,
        'vendor_name': partner_ctx['name'],
        'vendor_tax_id': partner_ctx['tax_id'],
        'vendor_address': partner_ctx['address'],
        'lines_count': len(lines_data),
        # Same geometry as the warehouse-document families: this one
        # printed the size the documented measurement had already rejected,
        # because it kept its own copy of the rule.
        **codes,
        # The catalogue names the barcode by what it is, not by the family
        # that draws it.
        'barcode_img': codes['code128_img'],
        'doc_status_map': status_map,
        # The advertised {{po_title}} placeholder — localized, not an English
        # literal: ``labels['document']`` already carries the title in five
        # languages ( follow-up).
        'po_title': labels['document'],
        'currency': po.currency or '',
        'organization_name': po.organization.name if po.organization else '',
    }


# The words of the made-up order a layout is previewed on: company, its
# street and city, supplier, their street and city, product.
_EXAMPLE_WORDS_EN = (
    'Example Company',
    'Main 1',
    'Warsaw',
    'Acme Supplies',
    'Side 2',
    'Kraków',
    'Example Item',
)
_EXAMPLE_WORDS_PL = (
    'Przykładowa Firma',
    'ul. Główna 1',
    'Warszawa',
    'Hurtownia Przykładowa',
    'ul. Boczna 2',
    'Kraków',
    'Przykładowy produkt',
)
_EXAMPLE_WORDS_DE = (
    'Musterfirma',
    'Hauptstraße 1',
    'Warschau',
    'Muster Großhandel',
    'Nebenstraße 2',
    'Krakau',
    'Beispielartikel',
)
_EXAMPLE_WORDS_FR = (
    'Société Exemple',
    '1 rue Principale',
    'Varsovie',
    'Fournisseur Exemple',
    '2 rue Latérale',
    'Cracovie',
    'Article exemple',
)
_EXAMPLE_WORDS_ES = (
    'Empresa Ejemplo',
    'Calle Mayor 1',
    'Varsovia',
    'Proveedor Ejemplo',
    'Calle Lateral 2',
    'Cracovia',
    'Artículo de ejemplo',
)
_EXAMPLE_WORDS_PT = (
    'Empresa Exemplo',
    'Rua Principal 1',
    'Varsóvia',
    'Fornecedor Exemplo',
    'Rua Lateral 2',
    'Cracóvia',
    'Item de exemplo',
)


def example_order(lang: str) -> SimpleNamespace:
    """A representative order for the template editor's preview.

    Purely in-memory, shaped like the order ``build_po_context`` reads, so a
    layout previews on the same keys it prints with.
    """
    company, street, city, supplier, side_street, side_city, item = pick_by_lang(
        lang,
        _EXAMPLE_WORDS_EN,
        pl=_EXAMPLE_WORDS_PL,
        de=_EXAMPLE_WORDS_DE,
        fr=_EXAMPLE_WORDS_FR,
        es=_EXAMPLE_WORDS_ES,
        pt=_EXAMPLE_WORDS_PT,
    )
    return SimpleNamespace(
        id=UUID('00000000-0000-0000-0000-000000000001'),
        number='PO/2026/0001',
        currency='EUR',
        status='CONFIRMED',
        created_at=datetime(2026, 1, 15, 9, 0),
        scheduled_date=datetime(2026, 1, 22, 9, 0),
        notes=None,
        organization=SimpleNamespace(
            name=company,
            tax_id='PL1234567890',
            address={'street': street, 'city': city, 'postal_code': '00-001'},
            country='PL',
        ),
        partner=SimpleNamespace(
            name=supplier,
            tax_id='PL9876543210',
            address={
                'street': side_street,
                'city': side_city,
                'postal_code': '30-001',
            },
        ),
        lines=[
            SimpleNamespace(
                name=item,
                product_template=None,
                uom=None,
                quantity_ordered=Decimal('10'),
                quantity_received=Decimal('0'),
                unit_price=Decimal('4.50'),
                tax_rate=Decimal('23'),
                line_number=1,
                notes=None,
            )
        ],
    )
