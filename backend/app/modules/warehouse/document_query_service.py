import re
from collections.abc import Sequence
from datetime import datetime, tzinfo
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import ColumnElement, and_, false, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, load_only, noload, selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.core.contracts import DocumentFilterDTO
from app.core.db_utils import escape_ilike, in_ids, paginate_async
from app.core.public_api import core_api

from . import document_types as dt
from ._document_current import attach_current_figures_async
from ._document_day import local_day, zone_name
from ._document_status_history import attach_status_history_async
from ._line_reversals import (
    applied_correction_deltas_async,
    correctable_quantities_async,
    stock_the_document_posted_was_used_async,
)
from ._order_side import order_side_async
from .document_profile_service import partner_tax_id_warns_async
from .document_register_service import document_date_column
from .models import (
    Document,
    DocumentLine,
    DocumentLineStatus,
    DocumentRelation,
    DocumentStatus,
)
from .schemas import (
    DocumentListLineSchema,
    DocumentListRowSchema,
    DocumentModuleLineSchema,
    DocumentSchema,
    DocumentUnitProgressSchema,
    LineRestatementSchema,
)
from .shipment_service import attach_shipments_async

#: What ``core_api.locations.subtree_epochs_async`` returns: a place's members
#: as ``(start, end, ids)`` stretches between two physical moves.
LocationEpochs = list[tuple[datetime | None, datetime | None, list[UUID]]]


def number_matches(
    term: str, document: type[Document] = Document
) -> ColumnElement[bool]:
    """Match *term* inside a document number.

    ``OUT/2026/001`` is contained in ``INTERNAL_OUT/2026/001``, so a term beginning with
    a letter must begin the number or follow a digit or separator. A term beginning with
    a digit or separator (``14``, ``/001``) matches anywhere.

    *document* is the table the number is read from, or an alias of it.
    """
    stripped = term.strip()
    escaped = re.escape(stripped)
    number = document.number
    if stripped[:1].isalpha():
        return number.op('~*')(f'(^|[^A-Za-z_]){escaped}')
    return number.op('~*')(escaped)


#: The columns the register may be ordered by. A dict, not getattr: a caller may not
#: have validated the argument as the router's ``sort_by`` regex does. ``document_date``
#: is handled apart, as it sorts by a second column too.
_SORTABLE_COLUMNS = {
    'number': Document.number,
    'created_at': Document.created_at,
    'completed_at': Document.completed_at,
    'type': Document.type,
    'status': Document.status,
}


def document_row(document: Document) -> DocumentSchema:
    """One list row, naming the shelves the document goes between.

    The schema's location names are strings while the document stores relations, so
    ``model_validate`` alone leaves them ``None``. ``list_documents`` and the approvals
    queue eager-load both.
    """
    row = DocumentSchema.model_validate(document)
    row.source_location_name = (
        document.source_location.name if document.source_location else None
    )
    row.target_location_name = (
        document.target_location.name if document.target_location else None
    )
    return row


#: The lines a list row names by product: the one line of a one-line
#: document, the first names of a longer one.
_FIRST_LINES = 2

#: What a list row reads off its lines: product, unit, quantities, and module fields
#: with the batch. The line's own relations are not loaded.
_LIST_LINE_COLUMNS = (
    DocumentLine.id,
    DocumentLine.document_id,
    DocumentLine.line_number,
    DocumentLine.name,
    DocumentLine.item_id,
    DocumentLine.product_template_id,
    DocumentLine.quantity,
    DocumentLine.expected_quantity,
    DocumentLine.done_quantity,
    DocumentLine.discrepancy_code,
    DocumentLine.uom_id,
    DocumentLine.batch_number,
    DocumentLine.meta_data,
)


def document_list_row(document: Document, tz: tzinfo) -> DocumentListRowSchema:
    """One row of the documents list: the document, its lines summed.

    ``tz``, the organization's zone, says the day an undated document is filed under.
    Unit groups keep the order the lines first name them in.
    """
    lines = document.lines
    # A completed document says what it did: lines that moved lead and are counted
    # apart, as a receipt closed short keeps a line at zero.
    moved = [line for line in lines if line.done_quantity]
    done = [line for line in lines if line.line_status == DocumentLineStatus.DONE.value]
    handled = [
        line
        for line in lines
        if line.line_status
        in (DocumentLineStatus.DONE.value, DocumentLineStatus.EXCEPTION.value)
    ]
    named = (
        [*moved, *(line for line in lines if not line.done_quantity)]
        if document.status == DocumentStatus.COMPLETED.value
        else lines
    )
    progress: dict[str | None, DocumentUnitProgressSchema] = {}
    #: One identity per product, so a unit's sum is known to be one product's measure or
    #: a mix; a product's batch lines share it.
    products: dict[str | None, set[object]] = {}
    names: dict[str | None, str | None] = {}
    for line in lines:
        # The screen's own grouping: a blank symbol is no unit.
        unit = (line.uom.symbol or '').strip() or None if line.uom else None
        group = progress.setdefault(
            unit,
            DocumentUnitProgressSchema(unit=unit, planned=Decimal(0), done=Decimal(0)),
        )
        group.planned += line.expected_quantity
        group.done += line.done_quantity or Decimal(0)
        names.setdefault(unit, line.name)
        products.setdefault(unit, set()).add(
            line.product_template_id or line.item_id or line.name or line.id
        )
    for unit, group in progress.items():
        group.product_count = len(products[unit])
        group.product_name = names[unit] if group.product_count == 1 else None
    return DocumentListRowSchema.model_validate(
        {
            **{
                field: getattr(document, field)
                for field in DocumentListRowSchema.model_fields
                if hasattr(document, field)
            },
            'document_date': (
                document.scheduled_date or local_day(document.created_at, tz)
            ),
            'source_location_name': (
                document.source_location.name if document.source_location else None
            ),
            'target_location_name': (
                document.target_location.name if document.target_location else None
            ),
            'line_count': len(lines),
            'moved_line_count': len(moved),
            'done_line_count': len(done),
            'handled_line_count': len(handled),
            'unit_progress': list(progress.values()),
            'first_lines': [
                DocumentListLineSchema.model_validate(line)
                for line in named[:_FIRST_LINES]
            ],
            'module_lines': [
                DocumentModuleLineSchema.model_validate(line)
                for line in lines
                if line.meta_data
            ],
        }
    )


async def _attach_corrected_types(
    db: AsyncSession, org_id: UUID, documents: Sequence[Document]
) -> None:
    """Name the original's type on each correction of a list page.

    A column read, not the relation, which would eager-load each original's lines and
    people.
    """
    original_ids = {
        doc.corrects_document_id for doc in documents if doc.corrects_document_id
    }
    if not original_ids:
        return
    result = await db.execute(
        select(Document.id, Document.type).where(
            Document.id.in_(original_ids), Document.organization_id == org_id
        )
    )
    types = {row.id: row.type for row in result}
    for doc in documents:
        if doc.corrects_document_id:
            doc.corrects_document_type = types.get(doc.corrects_document_id)  # type: ignore[attr-defined]


async def document_answer_async(
    db: AsyncSession, org_id: UUID, document: Document
) -> DocumentSchema:
    """A document as a mutation answers with it, timeline included."""
    await attach_status_history_async(db, org_id, document)
    return DocumentSchema.model_validate(document)


async def get_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
) -> Document | None:
    result = await db.execute(
        select(Document)
        .options(
            selectinload(Document.lines),
            # The PDF renderer reads these in a worker thread, where a lazy load raises
            # ``MissingGreenlet``.
            selectinload(Document.corrected_document),
            selectinload(Document.backorder_of),
        )
        .where(Document.id == doc_id, Document.organization_id == org_id)
    )
    doc = result.scalars().first()
    if doc is not None:
        await _attach_generated_backorder(db, doc)
        await _attach_return_of(db, doc)
        await _attach_returns(db, doc)
        await _attach_reversed_by(db, doc)
        # The screen reads the original's type to tell which way a correction's signed
        # delta moved stock.
        corrected = doc.corrected_document
        if corrected is not None:
            doc.corrects_document_type = corrected.type  # type: ignore[attr-defined]
        await attach_shipments_async(db, org_id, [doc])
        await _attach_returnable(db, org_id, doc)
        await _attach_stock_used_since(db, org_id, doc)
        await _attach_source_orders(db, org_id, doc)
        await attach_current_figures_async(db, org_id, doc)
        await attach_status_history_async(db, org_id, doc)
        doc.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
            db, org_id, doc.partner_id
        )
    return doc


async def _attach_source_orders(db: AsyncSession, org_id: UUID, doc: Document) -> None:
    """Populate the transient ``source_orders``: the orders its lines came from.

    A receipt line posted against an order keeps ``source_po_line_id``. Each such line
    also gets ``ordered_quantity`` for the printout: the line's own expected quantity is
    this delivery's plan, not the order's quantity. Without the orders module the list
    is empty.
    """
    po_line_ids = list(
        {line.source_po_line_id for line in doc.lines if line.source_po_line_id}
    )
    orders = await order_side_async(db, org_id) if po_line_ids else None
    named = (
        await orders.get_orders_of_lines_async(db, org_id, po_line_ids)
        if orders is not None
        else []
    )
    ordered = (
        await orders.get_ordered_quantities_in_line_uom_async(db, org_id, po_line_ids)
        if orders is not None
        else {}
    )
    doc.source_orders = [  # type: ignore[attr-defined]
        {'id': order_id, 'number': number} for order_id, number in named
    ]
    for line in doc.lines:
        if line.source_po_line_id is not None:
            line.ordered_quantity = ordered.get(line.source_po_line_id)  # type: ignore[attr-defined]


async def _attach_returnable(db: AsyncSession, org_id: UUID, doc: Document) -> None:
    """Name, on each line of a completed document, what a return can still take.

    Earlier returns and corrections, drafts included, have already taken some of
    ``done_quantity``; this applies the service's own rule, once per document.

    A receipt's ceiling is also what its record holds less what unapplied restatements
    claim; a holding draft is named so the correction window can say why it offers less.
    """
    if doc.status != DocumentStatus.COMPLETED.value:
        return
    left = await correctable_quantities_async(db, org_id, doc, doc.lines)
    applied = (
        await applied_correction_deltas_async(db, org_id, doc.lines)
        if dt.normalize(doc.type) != dt.CORRECTION
        else {}
    )
    for line in doc.lines:
        ceiling = left[line.id]
        line.returnable_quantity = max(ceiling.quantity, Decimal(0))  # type: ignore[attr-defined]
        line.returnable_on_shelf = ceiling.on_shelf  # type: ignore[attr-defined]
        holder = ceiling.held_by
        line.returnable_held_by = (  # type: ignore[attr-defined]
            LineRestatementSchema(
                id=holder.id,
                number=holder.number,
                type=holder.type,
                status=holder.status,
            )
            if holder is not None
            else None
        )
        delta = applied.get(line.id, Decimal('0'))
        line.correction_delta = delta  # type: ignore[attr-defined]
        line.corrected_quantity = line.done_quantity + delta  # type: ignore[attr-defined]


async def _attach_stock_used_since(
    db: AsyncSession, org_id: UUID, doc: Document
) -> None:
    """Whether later movements took this document's stock off its shelf.

    Such a receipt cannot be undone in one press, so the screen reads this before
    offering Undo and points at a correction.
    """
    if (
        doc.status != DocumentStatus.COMPLETED.value
        or dt.normalize(doc.type) not in dt.UNDOABLE_TYPES
        or doc.stock_already_applied
    ):
        return
    doc.stock_used_since = await stock_the_document_posted_was_used_async(  # type: ignore[attr-defined]
        db, org_id, doc
    )


async def _attach_generated_backorder(db: AsyncSession, doc: Document) -> None:
    """Populate transient ``generated_backorder_*`` fields: the reverse of the child's
    ``backorder_id``, for the original's banner link.
    """
    result = await db.execute(
        select(Document.id, Document.number)
        .where(
            Document.backorder_id == doc.id,
            Document.status != DocumentStatus.CANCELLED.value,
        )
        .order_by(Document.created_at.desc())
        .limit(1)
    )
    row = result.first()
    if row is not None:
        doc.generated_backorder_id = row.id  # type: ignore[attr-defined]
        doc.generated_backorder_number = row.number  # type: ignore[attr-defined]


async def _attach_return_of(db: AsyncSession, doc: Document) -> None:
    """Populate transient ``return_of_*`` fields.

    A return stores no note sentence; the ``returns`` relation lets screen and printout
    name the original in the reader's language.
    """
    result = await db.execute(
        select(Document.id, Document.number)
        .join(
            DocumentRelation,
            DocumentRelation.source_document_id == Document.id,
        )
        .where(
            DocumentRelation.target_document_id == doc.id,
            DocumentRelation.relation_type == 'returns',
        )
        .limit(1)
    )
    row = result.first()
    if row is not None:
        doc.return_of_id = row.id  # type: ignore[attr-defined]
        doc.return_of_number = row.number  # type: ignore[attr-defined]


async def _attach_returns(db: AsyncSession, doc: Document) -> None:
    """Populate the transient ``returns``: what was sent back from *doc*.

    A cancelled return sent nothing back and is left out, and so is one that corrects
    *doc*: it is listed with the corrections.
    """
    result = await db.execute(
        select(Document.id, Document.number, Document.type)
        .join(
            DocumentRelation,
            DocumentRelation.target_document_id == Document.id,
        )
        .where(
            DocumentRelation.source_document_id == doc.id,
            DocumentRelation.relation_type == 'returns',
            Document.organization_id == doc.organization_id,
            Document.status != DocumentStatus.CANCELLED.value,
            Document.corrects_document_id.is_distinct_from(doc.id),
        )
        .order_by(Document.created_at, Document.id)
    )
    doc.returns = [  # type: ignore[attr-defined]
        {'id': row.id, 'number': row.number, 'type': row.type} for row in result
    ]


async def _attach_reversed_by(db: AsyncSession, doc: Document) -> None:
    """Populate transient ``reversed_by_*`` fields.

    "Undo" writes a correction with a ``reverses`` relation beside ``corrects``. Only a
    completed reversal counts: one awaiting approval has not moved stock.
    """
    result = await db.execute(
        select(Document.id, Document.number)
        .join(
            DocumentRelation,
            DocumentRelation.source_document_id == Document.id,
        )
        .where(
            DocumentRelation.target_document_id == doc.id,
            DocumentRelation.relation_type == 'reverses',
            Document.status == DocumentStatus.COMPLETED.value,
        )
        .order_by(Document.created_at.desc())
        .limit(1)
    )
    row = result.first()
    if row is not None:
        doc.reversed_by_id = row.id  # type: ignore[attr-defined]
        doc.reversed_by_number = row.number  # type: ignore[attr-defined]


async def get_document_by_number(
    db: AsyncSession,
    org_id: UUID,
    number: str,
) -> Document | None:
    """Read a document by its printed number, in the same shape as by id."""
    result = await db.execute(
        select(Document.id).where(
            Document.number == number, Document.organization_id == org_id
        )
    )
    doc_id = result.scalars().first()
    if doc_id is None:
        return None
    return await get_document(db, org_id, doc_id)


def _module_filter_conditions(
    module_filters: list[tuple[str, DocumentFilterDTO]],
) -> list[ColumnElement[bool]]:
    """What the modules' filters narrow the list to.

    A filter that answers no fragment matches nothing; it is not dropped. Each fragment
    is wrapped in its module's name: a filter reads only its own module's fields.
    """
    conditions: list[ColumnElement[bool]] = []
    for module, answer in module_filters:
        if not answer.line_meta_data:
            conditions.append(false())
            continue
        lines = select(DocumentLine.document_id).where(
            or_(
                *(
                    DocumentLine.meta_data.contains({module: fragment})
                    for fragment in answer.line_meta_data
                )
            )
        )
        if answer.lots_only:
            lines = lines.where(func.coalesce(DocumentLine.batch_number, '') != '')
        conditions.append(Document.id.in_(lines))
    return conditions


def _line_loading(lines: Literal['all', 'rows', 'none']) -> Any:
    """How much of each line ``list_documents`` loads (see its ``lines``)."""
    if lines == 'none':
        return noload(Document.lines)
    loading = selectinload(Document.lines)
    if lines == 'rows':
        loading = loading.options(
            load_only(*_LIST_LINE_COLUMNS),
            noload(DocumentLine.item),
            noload(DocumentLine.product_template),
            noload(DocumentLine.executed_location),
            noload(DocumentLine.source_location),
        )
    return loading


def not_undone_conditions() -> list[ColumnElement[bool]]:
    """What "Undo" reversed and the reversal it wrote are both left out.

    Only a completed reversal counts, so a document whose reversal still waits is not
    undone.
    """
    reversal = aliased(Document)
    undone = (
        select(DocumentRelation.target_document_id)
        .join(reversal, reversal.id == DocumentRelation.source_document_id)
        .where(
            DocumentRelation.relation_type == 'reverses',
            reversal.status == DocumentStatus.COMPLETED.value,
        )
    )
    reversals = select(DocumentRelation.source_document_id).where(
        DocumentRelation.relation_type == 'reverses'
    )
    return [Document.id.not_in(undone), Document.id.not_in(reversals)]


def _in_locations(
    location_ids: list[UUID],
    location_epochs: LocationEpochs | None,
) -> ColumnElement[bool]:
    """A document whose source or target is one of the places.

    An open document is matched against *location_ids*, the tree as it stands; with
    *location_epochs*, a completed one against the tree it was done in.
    """

    def touches(ids: list[UUID]) -> ColumnElement[bool]:
        return or_(
            in_ids(Document.source_location_id, ids),
            in_ids(Document.target_location_id, ids),
        )

    if location_epochs is None:
        return touches(location_ids)
    done = Document.status == DocumentStatus.COMPLETED.value
    done_at = func.coalesce(Document.completed_at, Document.created_at)
    return or_(
        and_(~done, touches(location_ids)),
        *(
            and_(
                done,
                *([done_at >= start] if start is not None else []),
                *([done_at < end] if end is not None else []),
                touches(ids),
            )
            for start, end, ids in location_epochs
        ),
    )


async def list_documents(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None = None,
    number: str | None = None,
    doc_type: str | None = None,
    status: str | None = None,
    discrepancy_code: str | None = None,
    partner_id: UUID | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    location_ids: list[UUID] | None = None,
    location_epochs: LocationEpochs | None = None,
    target_ids: list[UUID] | None = None,
    module_filters: list[tuple[str, DocumentFilterDTO]] | None = None,
    backorder_only: bool = False,
    extra_conditions: Sequence[ColumnElement[bool]] = (),
    limit: int = 50,
    offset: int = 0,
    sort_by: str = 'document_date',
    sort_order: str = 'desc',
    lines: Literal['all', 'rows', 'none'] = 'all',
) -> tuple[list[Document], int]:
    """A page of documents, filtered and ordered as asked.

    ``location_epochs`` (``core_api.locations.subtree_epochs_async``) lists a completed
    document under the places its shelf stood in when it was done; open ones use
    ``location_ids``, the tree as it is.

    ``lines`` is how much of the lines is loaded: ``all``; ``rows``, only what
    ``document_list_row`` and the work stage read; ``none`` for a caller that counts
    them itself. Loading everything for a list page is slow.
    """
    conditions = [Document.organization_id == org_id]

    if target_ids is not None:
        if not target_ids:
            # Short-circuit: caller filtered to an empty set.
            return [], 0
        conditions.append(Document.id.in_(target_ids))

    conditions += _module_filter_conditions(module_filters or [])

    conditions += [number_matches(number)] if number else []

    if search:
        pattern = f'%{escape_ilike(search.strip())}%'
        # Search by partner too. The row prints the frozen snapshot, and a draft has
        # none, so its partner is found through the live record: ids from Core in one
        # read, not a join on Core's table.
        partner_ids = await core_api.partners.ids_named_like_async(
            db, org_id, search.strip()
        )
        # A set of document ids, one branch for the document's fields and one for its
        # lines, so each uses its trigram indexes (``doc_list_reads01``); one ``OR``
        # over the row could use none.
        matched = aliased(Document)
        by_document = select(matched.id).where(
            matched.organization_id == org_id,
            or_(
                number_matches(search, matched),
                matched.external_reference.ilike(pattern),
                matched.notes.ilike(pattern),
                # The key is written into the statement, not bound, so the
                # expression is the one the index is built on.
                matched.partner_snapshot.op('->>')(literal_column("'name'")).ilike(
                    pattern
                ),
                matched.partner_id.in_(partner_ids),
            ),
        )
        # What moved: the other half of what a person remembers. A set of
        # ids, so a document with two matching lines is one row, not two.
        by_line = select(DocumentLine.document_id).where(
            or_(
                DocumentLine.name.ilike(pattern),
                DocumentLine.brand.ilike(pattern),
            )
        )
        conditions.append(Document.id.in_(by_document.union(by_line)))

    if doc_type:
        # Stored types are canonical; legacy Polish codes (PZ/WZ/MM) still map to them,
        # as the API docs promise. Comma-separated types make a work queue one list.
        conditions.append(
            Document.type.in_(
                [dt.normalize(t.strip()) for t in doc_type.split(',') if t.strip()]
            )
        )
    if status:
        # Several statuses may be asked at once, comma-separated, like types:
        # drafts and planned work are one list.
        conditions.append(
            Document.status.in_(
                [s.strip().upper() for s in status.split(',') if s.strip()]
            )
        )
    if discrepancy_code:
        line_match_subquery = select(DocumentLine.document_id).where(
            DocumentLine.discrepancy_code == discrepancy_code.upper()
        )
        conditions.append(Document.id.in_(line_match_subquery))
    if partner_id:
        conditions.append(Document.partner_id == partner_id)
    if completed_from is not None:
        conditions.append(Document.completed_at >= completed_from)
    if completed_to is not None:
        conditions.append(Document.completed_at <= completed_to)
    if location_ids is not None:
        # Either side of the document may be the place or a shelf below it.
        conditions.append(_in_locations(location_ids, location_epochs))
    conditions += extra_conditions
    if backorder_only:
        # Drafts raised on a short completion carry ``backorder_id``.
        conditions.append(Document.backorder_id.is_not(None))
    # The same date as the register, period guard and cost layers, so one range names
    # the same documents in the list and the register.
    tz = await core_api.organizations.timezone_async(db, org_id)
    document_date = document_date_column(zone_name(tz))
    if date_from:
        conditions.append(document_date >= date_from)
    if date_to:
        conditions.append(document_date <= date_to)

    if sort_by == 'document_date':
        sort_cols = [document_date, Document.created_at]
    else:
        sort_cols = [_SORTABLE_COLUMNS.get(sort_by, Document.created_at)]
    # Documents written in one transaction share a timestamp; without the id a
    # tie has no order, and a page boundary inside it repeats or loses one.
    sort_cols.append(Document.id)
    order = [col.asc() if sort_order == 'asc' else col.desc() for col in sort_cols]

    stmt = (
        select(Document)
        .options(
            _line_loading(lines),
            selectinload(Document.source_location),
            selectinload(Document.target_location),
        )
        .where(*conditions)
        .order_by(*order)
    )
    documents, total = await paginate_async(db, stmt, limit=limit, offset=offset)
    await attach_shipments_async(db, org_id, documents)
    await _attach_corrected_types(db, org_id, documents)
    await _name_unfrozen_partners(db, org_id, documents)
    return documents, total


async def _name_unfrozen_partners(
    db: AsyncSession, org_id: UUID, documents: Sequence[Document]
) -> None:
    """Give a listed document that froze no partner the partner's current name.

    The snapshot is written at confirmation, so drafts, also cancelled ones, have none.
    ``set_committed_value``: a list read must not write one.
    """
    unnamed = [
        document
        for document in documents
        if document.partner_snapshot is None and document.partner_id is not None
    ]
    names = await core_api.queries.get_partner_display_names_async(
        db, org_id, {d.partner_id for d in unnamed if d.partner_id is not None}
    )
    for document in unnamed:
        name = names.get(document.partner_id) if document.partner_id else None
        if name:
            set_committed_value(document, 'partner_snapshot', {'name': name})


class LastPurchasePrice:
    """Last priced purchase for one template (price hint)."""

    def __init__(self, unit_price: Decimal, currency: str | None) -> None:
        self.unit_price = unit_price
        self.currency = currency


async def get_last_purchase_price_async(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
) -> LastPurchasePrice | None:
    """Most recent priced purchase of *template_id* in this organization.

    Price-hint fallback when the partner has no pricelist entry. Only
    CONFIRMED/COMPLETED receipts (supplier or internal) count: drafts would leak
    placeholder prices, and other types do not say what the goods cost. A receipt line
    that undoes another line (a customer's return, at the delivery's price) is no
    purchase. A line may name its product through its template or only through its stock
    record.
    """
    # The module reads the record's template through the relation, not the
    # Item model: it is core's table and the module never imports it.
    item = aliased(DocumentLine.item.property.mapper.class_)
    stmt = (
        select(DocumentLine.unit_price, Document.currency)
        .join(Document, Document.id == DocumentLine.document_id)
        .outerjoin(item, item.id == DocumentLine.item_id)
        .where(
            Document.organization_id == org_id,
            func.coalesce(DocumentLine.product_template_id, item.template_id)
            == template_id,
            DocumentLine.unit_price.is_not(None),
            DocumentLine.corrects_line_id.is_(None),
            Document.type.in_(sorted(dt._RECEIPT)),
            Document.status.in_(
                [DocumentStatus.CONFIRMED.value, DocumentStatus.COMPLETED.value]
            ),
        )
        .order_by(Document.created_at.desc())
        .limit(1)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        return None
    return LastPurchasePrice(unit_price=row[0], currency=row[1])
