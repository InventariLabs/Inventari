"""Reading a spreadsheet for an import — the part every entity shares.

How a row is read and how a refusal is worded; what a row becomes is the
entity's own.
"""

import re
from collections import Counter
from collections.abc import Iterable
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from math import isnan
from typing import Any, cast
from unicodedata import category
from zipfile import BadZipFile

import pandas as pd
from babel.numbers import list_currencies
from pydantic import ValidationError

from app.core.exceptions import (
    AppException,
    EntityNotFoundError,
    NotFoundException,
    QuotaExceededError,
    ServiceRejectionError,
    is_reader_facing_value_error,
    keyed_refusal,
    refusal_code_of,
)
from app.core.interceptors import InterceptorError
from app.core.logging import get_logger
from app.core.upload_validation import MAX_IMPORT_ROWS
from app.i18n._validation import translate_validation_error
from app.i18n.service import get_current_lang, writes_decimal_comma
from app.schemas.validators import normalize_sku

logger = get_logger(__name__)

#: Encodings tried in order: Excel in most European locales writes cp1250, and
#: ``utf-8-sig`` reads utf-8 with or without a BOM.
_CSV_ENCODINGS = ('utf-8-sig', 'cp1250')

#: File delimiters in the order consulted: the comma first, another only when
#: it cannot be right. Ranking by column count would let semicolons inside a
#: quoted header cell steal a working comma split, and sniffing the whole file
#: mangles small sheets (pandas invents separators).
_CSV_DELIMITERS = (',', ';', '\t')

#: Clipboard delimiters: a spreadsheet paste is tabs, and a comma inside a
#: header cell ("Name, full") must not steal the split.
PASTE_DELIMITERS = ('\t', ';', ',')

#: Lines the delimiter probe reads. A candidate must split them all into the
#: same field count, so the header alone cannot decide.
_DELIMITER_PROBE_ROWS = 5


def _pick_delimiter(
    lines: list[str], candidates: tuple[str, ...] = _CSV_DELIMITERS
) -> str:
    """The candidate the sheet's first lines agree on.

    A candidate qualifies when every probed line gives the same field count,
    above one, with every quote character opening or closing a quoted field: a
    quote inside a field's text means the candidate read content as structure
    (the semicolons in 'nazwa,"opis; a; b; c",ilosc'). The widest split wins,
    the caller's order breaks a tie (a file is comma-first, clipboard tab-first).
    No qualifying candidate leaves the comma.
    """
    probe = [line for line in lines if line.strip()]
    best: str | None = None
    best_width = 1
    for delimiter in candidates:
        counts = {_probe_fields(line, delimiter) for line in probe}
        if len(counts) != 1:
            continue
        width = counts.pop()
        if width is not None and width > best_width:
            best, best_width = delimiter, width
    return best if best is not None else ','


def _probe_fields(line: str, delimiter: str) -> int | None:
    """How many fields the line splits into, or ``None`` when a quote sits
    anywhere but at a field's start or inside a quoted field (doubled quote =
    escaped), or never closes. A trailing carriage return is ignored.
    """
    fields = 1
    in_quotes = False
    at_field_start = True
    i = 0
    while i < len(line):
        ch = line[i]
        i += 1
        if ch == '\r':
            continue
        if in_quotes:
            if ch == '"':
                if i < len(line) and line[i] == '"':
                    i += 1  # an escaped quote: content, not the closing one
                else:
                    in_quotes = False
        elif ch == '"':
            if not at_field_start:
                return None  # a quote inside a field's text: content read as structure
            in_quotes = True
        elif ch == delimiter:
            fields += 1
            at_field_start = True
            continue
        at_field_start = False
    if in_quotes:
        return None  # a quote that never closes: this parse invents a field
    return fields


def _header_is_text(header_line: str) -> bool:
    """A sheet's header is text, not control bytes.

    Only control characters (``Cc``) disqualify, bar tab and carriage return. A
    no-break space, soft hyphen or zero-width space is text (``isprintable``
    disagrees), and falling to cp1250 over one turns a correct utf-8 sheet into
    mojibake under a 200.
    """
    return all(ch in ('\t', '\r') or category(ch) != 'Cc' for ch in header_line)


#: The ``attrs`` key of a frame read from delimited text: every value is the
#: text as typed, unlike a workbook's number cell, a float's text.
_TEXT_SHEET = 'typed_text'

#: The ``attrs`` key naming the delimiter a delimited upload was read with.
CSV_DELIMITER_ATTR = 'csv_delimiter'


def read_csv_sheet(
    content: bytes, delimiters: tuple[str, ...] = _CSV_DELIMITERS, **kwargs: Any
) -> pd.DataFrame:
    """A CSV upload as a DataFrame, tolerant of how the spreadsheet saved it.

    The delimiter is picked from the first lines among ``delimiters``, the
    encoding from ``_CSV_ENCODINGS``. Every cell is read as text (``dtype=str``):
    inferred, a digit column loses its leading zeros ('007' is a serial number)
    for good. Keyword arguments pass through to pandas (``nrows`` keeps a
    header-only read cheap).
    """
    last_decode_error: UnicodeDecodeError | None = None
    for encoding in _CSV_ENCODINGS:
        # A later probe row this encoding cannot decode only shortens the
        # probe; pd.read_csv still owns the full-file refusal.
        parts = content.split(b'\n', _DELIMITER_PROBE_ROWS)
        probe_sources = parts[:-1] if len(parts) > _DELIMITER_PROBE_ROWS else parts
        try:
            header_line = probe_sources[0].decode(encoding)
        except UnicodeDecodeError as e:
            last_decode_error = e
            continue
        probe = [header_line]
        for raw_line in probe_sources[1:]:
            try:
                probe.append(raw_line.decode(encoding))
            except UnicodeDecodeError:
                break
        if not _header_is_text(header_line):
            # cp1250 decodes 251 of 256 bytes, so a binary file would pass as
            # one garbage column: control characters in the header reject this
            # encoding.
            if last_decode_error is None:
                # Point the refusal at the first control character, not a made-up
                # position 0 (the offset counts characters, which is bytes for
                # the single-byte encodings).
                stop = next(
                    index
                    for index, ch in enumerate(header_line)
                    if ch not in ('\t', '\r') and category(ch) == 'Cc'
                )
                last_decode_error = UnicodeDecodeError(
                    encoding,
                    content,
                    stop,
                    stop + 1,
                    'the header row is not text',
                )
            continue
        try:
            delimiter = _pick_delimiter(probe, delimiters)
            frame = pd.read_csv(
                BytesIO(content),
                sep=delimiter,
                encoding=encoding,
                dtype=str,
                **kwargs,
            )
            frame.attrs[_TEXT_SHEET] = True
            frame.attrs[CSV_DELIMITER_ATTR] = delimiter
            return frame
        except UnicodeDecodeError as e:
            # The header decoded but a later row did not: try the next one.
            last_decode_error = e
    assert last_decode_error is not None
    raise last_decode_error


def read_sheet(content: bytes, filename: str, **kwargs: Any) -> pd.DataFrame:
    """The raw frame: every data row of the upload, every cell typed as the
    text it is (``dtype=str``), so leading zeros survive.

    The one place a spreadsheet turns into a frame: ``.csv`` (any case) through
    the tolerant reader, anything else through Excel, where keyword arguments go
    to pandas (``sheet_name``). A preview reads this; turning rows into records
    reads :func:`read_rows`, which adds blanks and the row cap.

    'NA', 'N/A' and 'NULL' read as missing on both branches, for every door: an
    equipment row whose only name is 'NA' is refused at import as missing.
    """
    try:
        if filename.lower().endswith('.csv'):
            return read_csv_sheet(content)
        return pd.read_excel(BytesIO(content), dtype=str, **kwargs)
    except (BadZipFile, pd.errors.ParserError, ValueError, OSError) as e:
        # A workbook truncated mid-download raises BadZipFile, no subclass of
        # the parse errors: unlisted, it would answer 500.
        logger.warning('Spreadsheet unreadable: %s', e)
        raise ServiceRejectionError('sheet_unreadable') from e


def refuse_beyond_row_cap(count: int) -> None:
    """Refuse a row count past the import cap, worded once for every import door."""
    if count > MAX_IMPORT_ROWS:
        raise ServiceRejectionError(
            'import_too_many_rows', count=count, limit=MAX_IMPORT_ROWS
        )


def read_rows(content: bytes, filename: str) -> pd.DataFrame:
    """Every data row of the upload, blanks read as None, within the row cap."""
    df = read_sheet(content, filename)
    df = df.where(pd.notnull(df), None)
    refuse_beyond_row_cap(len(df))
    return df


def cell_text(raw: Any) -> str | None:
    """A cell as the reader typed it, or None when it is blank.

    The reader types sheets as text; the float branch is for a frame that came
    without it, where one blank turns a digit column (a barcode) into floats.
    """
    if raw is None:
        return None
    if isinstance(raw, float):
        if isnan(raw):
            return None
        if raw.is_integer():
            return str(int(raw))
    text = str(raw).strip()
    return text or None


def row_text(row: pd.Series, col: str | None) -> str | None:
    """A mapped cell as the reader typed it, or None when absent or blank."""
    if not col or col not in row.index:
        return None
    return cell_text(row[col])


def sku_from_cell(text: str, column: str) -> str:
    """A sheet's code in the shape every door keeps a SKU (the forms' shape too),
    or a refusal.
    """
    try:
        return cast(str, normalize_sku(text))
    except ServiceRejectionError:
        raise ServiceRejectionError(
            'import_column_sku_invalid', column=column, value=text
        ) from None


def row_get(row: pd.Series, mapping: dict[str, Any], key: str) -> Any:
    """Look up a mapped column value in a row, or None if not mapped/present."""
    col = mapping.get(key)
    if not col:
        return None
    return row.get(col)


def explained_row(
    exc: Exception, mapping: dict[str, Any], **where: Any
) -> dict[str, Any]:
    """One refused row of an import: *where* it is, why, and the refusal's code.

    The sentence is for the reader, never a repr. Foreseen refusals (validation,
    application exception, interceptor veto, quota) are reported as themselves;
    anything else is logged with its traceback and reported only as a failed row.
    ``code`` is left out when there is none.
    """
    code: str | None = None
    if isinstance(exc, EntityNotFoundError):
        exc = NotFoundException(exc.resource)
    if isinstance(exc, ValidationError):
        first = exc.errors()[0]
        field_name = str(first['loc'][0]) if first.get('loc') else ''
        column = mapping.get(field_name) or field_name
        sentence = str(
            ServiceRejectionError(
                'import_column_reason',
                column=column,
                reason=translate_validation_error(dict(first)),
            )
        )
        keyed = keyed_refusal(exc)
        code = keyed.code if keyed else None
    elif isinstance(exc, QuotaExceededError | InterceptorError) or (
        isinstance(exc, ValueError) and is_reader_facing_value_error(exc)
    ):
        # The quota is an expected refusal: kept out of the traceback logger,
        # so a 500-row sheet cannot log 500 stacks.
        sentence = str(exc)
        code = refusal_code_of(exc)
    elif isinstance(exc, AppException):
        detail = exc.detail
        if isinstance(detail, dict) and detail.get('message'):
            sentence = str(detail['message'])
        else:
            sentence = str(detail)
        code = refusal_code_of(exc)
    else:
        logger.exception('Import row failed')
        unforeseen = ServiceRejectionError('import_row_failed')
        sentence, code = str(unforeseen), unforeseen.code
    row = {**where, 'error': sentence}
    if code is not None:
        row['code'] = code
    return row


# ---------------------------------------------------------------------------
# Numbers and dates as a sheet's country writes them
# ---------------------------------------------------------------------------


class UnreadableCellError(ValueError):
    """A cell that is not the number or the date its column promises.

    The door that met it words the refusal; this carries only the cell.
    """


#: What may stand beside a price, in any case: ISO codes and till words ("zł",
#: "Ft"). Only beside a price: "3 ft" is also three feet and "2 cup" two cups.
_CURRENCY_CODES = frozenset(list_currencies())
_CURRENCY_WORDS = frozenset(
    {
        'zł',
        'zl',
        'kč',
        'kc',
        'kr',
        'ft',
        'lei',
        'fr',
    }
)


def _is_currency_word(word: str) -> bool:
    """Whether *word* is an ISO code or a till's word."""
    return word.upper() in _CURRENCY_CODES or word.lower() in _CURRENCY_WORDS


_LEADING_WORD = re.compile(r'^([^\W\d_]+)\.?\s*(.*)$', re.DOTALL)
_TRAILING_WORD = re.compile(r'^(.*?)\s*([^\W\d_]+)\.?$', re.DOTALL)

#: Digit groups a typographer separates with a space, a no-break space, a
#: narrow no-break space or an apostrophe ("1 289,00", "1'289.50").
_SPACE_GROUPS = re.compile(r"^\d{1,3}(?:[ \u00a0\u202f'\u2019]\d{3})+(?=[.,]\d*$|$)")

#: A float as Python and Excel write it when the cell holds a number
#: ("1e-05"): digits, a dot, an exponent — never a locale's separators.
_FLOAT_TEXT = re.compile(r'^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$')


#: The Brazilian real is written "R$": the R belongs to the symbol.
_REAL_SYMBOL = re.compile(r'(?<![^\W\d_])R\$')


def _strip_currency(text: str, money: bool) -> str:
    """The text without a currency symbol and, in a price, a code or word at an end."""
    text = _REAL_SYMBOL.sub('', text)
    text = ''.join(ch for ch in text if category(ch) != 'Sc').strip()
    if not money:
        return text
    lead = _LEADING_WORD.match(text)
    if lead and _is_currency_word(lead.group(1)):
        text = lead.group(2).strip()
    tail = _TRAILING_WORD.match(text)
    if tail and _is_currency_word(tail.group(2)):
        text = tail.group(1).strip()
    return text


def parse_sheet_number(
    raw: Any, dot_thousands: bool | None = None, *, money: bool = False
) -> Decimal:
    """A number cell as a ``Decimal``, read the way the sheet's country writes it.

    Raises ``UnreadableCellError`` when the cell is not a number. Currency
    symbols, spaces (no-break and narrow included) and apostrophes between digit
    groups are dropped, as is a currency code or word in a price (*money*);
    elsewhere a word refuses the cell. With both separators the last is the
    decimal mark; a repeated one groups thousands; a lone comma is decimal
    ("12,5"), except before exactly three digits, where it groups if the column
    says so or, undecided, in a dot-decimal language ("1,250" in English).

    A lone dot or comma before exactly three digits is the one cell no value
    settles: *dot_thousands* is its column's decision (:meth:`SheetColumns.number`).
    Undecided, a dot is the decimal mark a workbook writes ("2.125"), except in a
    comma-decimal language for a group ending in 0 ("1.200"), which a float's
    text never does. Any other lone dot is decimal.
    """
    text = cell_text(raw)
    if text is None:
        raise UnreadableCellError(raw)
    if _FLOAT_TEXT.match(text):
        return Decimal(text)
    sign, text = _signed_digits(text, raw, money)
    return Decimal(sign + _normalize_separators(text, dot_thousands))


def _signed_digits(text: str, raw: Any, money: bool) -> tuple[str, str]:
    """A number cell's sign and its digits with separators, no currency or space groups."""
    text = _strip_currency(text, money)
    sign = ''
    if text.startswith(('+', '-', '\u2212')):
        sign = '-' if text[0] in '-\u2212' else ''
        text = text[1:].lstrip()
    groups = _SPACE_GROUPS.match(text)
    if groups:
        head = re.sub(r"[ \u00a0\u202f'\u2019]", '', groups.group(0))
        text = head + text[groups.end() :]
    if not re.fullmatch(r'[\d.,]*\d[\d.,]*', text):
        raise UnreadableCellError(raw)
    return sign, text


def _lone_group(text: str, mark: str) -> tuple[str, str] | None:
    """The two parts of ``1.234`` / ``12,345`` — one mark before exactly three digits.

    None for any other shape, or a whole that cannot be a group ("0.125").
    """
    if text.count(mark) != 1:
        return None
    whole, _, fraction = text.partition(mark)
    if len(fraction) == 3 and 1 <= len(whole) <= 3 and not whole.startswith('0'):
        return whole, fraction
    return None


def _normalize_separators(text: str, dot_thousands: bool | None) -> str:
    """Digits with at most one dot: the sheet's separators resolved."""
    has_dot, has_comma = '.' in text, ',' in text
    if has_dot and has_comma:
        decimal = '.' if text.rfind('.') > text.rfind(',') else ','
        thousands = ',' if decimal == '.' else '.'
        whole, _, fraction = text.rpartition(decimal)
        if decimal in whole or not _is_grouped(whole, thousands):
            raise UnreadableCellError(text)
        return whole.replace(thousands, '') + '.' + fraction
    if not has_dot and not has_comma:
        return text
    mark = '.' if has_dot else ','
    if text.count(mark) > 1:
        if not _is_grouped(text, mark):
            raise UnreadableCellError(text)
        return text.replace(mark, '')
    group = _lone_group(text, mark)
    if group and _is_thousands_group(mark, group[1], dot_thousands):
        return group[0] + group[1]
    whole, _, fraction = text.partition(mark)
    return f'{whole or "0"}.{fraction or "0"}'


def _is_thousands_group(mark: str, fraction: str, dot_thousands: bool | None) -> bool:
    """Whether one separator before exactly three digits is a thousands mark.

    A column that decided its decimal mark settles both marks. Undecided, a
    comma groups for a dot-decimal language, and a dot groups for a
    comma-decimal one only when the group ends in 0, which a workbook's float
    text cannot.
    """
    if dot_thousands is not None:
        return dot_thousands if mark == '.' else not dot_thousands
    comma_decimal = writes_decimal_comma(get_current_lang())
    if mark == ',':
        return not comma_decimal
    return comma_decimal and fraction.endswith('0')


def _is_grouped(text: str, separator: str) -> bool:
    """Whether *text* is digit groups of three after a first of one to three."""
    return (
        re.fullmatch(rf'\d{{1,3}}(?:{re.escape(separator)}\d{{3}})*', text) is not None
    )


def _dot_evidence(raw: Any) -> bool | None:
    """What one value says about the dot of its column.

    True when it shows the dot groups thousands (a decimal comma, repeated dots),
    False when it writes a decimal dot, None when it says nothing (the lone group
    "1.234" included).
    """
    text = cell_text(raw)
    if text is None:
        return None
    if _FLOAT_TEXT.match(text):
        return False
    try:
        # Read as a price whatever the column: a word beside the digits does
        # not change what the separators say.
        _, text = _signed_digits(text, raw, money=True)
    except UnreadableCellError:
        return None
    has_dot, has_comma = '.' in text, ',' in text
    if has_dot and has_comma:
        return text.rfind(',') > text.rfind('.')
    if has_comma:
        if text.count(',') > 1:
            return False if _is_grouped(text, ',') else None
        return None if _lone_group(text, ',') else True
    if not has_dot:
        return None
    if text.count('.') > 1:
        return True if _is_grouped(text, '.') else None
    return None if _lone_group(text, '.') else False


_AM_PM = r'[AaPp]\.?[Mm]\.?'
#: The time a date may carry ("10:30", "10h", "10 AM"), after a space, comma or
#: "T", with an optional AM/PM and UTC offset.
_TIME_TAIL = (
    r'(?:(?:T|,\s*|\s+)'
    r'(?:\d{1,2}(?::\d{2}(?::\d{2}(?:[.,]\d+)?)?|[Hh](?:\d{2})?)'
    rf'(?:\s*{_AM_PM})?|\d{{1,2}}\s*{_AM_PM})'
    r'(?:\s*(?:Z|UTC|GMT|[+-]\d{2}:?\d{2}))?)?'
)
_YEAR_FIRST = re.compile(rf'^(\d{{4}})[-./ ](\d{{1,2}})[-./ ](\d{{1,2}}){_TIME_TAIL}$')
#: Between the parts of a year-last date, spaced or not ("5. 11. 2026").
_DATE_MARK = r'(?:\s*[-./]\s*|\s+)'
_YEAR_LAST_PARTS = rf'(\d{{1,2}}){_DATE_MARK}(\d{{1,2}}){_DATE_MARK}(\d{{4}}|\d{{2}})'
_YEAR_LAST = re.compile(rf'^{_YEAR_LAST_PARTS}{_TIME_TAIL}$')
#: The same date standing anywhere in a text.
_YEAR_LAST_WITHIN = re.compile(rf'(?<!\d){_YEAR_LAST_PARTS}(?!\d)')


def looks_like_numeric_date(text: str) -> bool:
    """Whether *text* is written as three numeric parts with a year, e.g. ``05.11.2026``."""
    return bool(_YEAR_FIRST.match(text) or _YEAR_LAST.match(text))


def _two_digit_year(year: str) -> int:
    return int(year) if len(year) == 4 else 2000 + int(year)


def _day_month_pair(text: str) -> tuple[int, int] | None:
    """The first two parts of a ``a.b.year`` date, or None for any other shape."""
    match = _YEAR_LAST.match(text)
    return (int(match.group(1)), int(match.group(2))) if match else None


def column_day_first(values: Iterable[Any]) -> bool:
    """Whether a column of dates writes the day first, decided from all of it.

    A value whose first part is above 12 settles day-first, one whose
    second part is above 12 settles month-first; the order most such values
    settle is the column's. A column of values that are all ambiguous
    follows the language of the person importing: month-first for English,
    day-first for every other maintained language.
    """
    evidence: Counter[bool] = Counter()
    for raw in values:
        text = cell_text(raw)
        pair = _day_month_pair(text) if text else None
        if pair is None:
            continue
        if pair[0] > 12 >= pair[1]:
            evidence[True] += 1
        elif pair[1] > 12 >= pair[0]:
            evidence[False] += 1
    if evidence:
        return evidence[True] >= evidence[False]
    return get_current_lang() != 'en'


class SheetColumns:
    """What each column of one sheet decides, from the whole of it.

    So an ambiguous "05.11.2026" or "1.234" follows the other rows of its column.
    Each column is decided once, on first use.
    """

    def __init__(self, df: pd.DataFrame) -> None:
        self._df = df
        self._day_first: dict[str, bool] = {}
        self._dot_thousands: dict[str, bool | None] = {}
        self._money: set[str] = set()
        self._commas: tuple[int, int] | None = None

    def _known(self, column: str | None) -> bool:
        return bool(column) and column in self._df.columns

    def day_first(self, column: str | None) -> bool:
        if not self._known(column):
            return column_day_first(())
        assert column is not None
        if column not in self._day_first:
            self._day_first[column] = column_day_first(self._df[column])
        return self._day_first[column]

    def date(self, raw: Any, column: str | None) -> date:
        """The cell as a date, or ``UnreadableCellError`` when it is not one."""
        return parse_sheet_date(raw, self.day_first(column))

    def dot_thousands(self, column: str | None) -> bool | None:
        """Whether the column's lone dot before three digits is a thousands mark.

        The column's values vote (decimal comma or repeated dot against decimal
        dot). With no majority, delimited text reads it as thousands in a
        comma-decimal language, or when most decimal marks anywhere in the file are
        commas; otherwise it is left to :func:`parse_sheet_number`.
        """
        if not self._known(column):
            return None
        assert column is not None
        if column not in self._dot_thousands:
            decided = self._decide_dot(self._df[column])
            if decided is None:
                commas, dots = self._decimal_marks()
                decided = True if commas > dots else None
            self._dot_thousands[column] = decided
        return self._dot_thousands[column]

    def _decimal_marks(self) -> tuple[int, int]:
        """How many cells of a delimited file show a decimal comma, and how many
        a decimal dot.

        A workbook answers none: its number cells reach here as dot-decimal text
        whatever its country writes.
        """
        if self._commas is None:
            commas = dots = 0
            if self._df.attrs.get(_TEXT_SHEET):
                for raw in self._df.to_numpy().flat:
                    evidence = _dot_evidence(raw)
                    if evidence is False:
                        dots += 1
                    elif evidence and ',' in str(raw):
                        commas += 1
            self._commas = commas, dots
        return self._commas

    def _decide_dot(self, values: Iterable[Any]) -> bool | None:
        votes = Counter(_dot_evidence(raw) for raw in values)
        if votes[True] != votes[False]:
            return votes[True] > votes[False]
        if self._df.attrs.get(_TEXT_SHEET) and writes_decimal_comma(get_current_lang()):
            return True
        return None

    def number(self, raw: Any, column: str | None, *, money: bool = False) -> Decimal:
        """The cell as a number, or ``UnreadableCellError`` when it is not one.

        *money* says the cell is a price, which may name its currency.
        """
        if money and column is not None:
            self._money.add(column)
        return parse_sheet_number(raw, self.dot_thousands(column), money=money)

    def restate(self, raw: Any, column: str) -> str | None:
        """A cell of *column* rewritten to read, in any other sheet, as the column
        read it here; ``None`` when it may stay as typed.

        For rows taken out of the file, which alone do not say whether the day
        comes first or a dot groups thousands. A cell that reads the same on its
        own, or not at all, stays.
        """
        if column not in self._day_first and column not in self._dot_thousands:
            return None
        text = cell_text(raw)
        if text is None:
            return None
        try:
            if column in self._day_first and looks_like_numeric_date(text):
                day = self.date(raw, column)
                alone = parse_sheet_date(raw, column_day_first((raw,)))
                return None if alone == day else day.isoformat()
            if column in self._dot_thousands:
                money = column in self._money
                number = self.number(raw, column, money=money)
                # Alone, or beside whichever other rows are taken with it.
                readings = [self._decide_dot((raw,))]
                if self._decimal_marks()[0]:
                    readings.append(True)
                if any(
                    parse_sheet_number(raw, reading, money=money) != number
                    for reading in readings
                ):
                    return _unambiguous(number)
        except ValueError:
            return None
        return None


def _unambiguous(number: Decimal) -> str:
    """*number* written so that no column reads its dot as a thousands mark."""
    text = format(number, 'f')
    return f'{text}0' if _lone_group(text.lstrip('-'), '.') else text


def parse_sheet_date(raw: Any, day_first: bool) -> date:
    """A date cell as a ``date``; ``UnreadableCellError`` when it is not one.

    A typed date or datetime is taken as is, a year-first text as written. A
    year-last numeric date follows *day_first* unless a part above 12 settles it;
    a time after it is allowed (:data:`_TIME_TAIL`), anything else around it
    refused. Other text ("5 Nov 2026") goes to pandas, which reads English month
    names; "end of March" is refused.
    """
    if isinstance(raw, pd.Timestamp):
        if pd.isna(raw):
            raise UnreadableCellError(raw)
        return date(raw.year, raw.month, raw.day)
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    text = cell_text(raw)
    if text is None:
        raise UnreadableCellError(raw)
    match = _YEAR_FIRST.match(text)
    if match:
        year, month, day = (int(part) for part in match.groups()[:3])
        return date(year, month, day)
    match = _YEAR_LAST.match(text)
    if match:
        first, second = int(match.group(1)), int(match.group(2))
        year = _two_digit_year(match.group(3))
        if first > 12:
            day, month = first, second
        elif second > 12:
            month, day = first, second
        else:
            day, month = (first, second) if day_first else (second, first)
        return date(year, month, day)
    if _YEAR_LAST_WITHIN.search(text):
        raise UnreadableCellError(text)
    parsed = pd.to_datetime(text)
    if pd.isna(parsed):
        raise UnreadableCellError(text)
    return date(parsed.year, parsed.month, parsed.day)
