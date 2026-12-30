"""Shared PDF helpers: Jinja filters, printed codes and partner addresses."""

from __future__ import annotations

import base64
import io
import re
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any, cast

import barcode as barcode_lib
import qrcode
from babel import Locale
from jinja2 import Environment, pass_context
from jinja2.runtime import Context

from app.core.datetimes import format_date_for
from app.core.utils import pick_by_lang
from app.i18n._types import SUPPORTED_LANGUAGES, Language
from app.i18n.service import get_unit_label, writes_decimal_comma


def filter_format_date(value: datetime | str | None, lang: str = 'en') -> str:
    if value is None:
        return '—'
    if isinstance(value, str):
        return value[:10]
    try:
        return format_date_for(lang, value)
    except (TypeError, ValueError, AttributeError):
        return str(value)


def _localize_decimal(text: str, lang: str) -> str:
    """Swap the dot of an already formatted number for the language's separator."""
    return text.replace('.', ',') if writes_decimal_comma(lang) else text


def filter_format_qty(value: Decimal | float | str | None, lang: str = 'en') -> str:
    if value is None:
        return '—'
    try:
        d = Decimal(str(value))
        normalized = d.normalize()
        return _localize_decimal(f'{normalized:f}', lang)
    except (InvalidOperation, ValueError):
        return str(value)


def filter_format_decimal(value: Decimal | float | str | None, lang: str = 'en') -> str:
    if value is None:
        return '—'
    try:
        return _localize_decimal(f'{Decimal(str(value)):.2f}', lang)
    except (InvalidOperation, ValueError):
        return str(value)


def filter_format_unit_price(
    value: Decimal | float | str | None, lang: str = 'en'
) -> str:
    """The price of one: two decimals, and more only where it has them."""
    if value is None:
        return '—'
    try:
        price = Decimal(str(value))
        places = max(2, -int(price.normalize().as_tuple().exponent))
        return _localize_decimal(f'{price:.{places}f}', lang)
    except (InvalidOperation, ValueError):
        return str(value)


def filter_format_pct(value: Decimal | float | str | None, lang: str = 'en') -> str:
    if value is None:
        return '—'
    try:
        d = Decimal(str(value))
        if d == d.to_integral_value():
            return f'{int(d)}%'
        return _localize_decimal(f'{d:.2f}%', lang)
    except (InvalidOperation, ValueError):
        return f'{value}%'


# ---------------------------------------------------------------------------
# Printed code geometry
# ---------------------------------------------------------------------------
# A Code128 scans if its module (narrowest bar) and bar height are right. Both are
# set here in mm and become the image's intrinsic size, which templates must not
# scale. ISO/IEC 15417 asks for a height of at least 6.35 mm or 15% of the symbol
# length.
CODE128_MODULE_WIDTH_MM = 0.40
CODE128_BAR_HEIGHT_MM = 11.0
# The header column for codes. A longer number narrows the module, never below the
# floor: overflowing beats unreadable.
CODE128_MAX_WIDTH_MM = 85.0
CODE128_MIN_MODULE_WIDTH_MM = 0.25
# Quiet zone, in modules, on each side (ISO/IEC 15417: at least 10).
_CODE128_QUIET_MODULES = 10

# A phone camera reads this comfortably; the code grows with its payload.
QR_MODULE_SIZE_MM = 0.6
QR_MIN_SIZE_MM = 16.0
QR_MAX_SIZE_MM = 20.0


@dataclass(frozen=True)
class PrintedCode:
    """A code image with the size it must print at.

    ``data_uri`` is embeddable; ``width_mm``/``height_mm`` are the intrinsic size,
    so a template setting no CSS size prints it correctly.
    """

    data_uri: str
    width_mm: float
    height_mm: float
    module_width_mm: float


_SVG_CANVAS_RE = re.compile(
    r'<svg[^>]*\swidth="([\d.]+)mm"[^>]*\sheight="([\d.]+)mm"', re.IGNORECASE
)


def _render_code128_svg(
    value: str, module_width_mm: float, bar_height_mm: float
) -> tuple[bytes, float, float]:
    """Render the symbol and report the canvas size the renderer produced."""
    code128 = barcode_lib.get('code128', value, writer=barcode_lib.writer.SVGWriter())
    buf = io.BytesIO()
    code128.write(
        buf,
        options={
            'write_text': False,
            'module_width': module_width_mm,
            'module_height': bar_height_mm,
            'quiet_zone': _CODE128_QUIET_MODULES * module_width_mm,
        },
    )
    buf.seek(0)
    svg = buf.read()
    match = _SVG_CANVAS_RE.search(svg.decode('utf-8', errors='replace'))
    if match is None:  # pragma: no cover — the writer always emits both
        raise RuntimeError('Code128 SVG carries no canvas size')
    return svg, float(match.group(1)), float(match.group(2))


def generate_code128(
    value: str,
    *,
    module_width_mm: float = CODE128_MODULE_WIDTH_MM,
    bar_height_mm: float = CODE128_BAR_HEIGHT_MM,
    max_width_mm: float = CODE128_MAX_WIDTH_MM,
    min_module_width_mm: float = CODE128_MIN_MODULE_WIDTH_MM,
) -> PrintedCode:
    """Code128 as an SVG sized in millimetres, sharp at any printer resolution.

    The size is read off the rendered canvas: quiet zone and margins are the
    renderer's.
    """
    svg, width_mm, height_mm = _render_code128_svg(
        value, module_width_mm, bar_height_mm
    )
    if width_mm > max_width_mm:
        module_width_mm = max(
            min_module_width_mm, module_width_mm * max_width_mm / width_mm
        )
        svg, width_mm, height_mm = _render_code128_svg(
            value, module_width_mm, bar_height_mm
        )
    return PrintedCode(
        data_uri='data:image/svg+xml;base64,' + base64.b64encode(svg).decode('ascii'),
        width_mm=width_mm,
        height_mm=height_mm,
        module_width_mm=module_width_mm,
    )


def generate_qr(
    value: str,
    *,
    module_size_mm: float = QR_MODULE_SIZE_MM,
    min_size_mm: float = QR_MIN_SIZE_MM,
    max_size_mm: float = QR_MAX_SIZE_MM,
) -> PrintedCode:
    """QR as a data-URI PNG together with the size it prints at."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=3,
    )
    qr.add_data(value)
    qr.make(fit=True)
    img = qr.make_image(fill_color='black', back_color='white').convert('L')
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    # ``modules_count`` excludes the border, which prints as the quiet zone.
    side_modules = qr.modules_count + 2 * qr.border
    size_mm = min(max_size_mm, max(min_size_mm, side_modules * module_size_mm))
    return PrintedCode(
        data_uri='data:image/png;base64,'
        + base64.b64encode(buf.read()).decode('ascii'),
        width_mm=round(size_mm, 3),
        height_mm=round(size_mm, 3),
        module_width_mm=round(size_mm / side_modules, 3),
    )


def generate_code128_base64(value: str) -> str:
    """Code128 data URI at the standard print geometry."""
    return generate_code128(value).data_uri


def generate_qr_base64(value: str) -> str:
    """QR data URI at the standard print geometry."""
    return generate_qr(value).data_uri


def country_name(code: str, lang: str = 'en') -> str:
    """Localised name of an ISO 3166-1 alpha-2 code (Babel), else the input itself.

    An unknown ``lang`` falls back to English.
    """
    locale = _BABEL_LOCALES.get(lang, _BABEL_LOCALES['en'])
    return locale.territories.get(code) or code


_BABEL_LOCALES: dict[str, Any] = {lang: Locale(lang) for lang in SUPPORTED_LANGUAGES}


#: Languages whose readers write a postal address as "90-001 Łódź".
_POSTAL_CODE_FIRST_LANGUAGES = frozenset({'pl', 'de', 'fr', 'es', 'pt'})


def format_partner_address(
    address: dict[str, Any] | None, lang: str = 'en'
) -> str | None:
    if not address:
        return None
    parts = []
    street = address.get('street')
    if street:
        parts.append(street)
    city, postal_code = address.get('city'), address.get('postal_code')
    if lang[:2] in _POSTAL_CODE_FIRST_LANGUAGES:
        # "90-001 Łódź": the code and the town are one element of the line.
        town = ' '.join(str(part) for part in (postal_code, city) if part)
        if town:
            parts.append(town)
    else:
        parts.extend(str(part) for part in (city, postal_code) if part)
    country = address.get('country')
    if country:
        parts.append(country_name(str(country), lang))
    return ', '.join(parts) if parts else None


def _in_document_language(func: Any) -> Any:
    """Bind a number/unit formatter to the ``lang`` the template renders in."""

    @pass_context
    def bound(ctx: Context, value: Any) -> str:
        return str(func(value, ctx.get('lang') or 'en'))

    return bound


def filter_unit_label(symbol: str | None, lang: str = 'en') -> str:
    """The unit as the document's language writes it ("szt." for ``pcs``)."""
    if not symbol:
        return '—'
    return get_unit_label(symbol, cast(Language, lang[:2]))


def register_pdf_filters(env: Environment) -> None:
    env.filters['format_date'] = _in_document_language(filter_format_date)
    env.filters['format_qty'] = _in_document_language(filter_format_qty)
    env.filters['format_decimal'] = _in_document_language(filter_format_decimal)
    env.filters['format_pct'] = _in_document_language(filter_format_pct)
    env.filters['format_unit_price'] = _in_document_language(filter_format_unit_price)
    env.filters['unit_label'] = _in_document_language(filter_unit_label)


COMMON_PDF_LABELS_EN: dict[str, str] = {
    'name': 'Name',
    'tax_id': 'Tax ID',
    'address': 'Address',
    'unit': 'Unit',
    'unit_price': 'Unit Price',
    'total_net': 'Net Total',
    'total_gross': 'Gross Total',
    'notes': 'Notes',
    'sig_prepared': 'Prepared by',
    'sig_approved': 'Approved by',
    'created': 'Created',
    'sig_hint': 'Name, date, signature',
}

COMMON_PDF_LABELS_PL: dict[str, str] = {
    'name': 'Nazwa',
    'tax_id': 'NIP',
    'address': 'Adres',
    'unit': 'J.m.',
    'unit_price': 'Cena jedn.',
    'total_net': 'Wartość netto',
    'total_gross': 'Wartość brutto',
    'notes': 'Uwagi',
    'sig_prepared': 'Sporządził',
    'sig_approved': 'Zatwierdził',
    'created': 'Wystawiono',
    'sig_hint': 'Imię, nazwisko, data, podpis',
}

COMMON_PDF_LABELS_DE: dict[str, str] = {
    'name': 'Name',
    'tax_id': 'Steuer-ID',
    'address': 'Adresse',
    'unit': 'Einheit',
    'unit_price': 'Einzelpreis',
    'total_net': 'Nettosumme',
    'total_gross': 'Bruttosumme',
    'notes': 'Anmerkungen',
    'sig_prepared': 'Erstellt von',
    'sig_approved': 'Genehmigt von',
    'created': 'Erstellt',
    'sig_hint': 'Name, Datum, Unterschrift',
}

COMMON_PDF_LABELS_FR: dict[str, str] = {
    'name': 'Nom',
    'tax_id': 'N° de TVA',
    'address': 'Adresse',
    'unit': 'Unité',
    'unit_price': 'Prix unitaire',
    'total_net': 'Total net',
    'total_gross': 'Total brut',
    'notes': 'Remarques',
    'sig_prepared': 'Établi par',
    'sig_approved': 'Approuvé par',
    'created': 'Créé',
    'sig_hint': 'Nom, date, signature',
}

COMMON_PDF_LABELS_ES: dict[str, str] = {
    'name': 'Nombre',
    'tax_id': 'NIF',
    'address': 'Dirección',
    'unit': 'Unidad',
    'unit_price': 'Precio unitario',
    'total_net': 'Total neto',
    'total_gross': 'Total bruto',
    'notes': 'Notas',
    'sig_prepared': 'Preparado por',
    'sig_approved': 'Aprobado por',
    'created': 'Creado',
    'sig_hint': 'Nombre, fecha, firma',
}

COMMON_PDF_LABELS_PT: dict[str, str] = {
    'name': 'Nome',
    'tax_id': 'CNPJ/CPF',
    'address': 'Endereço',
    'unit': 'Unid.',
    'unit_price': 'Preço unitário',
    'total_net': 'Total líquido',
    'total_gross': 'Total bruto',
    'notes': 'Observações',
    'sig_prepared': 'Preparado por',
    'sig_approved': 'Aprovado por',
    'created': 'Criado em',
    'sig_hint': 'Nome, data, assinatura',
}

DOC_STATUS_LABELS_EN: dict[str, str] = {
    'DRAFT': 'Draft',
    'CONFIRMED': 'Confirmed',
    'CLOSED': 'Closed',
    'COMPLETED': 'Completed',
    'CANCELLED': 'Cancelled',
}

DOC_STATUS_LABELS_PL: dict[str, str] = {
    'DRAFT': 'Projekt',
    'CONFIRMED': 'Potwierdzone',
    'CLOSED': 'Zamknięte',
    'COMPLETED': 'Zakończone',
    'CANCELLED': 'Anulowane',
}

DOC_STATUS_LABELS_DE: dict[str, str] = {
    'DRAFT': 'Entwurf',
    'CONFIRMED': 'Bestätigt',
    'CLOSED': 'Geschlossen',
    'COMPLETED': 'Abgeschlossen',
    'CANCELLED': 'Storniert',
}

DOC_STATUS_LABELS_FR: dict[str, str] = {
    'DRAFT': 'Brouillon',
    'CONFIRMED': 'Confirmé',
    'CLOSED': 'Clôturé',
    'COMPLETED': 'Terminé',
    'CANCELLED': 'Annulé',
}

DOC_STATUS_LABELS_ES: dict[str, str] = {
    'DRAFT': 'Borrador',
    'CONFIRMED': 'Confirmado',
    'CLOSED': 'Cerrado',
    'COMPLETED': 'Completado',
    'CANCELLED': 'Cancelado',
}

DOC_STATUS_LABELS_PT: dict[str, str] = {
    'DRAFT': 'Rascunho',
    'CONFIRMED': 'Confirmado',
    'CLOSED': 'Fechado',
    'COMPLETED': 'Concluído',
    'CANCELLED': 'Cancelado',
}


def get_doc_status_map(lang: str) -> dict[str, str]:
    return pick_by_lang(
        lang,
        DOC_STATUS_LABELS_EN,
        pl=DOC_STATUS_LABELS_PL,
        de=DOC_STATUS_LABELS_DE,
        fr=DOC_STATUS_LABELS_FR,
        es=DOC_STATUS_LABELS_ES,
        pt=DOC_STATUS_LABELS_PT,
    )
