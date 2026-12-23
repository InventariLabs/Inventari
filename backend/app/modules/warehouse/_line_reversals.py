"""How much of an executed line is still there to take back.

A correction and a return both restate part of one line of one completed
document, and each is measured against what is left of that line: a delivery
of ten accepts a correction of minus ten and no second one. The question is
"how much of it is left?", and both paths answer it together, so six returned
and six corrected away cannot take twelve off a line that received ten.

One rule, asked once, in one place: what is left is what the line executed,
plus what corrections have added to it, less what corrections and returns
have already taken away.

"What is left" is a question about the document. Undo also has to ask about
the stock: a receipt of ten whose four goods were issued, replenished by
another four, still reads as ten left on the line while the shelf holds a
different ten. The movement ledger is the only record that can tell them
apart, so the second half of this module reads it through the movement
contract.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import StockMoveReferenceType
from app.core.public_api import core_api

from . import document_types as dt
from .models import (
    Document,
    DocumentLine,
    DocumentRelation,
    DocumentStatus,
    DocumentType,
)


async def reversible_quantities_async(
    db: AsyncSession, organization_id: UUID, original_lines: Sequence[DocumentLine]
) -> dict[UUID, Decimal]:
    """What is still available on each of *original_lines* to correct away or return.

    The same rule as :func:`reversible_quantity_async`, asked of a whole
    document in one statement instead of one per line.
    """
    ids = [line.id for line in original_lines]
    net: dict[UUID, Decimal] = {}
    for start in range(0, len(ids), 5000):
        rows = await db.execute(
            select(
                DocumentLine.corrects_line_id,
                func.coalesce(
                    func.sum(
                        case(
                            (
                                Document.type == DocumentType.CORRECTION.value,
                                DocumentLine.quantity,
                            ),
                            else_=-func.abs(DocumentLine.quantity),
                        )
                    ),
                    0,
                ),
            )
            .join(Document, Document.id == DocumentLine.document_id)
            .where(
                DocumentLine.corrects_line_id.in_(ids[start : start + 5000]),
                Document.organization_id == organization_id,
                Document.status != DocumentStatus.CANCELLED.value,
            )
            .group_by(DocumentLine.corrects_line_id)
        )
        net.update({row[0]: Decimal(str(row[1])) for row in rows.all()})
    return {
        line.id: line.done_quantity + net.get(line.id, Decimal('0'))
        for line in original_lines
    }


async def applied_corrections_async(
    db: AsyncSession, organization_id: UUID, original_lines: Sequence[DocumentLine]
) -> tuple[dict[UUID, Decimal], dict[UUID, Document]]:
    """The completed corrections that restated each line, and their changes.

    A completed correction restates a line only through the ``corrects``
    relation it stores to the original. A draft, a correction waiting for
    approval, a cancelled one, a return and an Undo reversal (stored with
    ``reverses``) leave the filed figures as they were, so all of them stay
    out. Returns the signed change per original line and the correction
    documents that carried it, in the order they were written.
    """
    ids = [line.id for line in original_lines]
    deltas: dict[UUID, Decimal] = {}
    corrections: dict[UUID, Document] = {}
    for start in range(0, len(ids), 5000):
        rows = (
            await db.execute(
                select(
                    DocumentLine.corrects_line_id,
                    DocumentLine.done_quantity,
                    Document,
                )
                .join(Document, Document.id == DocumentLine.document_id)
                .join(
                    DocumentRelation,
                    and_(
                        DocumentRelation.source_document_id == Document.id,
                        DocumentRelation.target_document_id
                        == Document.corrects_document_id,
                        DocumentRelation.relation_type == 'corrects',
                    ),
                )
                .where(
                    DocumentLine.corrects_line_id.in_(ids[start : start + 5000]),
                    Document.organization_id == organization_id,
                    Document.type == DocumentType.CORRECTION.value,
                    Document.status == DocumentStatus.COMPLETED.value,
                )
                .order_by(Document.created_at, Document.id)
            )
        ).all()
        for line_id, delta, correction in rows:
            if line_id is None:
                continue
            deltas[line_id] = deltas.get(line_id, Decimal('0')) + (
                delta or Decimal('0')
            )
            corrections[correction.id] = correction
    return deltas, corrections


async def applied_correction_deltas_async(
    db: AsyncSession, organization_id: UUID, original_lines: Sequence[DocumentLine]
) -> dict[UUID, Decimal]:
    """What completed corrections have added to or taken off each line.

    The stored ``done_quantity`` stays what the line first booked. Only a
    completed correction related by ``corrects`` has moved stock and restated
    the line; a draft, a correction waiting for approval, a cancelled one and
    an Undo reversal (stored with ``reverses``) leave the filed figures as
    they were, so the screen shows the receipt as it still stands until a
    correction is applied.
    """
    deltas, _ = await applied_corrections_async(db, organization_id, original_lines)
    return {line.id: deltas.get(line.id, Decimal('0')) for line in original_lines}


@dataclass(frozen=True)
class HoldingDocument:
    """A document that already restates part of a line and so lowers its ceiling.

    Drafts count: their lines are a promise not to take the same goods twice,
    and the person correcting the original has to delete one before the line
    offers those goods again.
    """

    id: UUID
    number: str
    type: str
    status: str


@dataclass(frozen=True)
class LineHolding:
    """What already restates a line: the document to name, and the goods the
    restatements that have not been applied still claim from its record.

    A draft, a confirmation still waiting for approval and a confirmed
    document all keep their goods on the shelf until they are completed, so
    the record alone overstates what another correction may take.
    """

    document: HoldingDocument | None
    pending: Decimal


@dataclass(frozen=True)
class CorrectableLine:
    """What a correction can take off one line, and what lowers it there."""

    quantity: Decimal
    #: What the line's record holds, in the line's own unit, when the shelf —
    #: net of the restatements still holding it — is what caps ``quantity``.
    on_shelf: Decimal | None = None
    #: The document already holding part of the line, when one does.
    held_by: HoldingDocument | None = None


async def line_holdings_async(
    db: AsyncSession,
    organization_id: UUID,
    original_lines: Sequence[DocumentLine],
    *,
    unposted_first: bool = False,
) -> dict[UUID, LineHolding]:
    """Name, per line, one restatement that already takes part of it, and sum
    the goods the restatements not yet applied still claim from its record.

    A draft wins over a completed document because it is the answer the
    reader can still act on; among equals the newest is named. With
    *unposted_first* any document not yet completed comes before a completed
    one, for a caller that can only name what is still open. A correction
    that adds to the line holds nothing back and is skipped.
    """
    ids = [line.id for line in original_lines]
    holdings: dict[UUID, LineHolding] = {}
    for start in range(0, len(ids), 5000):
        rows = await db.execute(
            select(
                DocumentLine.corrects_line_id,
                DocumentLine.quantity,
                Document.id,
                Document.number,
                Document.type,
                Document.status,
            )
            .join(Document, Document.id == DocumentLine.document_id)
            .where(
                DocumentLine.corrects_line_id.in_(ids[start : start + 5000]),
                Document.organization_id == organization_id,
                Document.status != DocumentStatus.CANCELLED.value,
                or_(
                    Document.type != DocumentType.CORRECTION.value,
                    DocumentLine.quantity < 0,
                ),
            )
            .order_by(
                case(
                    (Document.status == DocumentStatus.DRAFT.value, 0),
                    (
                        Document.status == DocumentStatus.COMPLETED.value,
                        2 if unposted_first else 1,
                    ),
                    else_=1,
                ),
                Document.created_at.desc(),
            )
        )
        for line_id, quantity, document_id, number, type_, status_ in rows.all():
            held = holdings.get(line_id)
            document = held.document if held is not None else None
            pending = held.pending if held is not None else Decimal('0')
            if status_ != DocumentStatus.COMPLETED.value:
                # A return's line is positive and always a taking-back; a
                # correction's delta is signed, and the query keeps only the
                # negative ones.
                pending += (
                    -quantity
                    if type_ == DocumentType.CORRECTION.value
                    else abs(quantity)
                )
            if document is None:
                document = HoldingDocument(document_id, number, type_, status_)
            holdings[line_id] = LineHolding(document, pending)
    return holdings


async def correctable_quantities_async(
    db: AsyncSession,
    organization_id: UUID,
    original: Document,
    original_lines: Sequence[DocumentLine],
) -> dict[UUID, CorrectableLine]:
    """What a correction of *original* can really take off each of its lines.

    :func:`reversible_quantities_async` answers for the document: what the
    line executed, less what has been restated since. The shelf answers a
    second question: a receipt of ten whose four goods were issued still says
    ten left on the line while the record holds six, and a correction of ten
    would be refused only at completion, after the person had typed it. The
    answer is the smaller of the two: what the document says is left, and what
    the line's record holds less the goods the restatements not yet applied
    already claim.

    A receipt that held part of a line back booked the two parts apart, and
    the line points at the record of the part that was not held; the held part
    lies on the quarantine shelf under a record of its own, so the record the
    correction reaches is already the smaller number.

    Only a receipt can be capped this way: a dispatch's negative correction
    puts goods back rather than taking them off the shelf, and a transfer's
    record is what moves. Any other document is answered by the document
    alone.
    """
    left = await reversible_quantities_async(db, organization_id, original_lines)
    holdings = await line_holdings_async(db, organization_id, original_lines)
    records = (
        await core_api.items.get_many_async(
            db,
            organization_id,
            [line.item_id for line in original_lines if line.item_id is not None],
        )
        if dt.is_receipt(original.type)
        else {}
    )
    corrected: dict[UUID, CorrectableLine] = {}
    for line in original_lines:
        quantity = left[line.id]
        holding = holdings.get(line.id)
        pending = holding.pending if holding is not None else Decimal('0')
        on_shelf: Decimal | None = None
        if dt.is_receipt(original.type) and line.item_id is not None and quantity > 0:
            record = records.get(line.item_id)
            if record is not None and record.quantity is not None:
                left_in_stock_unit = await core_api.uoms.to_stock_uom_async(
                    db,
                    organization_id,
                    line.product_template_id,
                    quantity,
                    line.uom_id,
                )
                if left_in_stock_unit > 0:
                    # The record's own figure, carried into the line's unit
                    # whatever the factor between the two is.
                    on_hand = (
                        quantity * max(record.quantity, Decimal(0)) / left_in_stock_unit
                    )
                    available = max(on_hand - pending, Decimal(0))
                    if available < quantity:
                        on_shelf = on_hand
                        quantity = available
        corrected[line.id] = CorrectableLine(
            quantity,
            on_shelf,
            holding.document if holding is not None else None,
        )
    return corrected


async def reversible_quantity_async(
    db: AsyncSession, organization_id: UUID, original_line: DocumentLine
) -> Decimal:
    """What is still available on *original_line* to correct away or return.

    A correction's quantity is signed: taking five back leaves five less to
    take, and an over-receipt correction of plus five leaves five more.
    A return is always a taking-back, whatever its sign convention.

    Cancelled documents restated nothing. Drafts have not yet, but they are
    counted all the same — two corrections of the same goods, both still
    open, would otherwise each pass on its own and collide only when the
    second is completed, by which time the first is history.
    """
    left = await reversible_quantities_async(db, organization_id, [original_line])
    return left[original_line.id]


async def stock_the_document_posted_was_used_async(
    db: AsyncSession, organization_id: UUID, original: Document
) -> bool:
    """Whether stock the original put on a shelf has since been taken off it.

    ``reversible_quantity_async`` measures the document; this measures the
    shelf. The two disagree exactly when the stock was used and replaced: a
    receipt of ten, four issued and another four received leaves ten on the
    line and ten on the shelf, and a correction of minus ten would empty a
    shelf whose first four goods are already gone. The line cannot see that,
    and the completion's own shortage check cannot either — the shelf is not
    short.

    The ledger names the stock each document *added*: the product, the shelf
    it landed on, the batch and the owner. Every later movement that takes
    stock out of that same group — an issue, a transfer to another shelf, a
    stock take, a production draw — means the goods have moved on, and the
    safe answer is Correct rather than Undo. A movement that restates the
    original itself (a correction or a return of it) is not a use: the line
    already accounts for it, and the undo is measured on what those left
    behind.

    Only what the document put somewhere is checked. An issue writes a
    movement with no destination, and undoing it adds stock back rather
    than taking any away, so nothing can be consumed out from under it.
    """
    posted = await core_api.stock_moves.posted_groups_async(
        db,
        organization_id,
        StockMoveReferenceType.DOCUMENT.value,
        original.id,
    )
    if not posted:
        return False

    # Documents that restate the original: its corrections, reversals and
    # returns. Their movements are the partial reversal the line's remainder
    # already knows about, not stock something else used. Corrections and
    # reversals are stored restating -> original, a return original ->
    # return, so the relation is read from either end and the original is
    # the one end that is not the answer.
    relations = await db.execute(
        select(DocumentRelation.source_document_id, DocumentRelation.target_document_id)
        .join(Document, Document.id == DocumentRelation.source_document_id)
        .where(
            Document.organization_id == organization_id,
            or_(
                DocumentRelation.source_document_id == original.id,
                DocumentRelation.target_document_id == original.id,
            ),
            DocumentRelation.relation_type.in_(('corrects', 'returns', 'reverses')),
        )
    )
    restatements = {document_id for pair in relations.all() for document_id in pair}
    restatements.add(original.id)

    return await core_api.stock_moves.any_departure_from_groups_async(
        db, organization_id, posted, excluded_reference_ids=sorted(restatements)
    )
