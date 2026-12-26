from decimal import Decimal

from app.core.money import quantise

from .document_types import is_scrap
from .models import Document, DocumentLine

# ``None`` means "not known", not zero: a line without a price has no value, so these do
# not call ``money.line_amounts``, which reads a missing input as zero. Rounding and tax
# base are the same: net rounded to money, tax a percentage of that net. A missing *tax
# rate* means no tax is charged: gross falls back to net (``compute_line_gross``), tax
# stays unstated.


def valued_quantity(line: DocumentLine, *, executed: bool) -> Decimal:
    """What the line's value is computed from.

    A planned document is valued by what it plans, an executed one by what it did; the
    register and approval threshold read it.
    """
    return line.done_quantity if executed else line.expected_quantity


def compute_line_value(line: DocumentLine, *, executed: bool = False) -> Decimal | None:
    if line.unit_price is None:
        return None
    return quantise(valued_quantity(line, executed=executed) * line.unit_price)


def compute_line_tax(
    line_value: Decimal | None, tax_rate: Decimal | None
) -> Decimal | None:
    if line_value is None or tax_rate is None:
        return None
    return quantise(line_value * tax_rate / Decimal('100'))


def compute_line_gross(
    line_value: Decimal | None, line_tax: Decimal | None
) -> Decimal | None:
    """What the line costs in total; untaxed, that is the net.

    A profile without ``tax_handling=SIMPLE_RATE`` leaves ``tax_rate`` empty: "no tax
    charged", not "gross unknown" (the list prices documents by gross).
    """
    if line_value is None:
        return None
    if line_tax is None:
        return line_value
    return quantise(line_value + line_tax)


def compute_line_values(line: DocumentLine, *, executed: bool = False) -> None:
    line_value = compute_line_value(line, executed=executed)
    line_tax = compute_line_tax(line_value, line.tax_rate)
    line_gross = compute_line_gross(line_value, line_tax)
    line.line_value = line_value
    line.line_tax = line_tax
    line.line_gross = line_gross


def compute_document_totals(doc: Document) -> None:
    total_net = Decimal('0.00')
    total_tax = Decimal('0.00')
    total_gross = Decimal('0.00')
    has_values = False

    for line in doc.lines:
        if line.line_value is not None:
            has_values = True
            total_net += line.line_value
        if line.line_tax is not None:
            total_tax += line.line_tax
        if line.line_gross is not None:
            total_gross += line.line_gross

    if has_values:
        doc.total_net = quantise(total_net)
        doc.total_tax = quantise(total_tax)
        doc.total_gross = quantise(total_gross)
    else:
        doc.total_net = None
        doc.total_tax = None
        doc.total_gross = None


def recompute_document_values(doc: Document, *, executed: bool = False) -> None:
    for line in doc.lines:
        if executed and is_scrap(doc.type) and line.done_quantity:
            # A write-off is worth what the cost layers it drew were worth —
            # written by the executor, not derived from a price on the line.
            continue
        compute_line_values(line, executed=executed)
    compute_document_totals(doc)
