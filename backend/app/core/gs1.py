"""What a GS1 code says about the goods it is printed on.

A supplier's label carries the product's GTIN and, often, the lot and its
dates, in one of two syntaxes:

* an **element string** — GS1-128, GS1 DataMatrix, GS1 QR — either as printed
  under the symbol, ``(01)09506000134352(17)261231(10)AB12``, or as a reader
  sends it: ``010950600013435217261231`` + ``10AB12``, where a variable-length
  field followed by another ends with FNC1 (ASCII 29), sometimes behind a
  symbology identifier (``]C1``, ``]d2``, ``]Q3``);
* a **GS1 Digital Link** — an address on any domain with ``/01/{gtin}`` in its
  path, the lot as ``/10/{lot}`` and the dates in its query.

A lot has no fixed length, so a string with no separator, no brackets and no
address cannot show where one ends: a lot that reads as running into a date
is then left out, not guessed.

Four elements are read: the GTIN (01), the lot (10), the best-before date (15)
and the expiry date (17). Every other one is stepped over. The address of a
Digital Link is read as text; nothing is ever fetched from it.
"""

from __future__ import annotations

import re
from calendar import monthrange
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from urllib.parse import parse_qs, unquote, urlsplit

from app.core.barcode import gtin_check_digit, is_carton_gtin

#: FNC1 as a reader transmits it between two elements.
SEPARATOR = '\x1d'

#: What a reader set to name the symbology puts in front of a GS1 code.
_SYMBOLOGY_IDENTIFIERS = (']C1', ']d2', ']Q3')

#: The longest lot number AI 10 holds. A longer one is two fields run into
#: each other by a reader that dropped the separator.
_MAX_LOT_LENGTH = 20

#: The elements whose length GS1 predefines, by the first two digits of the
#: identifier: the length of identifier and data together. Any other element
#: runs to the next separator.
_PREDEFINED_LENGTHS = {
    '00': 20,
    '01': 16,
    '02': 16,
    '03': 16,
    '04': 18,
    '11': 8,
    '12': 8,
    '13': 8,
    '14': 8,
    '15': 8,
    '16': 8,
    '17': 8,
    '18': 8,
    '19': 8,
    '20': 4,
    '31': 10,
    '32': 10,
    '33': 10,
    '34': 10,
    '35': 10,
    '36': 10,
    '41': 16,
}

_BRACKETED_IDENTIFIER = re.compile(r'\((\d{2,4})\)')


@dataclass(frozen=True)
class Gs1Code:
    """The elements of a GS1 code that Inventari reads."""

    #: Fourteen digits, a shorter GTIN padded with leading zeros.
    gtin: str
    lot: str | None = None
    best_before: date | None = None
    expiry: date | None = None
    #: The code carried a lot that cannot be read off it, for the person to
    #: type from the pack.
    lot_unclear: bool = False

    @property
    def is_carton(self) -> bool:
        """Whether the GTIN names a pack of a product, or a variable-measure
        item, rather than the product itself."""
        return is_carton_gtin(self.gtin)

    @property
    def product_code(self) -> str:
        """The GTIN as a product stores it: a GTIN-14 that only pads a
        shorter number with a leading zero is that GTIN-13."""
        return self.gtin[1:] if self.gtin.startswith('0') else self.gtin

    @property
    def lot_date(self) -> date | None:
        """The date the lot is kept under: its expiry, and without one its
        best-before."""
        return self.expiry or self.best_before


def parse_gs1(code: str, *, today: date | None = None) -> Gs1Code | None:
    """Read *code* as a GS1 element string or Digital Link.

    ``None`` for anything else, and for a code whose GTIN is absent or fails
    its check digit: such a code names no product, so it is looked up as the
    text it is. *today* decides the century of the two-digit years.
    """
    text = code.strip(' \t\r\n')
    link = text[:8].lower().startswith(('http://', 'https://'))
    elements = _digital_link_elements(text) if link else _element_string_elements(text)
    values: dict[str, str] = {}
    for identifier, value in elements:
        values.setdefault(identifier, value)

    gtin = _gtin14(values.get('01', ''))
    if gtin is None:
        return None
    lot = values.get('10', '').strip() or None
    today = today or datetime.now(UTC).date()
    unclear = lot is not None and (
        len(lot) > _MAX_LOT_LENGTH
        or (not link and not _shows_field_ends(text) and _runs_into_a_date(lot, today))
    )
    return Gs1Code(
        gtin=gtin,
        lot=None if unclear else lot,
        best_before=_date(values.get('15'), today),
        expiry=_date(values.get('17'), today),
        lot_unclear=unclear,
    )


def _shows_field_ends(text: str) -> bool:
    """Whether an element string says where its variable-length fields end:
    by brackets, or by a separator past the one a symbol may open with."""
    if text.startswith(_SYMBOLOGY_IDENTIFIERS):
        text = text[3:]
    return text.startswith('(') or SEPARATOR in text.lstrip(SEPARATOR)


def _runs_into_a_date(lot: str, today: date) -> bool:
    """Whether *lot* ends in what reads as a best-before or expiry element. A
    lot of exactly that length is a lot: none is empty."""
    return (
        len(lot) > 8
        and lot[-8:-6] in ('15', '17')
        and _date(lot[-6:], today) is not None
    )


def _gtin14(digits: str) -> str | None:
    if not (digits.isascii() and digits.isdigit()):
        return None
    if len(digits) not in (8, 12, 13, 14):
        return None
    if gtin_check_digit(digits[:-1]) != digits[-1]:
        return None
    return digits.zfill(14)


def _element_string_elements(text: str) -> Iterable[tuple[str, str]]:
    marked = text.startswith(_SYMBOLOGY_IDENTIFIERS)
    if marked:
        text = text[3:]
    if text.startswith('('):
        parts = _BRACKETED_IDENTIFIER.split(text)
        return (
            zip(parts[1::2], (v.strip(SEPARATOR) for v in parts[2::2]), strict=True)
            if parts[0] == ''
            else []
        )
    # With nothing to say it is GS1 — no identifier, no separator — only a
    # string that opens with a GTIN and is longer than any plain barcode is
    # read as one.
    if not (
        marked
        or SEPARATOR in text
        or (text.startswith('01') and len(text) >= _PREDEFINED_LENGTHS['01'])
    ):
        return []
    return _raw_elements(text)


def _raw_elements(text: str) -> Iterable[tuple[str, str]]:
    at = 0
    while at < len(text):
        if text[at] == SEPARATOR:
            at += 1
            continue
        length = _PREDEFINED_LENGTHS.get(text[at : at + 2])
        if length is None:
            end = text.find(SEPARATOR, at)
            end = len(text) if end < 0 else end
        else:
            end = at + length
        # The identifiers read here are two digits long, so a longer one
        # (240, 3103…) leaves its own digits in a value nothing looks up.
        yield text[at : at + 2], text[at + 2 : end]
        at = end


def _digital_link_elements(text: str) -> Iterable[tuple[str, str]]:
    try:
        parts = urlsplit(text)
    except ValueError:
        return []
    segments = [unquote(segment) for segment in parts.path.split('/')]
    # The path may start with anything the domain's owner likes; the GTIN's
    # own segment opens the identification, and qualifiers follow in pairs.
    start = next(
        (
            index
            for index in range(len(segments) - 1)
            if segments[index] == '01' and _gtin14(segments[index + 1])
        ),
        None,
    )
    if start is None:
        return []
    path = segments[start:]
    elements = list(zip(path[::2], path[1::2], strict=False))
    query = parse_qs(parts.query)
    elements += [(key, query[key][0]) for key in ('15', '17') if key in query]
    return elements


def _date(value: str | None, today: date) -> date | None:
    """A YYMMDD element as a date; day 00 is the last day of the month.

    The century is the one GS1 General Specifications 7.12 gives: the year
    lands no more than 49 years ahead of this one and no more than 50 behind.
    """
    if not value or len(value) != 6 or not (value.isascii() and value.isdigit()):
        return None
    year, month, day = int(value[:2]), int(value[2:4]), int(value[4:])
    century = today.year - today.year % 100
    ahead = year - today.year % 100
    if ahead >= 51:
        century -= 100
    elif ahead <= -50:
        century += 100
    year += century
    if not 1 <= month <= 12:
        return None
    last = monthrange(year, month)[1]
    if day > last:
        return None
    return date(year, month, day or last)
