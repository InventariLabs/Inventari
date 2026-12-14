"""The words of the register's exported file, in the reader's language.

The types and statuses read as the screens name them
(``warehouse:types.*`` and ``warehouse:status.*``), so a row of the file is
recognised as the document it was on the page.
"""

from __future__ import annotations

from decimal import Decimal

from app.core.utils import pick_by_lang
from app.i18n.service import get_current_lang, writes_decimal_comma

from . import document_types as dt

_HEADERS_EN = (
    'Document Number',
    'Type',
    'Date',
    'Partner',
    'Source Location',
    'Target Location',
    'Net',
    'Tax',
    'Gross',
    'Currency',
    'Status',
)
_HEADERS_PL = (
    'Numer dokumentu',
    'Typ',
    'Data',
    'Kontrahent',
    'Z miejsca',
    'Do miejsca',
    'Netto',
    'VAT',
    'Brutto',
    'Waluta',
    'Status',
)
_HEADERS_DE = (
    'Belegnummer',
    'Typ',
    'Datum',
    'Partner',
    'Quell-Lagerort',
    'Ziel-Lagerort',
    'Netto',
    'MwSt.',
    'Brutto',
    'Währung',
    'Status',
)
_HEADERS_FR = (
    'Numéro du document',
    'Type',
    'Date',
    'Partenaire',
    'Emplacement source',
    'Emplacement cible',
    'Net',
    'TVA',
    'Brut',
    'Devise',
    'Statut',
)
_HEADERS_ES = (
    'Número de documento',
    'Tipo',
    'Fecha',
    'Socio',
    'Ubicación origen',
    'Ubicación destino',
    'Neto',
    'Impuesto',
    'Bruto',
    'Moneda',
    'Estado',
)
_HEADERS_PT = (
    'Número do documento',
    'Tipo',
    'Data',
    'Parceiro',
    'Local de origem',
    'Local de destino',
    'Líquido',
    'Imposto',
    'Bruto',
    'Moeda',
    'Status',
)

_TYPES_EN = {
    'IN': 'Receipt',
    'OUT': 'Delivery',
    'INT': 'Transfer',
    'INTERNAL_IN': 'Internal receipt',
    'INTERNAL_OUT': 'Internal issue',
    'CORRECTION': 'Correction',
    'SCRAP': 'Scrap',
    'ADJUSTMENT': 'Adjustment',
}
_TYPES_PL = {
    'IN': 'Przyjęcie (PZ)',
    'OUT': 'Wydanie (WZ)',
    'INT': 'Przesunięcie (MM)',
    'INTERNAL_IN': 'Przyjęcie wewnętrzne (PW)',
    'INTERNAL_OUT': 'Rozchód wewnętrzny (RW)',
    'CORRECTION': 'Korekta (KOR)',
    'SCRAP': 'Złomowanie (ZL)',
    'ADJUSTMENT': 'Wyrównanie stanu (ADJ)',
}
_TYPES_DE = {
    'IN': 'Wareneingang',
    'OUT': 'Auslieferung',
    'INT': 'Umlagerung',
    'INTERNAL_IN': 'Interner Zugang',
    'INTERNAL_OUT': 'Interner Abgang',
    'CORRECTION': 'Korrektur',
    'SCRAP': 'Ausschuss',
    'ADJUSTMENT': 'Bestandsausgleich',
}
_TYPES_FR = {
    'IN': 'Réception',
    'OUT': 'Livraison',
    'INT': 'Transfert',
    'INTERNAL_IN': 'Réception interne',
    'INTERNAL_OUT': 'Sortie interne',
    'CORRECTION': 'Correction',
    'SCRAP': 'Rebut',
    'ADJUSTMENT': 'Ajustement',
}
_TYPES_ES = {
    'IN': 'Recepción',
    'OUT': 'Entrega',
    'INT': 'Transferencia',
    'INTERNAL_IN': 'Recepción interna',
    'INTERNAL_OUT': 'Salida interna',
    'CORRECTION': 'Corrección',
    'SCRAP': 'Desecho',
    'ADJUSTMENT': 'Ajuste',
}
_TYPES_PT = {
    'IN': 'Recebimento',
    'OUT': 'Entrega',
    'INT': 'Transferência',
    'INTERNAL_IN': 'Entrada interna',
    'INTERNAL_OUT': 'Saída interna',
    'CORRECTION': 'Correção',
    'SCRAP': 'Baixa por perda',
    'ADJUSTMENT': 'Ajuste',
}


def headers() -> tuple[str, ...]:
    """The column names, in the order the rows are written."""
    return pick_by_lang(
        get_current_lang(),
        _HEADERS_EN,
        pl=_HEADERS_PL,
        de=_HEADERS_DE,
        fr=_HEADERS_FR,
        es=_HEADERS_ES,
        pt=_HEADERS_PT,
    )


def type_word(doc_type: str) -> str:
    """*doc_type* as the screens name it; an unknown one stays as stored."""
    words = pick_by_lang(
        get_current_lang(),
        _TYPES_EN,
        pl=_TYPES_PL,
        de=_TYPES_DE,
        fr=_TYPES_FR,
        es=_TYPES_ES,
        pt=_TYPES_PT,
    )
    return words.get(dt.LEGACY_MAP.get(doc_type, doc_type), doc_type)


def amount(value: Decimal | None) -> str:
    """*value* as stored, with the decimal mark the reader's spreadsheet reads."""
    if value is None:
        return ''
    stated = str(value)
    return (
        stated.replace('.', ',') if writes_decimal_comma(get_current_lang()) else stated
    )
