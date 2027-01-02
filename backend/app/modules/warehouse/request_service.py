"""Requests for goods, made by somebody who may not issue them.

A request is a draft of the ordinary internal issue with ``requested_by`` set.
Nothing about stock is particular to it: the warehouse confirms and completes it
like any other. Where an approval stands before the issue, saving the request
sends it there; the asker confirms only into that hold (``only_into_hold``).
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DrawQuestionDTO, QuantConsumptionDTO
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._asked_goods import asked_lines_async
from ._document_status_history import REJECTED
from ._document_workflow_crud import create_document, document_of_press
from ._document_workflow_transitions import confirm_document
from ._schemas_requests import (
    RequestableProduct,
    RequestCreate,
    RequestLine,
    RequestSchema,
    RequestState,
)
from ._wms_line_utils import _resolve_uom_symbol
from .document_numbering_service import is_temporary_number
from .document_todo_service import work_stage_updates_async
from .document_type_config_service import get_type_config
from .models import Document, DocumentStatus, DocumentStatusChange, DocumentType
from .pre_post_checks import hold_stands_async
from .schemas import DocumentCreate, DocumentLineCreate

_ZERO = Decimal('0')


async def _shelves_asked_from_async(
    db: AsyncSession, org_id: UUID
) -> tuple[UUID | None, list[UUID] | None]:
    """The place internal issues are taken from, when the organization names one,
    and the shelves a request may then count on; ``(None, None)`` otherwise.
    """
    type_config = await get_type_config(db, org_id, DocumentType.INTERNAL_OUT.value)
    place = type_config.default_source_location_id if type_config else None
    if place is None:
        return None, None
    return place, await core_api.locations.zone_shelves_async(db, org_id, place)


async def offered_products_async(
    db: AsyncSession, org_id: UUID, search: str, limit: int
) -> list[RequestableProduct]:
    """The products *search* finds, each with what is on hand to ask for."""
    query = search.strip()
    if not query:
        return []
    templates = await core_api.product_templates.search_ranked_async(
        db, org_id, query, limit=limit
    )
    _, shelves = await _shelves_asked_from_async(db, org_id)
    free = await core_api.stock.free_for_draws_async(
        db,
        org_id,
        [
            DrawQuestionDTO(
                product_template_id=template.id,
                among_shelves=tuple(shelves) if shelves is not None else None,
                any_owner=True,
            )
            for template in templates
        ],
    )
    symbols: dict[UUID, str | None] = {}
    for uom_id in {t.uom_id for t in templates if t.uom_id}:
        uom = await core_api.uoms.get_async(db, uom_id, org_id)
        symbols[uom_id] = uom.symbol if uom else None
    return [
        RequestableProduct(
            product_template_id=template.id,
            name=template.name,
            sku=template.sku,
            brand=template.brand,
            uom_symbol=symbols.get(template.uom_id) if template.uom_id else None,
            on_hand=max(quantity, _ZERO),
        )
        for template, quantity in zip(templates, free, strict=True)
    ]


@dataclass(frozen=True)
class _Wanted:
    """One product asked for, and where its stock would come from."""

    product_template_id: UUID
    uom_id: UUID | None
    quantity: Decimal
    draws: Sequence[QuantConsumptionDTO]


async def _wanted_async(
    db: AsyncSession,
    org_id: UUID,
    data: RequestCreate,
    shelves: list[UUID] | None,
) -> list[_Wanted]:
    # One product twice is one quantity: planned apart, both would count the
    # same stock.
    quantities: dict[UUID, Decimal] = {}
    for line in data.lines:
        quantities[line.product_template_id] = (
            quantities.get(line.product_template_id, _ZERO) + line.quantity
        )
    wanted = []
    for template_id, quantity in quantities.items():
        template = await core_api.product_templates.get_async(db, org_id, template_id)
        if template is None:
            raise ServiceRejectionError('product_template_not_found')
        draws = await core_api.stock.plan_draw_async(
            db,
            org_id,
            template_id,
            None,
            quantity,
            any_owner=True,
            by_record=True,
            among_shelves=shelves,
        )
        wanted.append(_Wanted(template_id, template.uom_id, quantity, draws))
    return wanted


async def _zone_over_async(
    db: AsyncSession, org_id: UUID, shelves: list[UUID]
) -> UUID | None:
    """The nearest location standing over all of *shelves*, if one does."""
    chains: list[list[UUID]] = []
    for shelf in shelves:
        _, ancestors = await core_api.locations.subtree_and_ancestors_async(
            db, org_id, shelf
        )
        chains.append([shelf, *(place.id for place in ancestors)])
    shared = set(chains[0]).intersection(*chains[1:])
    return next((place for place in chains[0] if place in shared), None)


async def _any_place_async(db: AsyncSession, org_id: UUID) -> UUID | None:
    """A place to name on a request nothing on hand can answer: the draft has to
    name one, and the warehouse changes it with the lines.
    """
    places = await core_api.locations.list_async(db, org_id, usage='internal')
    roots = [place for place in places if place.parent_id is None]
    return (roots or places)[0].id if places else None


def _request_lines(
    wanted: list[_Wanted], *, split: bool
) -> tuple[list[DocumentLineCreate], list[UUID | None]]:
    """The document's lines and the shelf each is pinned to.

    One line per product, naming the first record to take it from: confirmation
    splits it over the shelves under the source. With *split* there is no one
    place over them all, so each shelf's share is its own pinned line. A product
    nothing is on hand of names no record.
    """
    lines: list[DocumentLineCreate] = []
    pins: list[UUID | None] = []

    def add(item: _Wanted, quantity: Decimal, record_id: UUID | None) -> None:
        lines.append(
            DocumentLineCreate(
                product_template_id=item.product_template_id,
                item_id=record_id,
                uom_id=item.uom_id,
                expected_quantity=quantity,
            )
        )

    for item in wanted:
        if not split or not item.draws:
            add(item, item.quantity, item.draws[0].record_id if item.draws else None)
            pins.append(None)
            continue
        shares: dict[UUID | None, tuple[Decimal, UUID | None]] = {}
        for draw in item.draws:
            taken, record_id = shares.get(draw.location_id, (_ZERO, draw.record_id))
            shares[draw.location_id] = (taken + draw.consumed, record_id)
        short = item.quantity - sum((draw.consumed for draw in item.draws), _ZERO)
        for index, (shelf, (taken, record_id)) in enumerate(shares.items()):
            # What no shelf has stays on the first share, where confirming
            # names the shortfall.
            add(item, taken + (short if index == 0 else _ZERO), record_id)
            pins.append(shelf)
    return lines, pins


async def create_request_async(
    db: AsyncSession,
    org_id: UUID,
    data: RequestCreate,
    user_id: UUID,
    *,
    post_key: str | None = None,
) -> Document:
    """Save a request and, where an approval stands before it, send it there.

    ``post_key`` names the press of the screen. Does not commit.
    """
    if post_key is not None:
        # Per asker: a key is theirs, and never answers with another document.
        post_key = hashlib.sha256(f'request:{user_id}:{post_key}'.encode()).hexdigest()
        made = await document_of_press(db, org_id, post_key)
        if made is not None:
            return made
    if data.needed_by is not None and data.needed_by < (
        await core_api.organizations.today_async(db, org_id)
    ):
        raise ServiceRejectionError('document_request_needed_in_the_past')

    place, shelves = await _shelves_asked_from_async(db, org_id)
    wanted = await _wanted_async(db, org_id, data, shelves)
    drawn = list(
        dict.fromkeys(
            draw.location_id
            for item in wanted
            for draw in item.draws
            if draw.location_id is not None
        )
    )
    split = False
    if place is None:
        if drawn:
            place = await _zone_over_async(db, org_id, drawn)
            split = place is None
            place = place or drawn[0]
        else:
            place = await _any_place_async(db, org_id)
    lines, pins = _request_lines(wanted, split=split)
    doc = await create_document(
        db,
        org_id,
        DocumentCreate(
            type=DocumentType.INTERNAL_OUT.value,
            source_location_id=place,
            scheduled_date=data.needed_by,
            notes=(data.purpose or '').strip() or None,
            lines=lines,
        ),
        user_id,
        post_key=post_key,
        requested_by=user_id,
    )
    for line, shelf in zip(doc.lines, pins, strict=True):
        line.source_location_id = shelf
    doc.needed_by = data.needed_by
    doc.asked_lines = await asked_lines_async(
        db, org_id, {item.product_template_id: item.quantity for item in wanted}
    )
    await db.flush()
    # Read before the savepoint: rolled back, it leaves the row to be read anew.
    doc_id = doc.id
    await _send_for_approval_async(db, org_id, doc_id, user_id)
    return (
        await db.scalars(
            select(Document)
            .where(Document.organization_id == org_id, Document.id == doc_id)
            .execution_options(populate_existing=True)
        )
    ).one()


async def _send_for_approval_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID, user_id: UUID
) -> None:
    """Confirm the request into an approval's hold, or leave it a draft.

    It stays a draft when nothing holds it (no approval asked, or the asker's own
    would do) and when confirming refuses it (too little on hand, say): the
    savepoint takes back the number and the approval request, and the warehouse
    takes the draft up by hand, meeting the same answer there.
    """
    try:
        async with db.begin_nested():
            await confirm_document(db, org_id, doc_id, user_id, only_into_hold=True)
    except ServiceRejectionError:
        return


async def own_requests_async(
    db: AsyncSession, org_id: UUID, user_id: UUID, *, offset: int, limit: int
) -> tuple[list[RequestSchema], int]:
    """A page of the requests *user_id* made, newest first, and their number."""
    mine = (
        Document.organization_id == org_id,
        Document.requested_by == user_id,
    )
    total = await db.scalar(select(func.count()).select_from(Document).where(*mine))
    documents = list(
        (
            await db.scalars(
                select(Document)
                .where(*mine)
                .order_by(Document.created_at.desc(), Document.id.desc())
                .offset(offset)
                .limit(limit)
            )
        ).all()
    )
    return await describe_requests_async(db, org_id, documents), total or 0


async def describe_requests_async(
    db: AsyncSession, org_id: UUID, documents: list[Document]
) -> list[RequestSchema]:
    """Each of *documents* as its asker reads it."""
    if not documents:
        return []
    steps: dict[UUID, list[DocumentStatusChange]] = {}
    for step in await db.scalars(
        select(DocumentStatusChange)
        .where(
            DocumentStatusChange.organization_id == org_id,
            DocumentStatusChange.document_id.in_([doc.id for doc in documents]),
        )
        .order_by(DocumentStatusChange.position)
    ):
        steps.setdefault(step.document_id, []).append(step)
    confirmed = [
        doc for doc in documents if doc.status == DocumentStatus.CONFIRMED.value
    ]
    stages = await work_stage_updates_async(db, org_id, confirmed)
    described = []
    for doc in documents:
        history = steps.get(doc.id, [])
        stage = stages.get(doc.id)
        state = await _state_async(
            db,
            org_id,
            doc,
            history,
            started=stage is not None and stage['work_stage'] != 'to_start',
        )
        lines = _lines_asked(doc, issued=state == 'issued')
        if state == 'issued' and any(line.missing_quantity for line in lines):
            state = 'partly_issued'
        described.append(
            RequestSchema(
                id=doc.id,
                number=None if is_temporary_number(doc.number) else doc.number,
                state=state,
                created_at=doc.created_at,
                needed_by=doc.needed_by,
                purpose=doc.notes,
                lines=lines,
                rejection_reason=history[-1].reason if state == 'rejected' else None,
            )
        )
    return described


async def _state_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    history: list[DocumentStatusChange],
    *,
    started: bool,
) -> RequestState:
    if doc.status == DocumentStatus.COMPLETED.value:
        return 'issued'
    if doc.status == DocumentStatus.CANCELLED.value:
        return 'cancelled'
    if doc.status == DocumentStatus.PENDING_APPROVAL.value:
        stands = await hold_stands_async(db, org_id, doc)
        return 'waiting_approval' if stands else 'waiting'
    if doc.status == DocumentStatus.CONFIRMED.value:
        if started:
            return 'picking'
        held = any(
            step.status == DocumentStatus.PENDING_APPROVAL.value for step in history
        )
        return 'approved' if held else 'accepted'
    # A draft: refused, until somebody sends it on again.
    return 'rejected' if history and history[-1].status == REJECTED else 'waiting'


def _lines_asked(doc: Document, *, issued: bool) -> list[RequestLine]:
    """The products of *doc*, a product split over shelves or batches as one."""
    if doc.asked_lines is not None:
        return [RequestLine.model_validate(kept) for kept in doc.asked_lines]
    # A request with no record of its own: its lines are all there is.
    lines: dict[tuple[str, str | None], RequestLine] = {}
    for line in doc.lines:
        unit = _resolve_uom_symbol(line)
        key = (str(line.product_template_id or line.id), unit)
        asked = lines.setdefault(
            key,
            RequestLine(
                name=line.name or '',
                quantity=_ZERO,
                issued_quantity=_ZERO if issued else None,
                uom_symbol=unit,
            ),
        )
        asked.quantity += line.expected_quantity
        if asked.issued_quantity is not None:
            asked.issued_quantity += line.done_quantity or _ZERO
    return list(lines.values())
