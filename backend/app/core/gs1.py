"""What a GS1 code says about the goods it is printed on.

Two syntaxes are read:

* an **element string** (GS1-128, DataMatrix, QR), either as printed under the
  symbol, ``(01)09506000134352(17)261231(10)AB12``, or as a reader sends it,
  ``010950600013435217261231`` + ``10AB12``, where a variable-length field
  followed by another ends with FNC1 (ASCII 29), sometimes behind a symbology
  identifier (``]C1``, ``]d2``, ``]Q3``);
* a **GS1 Digital Link**: an address on any domain with ``/01/{gtin}`` in its
  path, the lot as ``/10/{lot}`` and the dates in its query.

A lot has no fixed length: with no separator, brackets or address, one that
reads as running into a date is left out, not guessed.

Only the GTIN (01), lot (10), best-before (15) and expiry (17) are read. A
Digital Link is parsed as text and never fetched.
"""

from __future__ import annotations

import re
from calendar import monthrange
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from urllib.parse import parse_qs, unquote, urlsplit

from app.core.barcode import gtin_check_digit, is_carton_gtin

#: FNC1 as a reader transmits it.
SEPARATOR = '\x1d'

#: Symbology identifiers a reader may put in front of a GS1 code.
_SYMBOLOGY_IDENTIFIERS = (']C1', ']d2', ']Q3')

#: AI 10's limit; a longer lot is two fields a reader ran together.
_MAX_LOT_LENGTH = 20

#: Predefined lengths (identifier plus data) by the identifier's first two
#: digits; other elements run to the next separator.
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
        """Whether the GTIN names a pack or a variable-measure item, not the
        product itself."""
        return is_carton_gtin(self.gtin)

    @property
    def product_code(self) -> str:
        """The GTIN as a product stores it: a zero-padded GTIN-14 is its
        GTIN-13."""
        return self.gtin[1:] if self.gtin.startswith('0') else self.gtin

    @property
    def lot_date(self) -> date | None:
        """The lot's date: the expiry, else the best-before."""
        return self.expiry or self.best_before


def parse_gs1(code: str, *, today: date | None = None) -> Gs1Code | None:
    """Read *code* as a GS1 element string or Digital Link.

    ``None`` for anything else, and when the GTIN is absent or fails its check
    digit, so the code is looked up as plain text. *today* decides the century
    of two-digit years.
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
    """Whether brackets, or a separator other than a leading one, show where
    variable-length fields end."""
    if text.startswith(_SYMBOLOGY_IDENTIFIERS):
        text = text[3:]
    return text.startswith('(') or SEPARATOR in text.lstrip(SEPARATOR)


def _runs_into_a_date(lot: str, today: date) -> bool:
    """Whether *lot* ends in what reads as a date element. An exact element's
    length is a lot, since a lot is never empty."""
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
    # With neither identifier nor separator, only a string that opens with 01
    # and is long enough for a GTIN element is read as GS1.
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
        # The identifiers read here have two digits; a longer one (240, 3103…)
        # leaves digits in a value nothing looks up.
        yield text[at : at + 2], text[at + 2 : end]
        at = end


def _digital_link_elements(text: str) -> Iterable[tuple[str, str]]:
    try:
        parts = urlsplit(text)
    except ValueError:
        return []
    segments = [unquote(segment) for segment in parts.path.split('/')]
    # The domain owner's path may precede; 01 with a valid GTIN opens the
    # identification, then qualifiers come in pairs.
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
    """A YYMMDD element as a date; day 00 is the month's last day.

    Century per GS1 General Specifications 7.12: at most 49 years ahead of this
    year and 50 behind.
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
