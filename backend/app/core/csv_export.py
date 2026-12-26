"""One CSV writer for every export, with the formula guard
(:mod:`app.core.export_hygiene`) built in."""

import csv
import io
from collections.abc import Iterable, Sequence
from decimal import Decimal
from typing import Any

from app.core.export_hygiene import defuse
from app.i18n.service import get_current_lang, writes_decimal_comma


def rows_to_csv(
    header: Sequence[str],
    rows: Iterable[Iterable[Any]],
    *,
    for_reader: bool = False,
) -> str:
    """The *header* and *rows* as CSV text, every data cell defused.

    The header is the application's own wording, written as given. *for_reader*
    marks a file a person opens in a spreadsheet: where the language writes a
    decimal comma, it uses ``;``, ``2,5`` and a UTF-8 BOM. Pass numbers as
    ``Decimal`` or ``float``, since text is never rewritten. Leave it off for a
    file a program reads.
    """
    comma = for_reader and writes_decimal_comma(get_current_lang())
    buf = io.StringIO()
    if comma:
        buf.write('\ufeff')
    writer = csv.writer(buf, delimiter=';' if comma else ',')
    writer.writerow(header)
    for row in rows:
        writer.writerow(
            [
                str(value).replace('.', ',')
                if comma and isinstance(value, Decimal | float)
                else defuse(value)
                for value in row
            ]
        )
    return buf.getvalue()
