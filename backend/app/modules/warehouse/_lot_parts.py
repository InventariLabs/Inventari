"""The lots one receipt line arrived in.

While it is received, the line keeps the whole count, so short and over receipts
are measured on the sum, with the split by lot beside it; posting writes one
line per lot. A one-lot line uses its ``batch_number`` and ``expiry_date``;
``meta_data['warehouse']`` holds what they cannot: further lots and the date
turned down when two were on offer for one lot.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise

from ._over_receipt import SURPLUS_CODE
from ._wms_line_utils import _line_template_id
from .document_line_split import insert_sibling_lines_async
from .document_value_service import compute_line_values
from .models import Document, DocumentLine

_NAMESPACE = 'warehouse'
_LOTS = 'lots'
_REJECTED = 'rejected_expiry_date'
_NO_EXPIRY = 'no_expiry'


def expiry_cleared(line: DocumentLine) -> bool:
    """Whether a count on this line deliberately stated no expiry date.

    Posting otherwise fills an empty date with the product card's proposal.
    """
    return bool(_own_record(line).get(_NO_EXPIRY))


def mark_expiry_cleared(line: DocumentLine) -> None:
    """Remember that a no-date booking on this line was deliberate."""
    own = _own_record(line)
    if own.get(_NO_EXPIRY):
        return
    own[_NO_EXPIRY] = True
    _store(line, own)


@dataclass(frozen=True)
class LotPart:
    """One lot's share of a line, in the line's unit."""

    batch_number: str | None
    expiry_date: date | None
    quantity: Decimal
    #: The date a person turned down when asked; ``expiry_date`` is the one chosen.
    rejected_expiry_date: date | None = None
    #: ``expiry_date`` is only the card's suggestion: a lot on record ignores it.
    expiry_suggested: bool = False


def _day(raw: str | None) -> date | None:
    return date.fromisoformat(raw) if raw else None


def _own_record(line: DocumentLine) -> dict[str, Any]:
    return dict((line.meta_data or {}).get(_NAMESPACE) or {})


def _recorded(line: DocumentLine) -> list[LotPart]:
    return [
        LotPart(
            batch_number=row.get('batch_number'),
            expiry_date=_day(row.get('expiry_date')),
            quantity=Decimal(row['quantity']),
            rejected_expiry_date=_day(row.get(_REJECTED)),
        )
        for row in _own_record(line).get(_LOTS) or []
    ]


def _store(line: DocumentLine, own: dict[str, Any]) -> None:
    meta = dict(line.meta_data or {})
    if own:
        meta[_NAMESPACE] = own
    else:
        meta.pop(_NAMESPACE, None)
    # A new dict: the column is plain JSONB, so only an assignment marks it.
    line.meta_data = meta or None


def without_lot_record(meta_data: dict[str, Any] | None) -> dict[str, Any] | None:
    """A line's ``meta_data`` for a copy of it: other modules' fields only."""
    meta = {k: v for k, v in (meta_data or {}).items() if k != _NAMESPACE}
    return meta or None


def forget_parts(line: DocumentLine) -> None:
    """Drop what the line says about its lots, with the count it described."""
    own = _own_record(line)
    if _LOTS in own or _REJECTED in own:
        own.pop(_LOTS, None)
        own.pop(_REJECTED, None)
        _store(line, own)


def fitted(parts: Sequence[LotPart], total: Decimal) -> list[LotPart]:
    """*parts* made to add up to *total*.

    A count raised past them belongs to the lot booked last, and a count
    lowered under them comes off the lots booked last.
    """
    result = list(parts)
    gap = total - sum((part.quantity for part in result), Decimal('0'))
    if gap > 0 and result:
        result[-1] = replace(result[-1], quantity=result[-1].quantity + gap)
    while gap < 0 and result:
        cut = min(result[-1].quantity, -gap)
        result[-1] = replace(result[-1], quantity=result[-1].quantity - cut)
        gap += cut
        if result[-1].quantity <= 0:
            result.pop()
    return [part for part in result if part.quantity > 0]


def parts_of(line: DocumentLine, quantity: Decimal) -> list[LotPart]:
    """The lots *quantity* of the line is in: those recorded, else its own."""
    if quantity <= 0:
        return []
    recorded = _recorded(line)
    if recorded:
        return fitted(recorded, quantity)
    return [
        LotPart(
            line.batch_number,
            line.expiry_date,
            quantity,
            _day(_own_record(line).get(_REJECTED)),
        )
    ]


def merged(parts: Sequence[LotPart]) -> list[LotPart]:
    """One part per lot and date, in the order first named."""
    result: dict[tuple[str | None, date | None], LotPart] = {}
    for part in parts:
        key = (part.batch_number, part.expiry_date)
        known = result.get(key)
        result[key] = (
            part
            if known is None
            else replace(
                known,
                quantity=known.quantity + part.quantity,
                rejected_expiry_date=part.rejected_expiry_date
                or known.rejected_expiry_date,
                expiry_suggested=known.expiry_suggested and part.expiry_suggested,
            )
        )
    return list(result.values())


def record_parts(line: DocumentLine, parts: Sequence[LotPart]) -> None:
    """Write which lots the line's count is in; no parts leaves no record."""
    forget_parts(line)
    if not parts:
        return
    line.batch_number = parts[0].batch_number
    line.expiry_date = parts[0].expiry_date
    own = _own_record(line)
    if len(parts) > 1:
        own[_LOTS] = [
            {
                'batch_number': part.batch_number,
                'expiry_date': part.expiry_date and part.expiry_date.isoformat(),
                'quantity': str(part.quantity),
                _REJECTED: part.rejected_expiry_date
                and part.rejected_expiry_date.isoformat(),
            }
            for part in parts
        ]
    elif parts[0].rejected_expiry_date:
        own[_REJECTED] = parts[0].rejected_expiry_date.isoformat()
    else:
        return
    _store(line, own)


def _same_lot(part: LotPart, batch: str | None, expiry: date | None) -> bool:
    """Whether goods saying *batch* and *expiry* are more of *part*.

    What they leave unsaid cannot tell them apart.
    """
    return (batch is None or batch == part.batch_number) and (
        expiry is None or expiry == part.expiry_date
    )


def _leaves_open(part: LotPart, batch: str | None, expiry: date | None) -> bool:
    """Whether *batch* and *expiry* only fill in what *part* does not say."""
    return part.batch_number in (None, batch) and part.expiry_date in (None, expiry)


def tracking_for(
    line: DocumentLine,
    received: Decimal,
    batch: str | None,
    expiry: date | None,
    *,
    expiry_cleared: bool = False,
) -> tuple[str | None, date | None]:
    """The lot and date the next goods booked on the line arrive under.

    *received* is what the line already holds. Goods that say nothing are more of
    the lot booked last; another lot or date opens its own part. On an empty line
    the paperwork fills what the goods leave out, unless the two disagree: then
    only what the goods say counts. *expiry_cleared*: the goods stated no date on
    purpose, which the receipt's own date must not override.
    """
    parts = parts_of(line, received)
    if expiry_cleared:
        if batch is None and parts:
            return parts[-1].batch_number, None
        return batch or line.batch_number, None
    if parts:
        if batch is None and expiry is None:
            return parts[-1].batch_number, parts[-1].expiry_date
        for part in reversed(parts):
            if _same_lot(part, batch, expiry):
                return part.batch_number, part.expiry_date
        return batch, expiry
    disagrees = (batch and line.batch_number and batch != line.batch_number) or (
        expiry and line.expiry_date and expiry != line.expiry_date
    )
    if disagrees:
        return batch, expiry
    return batch or line.batch_number, expiry or line.expiry_date


def book_parts(
    line: DocumentLine,
    received: Decimal,
    total: Decimal,
    batch: str | None,
    expiry: date | None,
    rejected: date | None = None,
    *,
    expiry_cleared: bool = False,
    whole_count: bool = False,
) -> None:
    """Record that the line went from *received* to *total*, under that lot.

    A count that adds nothing and names a lot the line does not hold restates
    the whole of it under that lot. With *whole_count* the lot and date also
    fill in what the goods already there leave unsaid.
    """
    if total <= 0:
        forget_parts(line)
        return
    parts = parts_of(line, received)
    tracking = tracking_for(
        line, received, batch, expiry, expiry_cleared=expiry_cleared
    )
    if whole_count:
        parts = merged(
            [
                replace(
                    part,
                    batch_number=tracking[0],
                    expiry_date=tracking[1],
                    rejected_expiry_date=rejected or part.rejected_expiry_date,
                )
                if _leaves_open(part, *tracking)
                else part
                for part in parts
            ]
        )
    added = total - received
    at = next(
        (
            index
            for index, part in enumerate(parts)
            if (part.batch_number, part.expiry_date) == tracking
        ),
        None,
    )
    if at is None and (not parts or added <= 0):
        record_parts(line, [LotPart(*tracking, total, rejected)])
        return
    if added > 0:
        # Moved to the end: it is the lot the next unnamed goods belong to.
        known = parts.pop(at) if at is not None else LotPart(*tracking, Decimal('0'))
        parts.append(
            replace(
                known,
                quantity=known.quantity + added,
                rejected_expiry_date=rejected or known.rejected_expiry_date,
            )
        )
    record_parts(line, fitted(parts, total))


def lot_name_of(line: DocumentLine, part: LotPart) -> str | None:
    """The name stock opens the part's lot under: a serial number comes first."""
    return line.serial_number or part.batch_number


def restate_lot_expiry(
    doc_lines: Sequence[DocumentLine],
    template_id: Any,
    lot_name: str,
    chosen: date,
    rejected: date,
) -> None:
    """Put the chosen date on every part of the lot the document holds.

    A lot has one date, so one answer speaks for all of it.
    """
    for line in doc_lines:
        if _line_template_id(line) != template_id:
            continue
        recorded = _recorded(line)
        if recorded:
            record_parts(
                line,
                [
                    replace(part, expiry_date=chosen, rejected_expiry_date=rejected)
                    if lot_name_of(line, part) == lot_name
                    else part
                    for part in recorded
                ],
            )
        elif (line.serial_number or line.batch_number) == lot_name:
            line.expiry_date = chosen
            _store(line, {**_own_record(line), _REJECTED: rejected.isoformat()})


def refuse_held_goods_over_several_lots(held: Decimal, lots: int) -> None:
    """A held quantity on a line of several lots does not say which is unfit."""
    if held > 0 and lots > 1:
        raise ServiceRejectionError('document_held_quantity_needs_one_lot')


async def split_lines_by_lot_async(db: AsyncSession, doc: Document) -> None:
    """Write each line that arrived in several lots as one line per lot.

    The order's link, price and shelf go with every line. The expected quantity
    is shared out so the sum stays: a shortfall stays on the first line, a
    surplus is shared in proportion.
    """
    for line in list(doc.lines):
        parts = parts_of(line, line.done_quantity or Decimal('0'))
        refuse_held_goods_over_several_lots(
            line.held_quantity or Decimal('0'), len(parts)
        )
        forget_parts(line)
        if not parts:
            continue
        line.batch_number = parts[0].batch_number
        line.expiry_date = parts[0].expiry_date
        if len(parts) == 1:
            continue
        done = line.done_quantity
        expected = line.expected_quantity
        surplus = done > expected
        shares = [
            quantise(expected * part.quantity / done, 3) if surplus else part.quantity
            for part in parts[1:]
        ]
        elsewhere = sum(shares, Decimal('0'))
        line.done_quantity = parts[0].quantity
        line.quantity -= elsewhere
        line.expected_quantity -= elsewhere
        compute_line_values(line)
        await insert_sibling_lines_async(
            db,
            doc,
            line,
            [
                {
                    'batch_number': part.batch_number,
                    'expiry_date': part.expiry_date,
                    'quantity': share,
                    'expected_quantity': share,
                    'done_quantity': part.quantity,
                    'held_quantity': Decimal('0'),
                    'discrepancy_code': SURPLUS_CODE if part.quantity > share else None,
                }
                for part, share in zip(parts[1:], shares, strict=True)
            ],
        )
