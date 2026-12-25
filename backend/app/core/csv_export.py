"""One CSV writer for every export, with the formula guard built in.

A CSV cell has no notion of a literal, so user text that starts with ``=``,
``+``, ``-`` or ``@`` has to be defused on its way out
(:mod:`app.core.export_hygiene`). Exports that each wrote their own
``csv.writer`` loop had to remember that; this is the one place that does.
"""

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

    The header is the application's own wording and is written as given.

    *for_reader* marks a file a person opens in a spreadsheet. Where the
    request's language writes a decimal comma, that spreadsheet splits columns
    on ``;`` and reads ``2,5``, so the file is written that way, behind the
    byte-order mark that makes it read as UTF-8. Give numbers as ``Decimal``
    or ``float``: text is never rewritten. Leave it off for a file a program
    reads, which keeps one form in every language.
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
