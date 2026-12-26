"""Keep user-supplied text from becoming a formula in an exported sheet.

Spreadsheets run a cell starting with ``=``, ``+``, ``-`` or ``@``. It is
neutralised on export, not on input: the value is valid data everywhere else.
CSV has no literal cell, so a risky value gets a leading tab; in XLSX
:func:`defuse_worksheet` types the cell as a string, value unchanged.
"""

from typing import Any

_RISKY_PREFIXES = ('=', '+', '-', '@')


def _looks_numeric(text: str) -> bool:
    """True for plain numbers — ``-12.5`` is data, not an injection attempt."""
    try:
        float(text.replace(',', '.'))
    except ValueError:
        return False
    return True


def is_formula_like(value: Any) -> bool:
    """True when a spreadsheet would read *value* as a formula."""
    if not isinstance(value, str):
        return False
    stripped = value.lstrip()
    if not stripped.startswith(_RISKY_PREFIXES):
        return False
    return not _looks_numeric(stripped)


def defuse(value: Any) -> Any:
    """Return *value* safe to write into a CSV cell."""
    return f'\t{value}' if is_formula_like(value) else value


def defuse_worksheet(worksheet: Any) -> None:
    """Type every formula-like cell of an openpyxl worksheet as text.

    openpyxl types a string starting with ``=`` as a formula, and pandas writes
    bare strings.
    """
    for row in worksheet.iter_rows():
        for cell in row:
            if is_formula_like(cell.value):
                cell.data_type = 's'
                cell.quotePrefix = True
