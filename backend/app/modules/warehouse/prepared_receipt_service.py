"""A receipt written down from a supplier's document, for a person to check.

Somebody other than the person who answers for the goods read the paper: an
assistant with its own account today. The receipt is one ordinary document. It
moves no stock, a line whose product is not known says so, and one decision
covers all of it. An assistant's receipt with every line settled is submitted
to the module that holds documents for a person; with nothing to hold it, it
stays a draft, and confirming the draft is the approval.
"""

from __future__ import annotations

import hashlib
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditTargetType,
    PreparedReceiptDTO,
    PreparedReceiptLineDTO,
    ProductCandidateDTO,
    ProductTemplateDTO,
    ReceiptLineToPrepareDTO,
    ReceiptToPrepareDTO,
)
from app.core.exceptions import InterceptorError, ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from . import document_types as dt
from ._assistant_documents import is_assistant_async
from ._document_status_history import REJECTED
from ._document_workflow_crud import create_document, document_of_press, get_or_raise
from ._document_workflow_transitions import confirm_document
from .document_numbering_service import is_temporary_number
from .models import Document, DocumentStatus, DocumentStatusChange
from .schemas import DocumentCreate, DocumentLineCreate

#: How many products a line without one is offered.
_CANDIDATES = 3

#: Confirmations refused only because nobody holds documents here: the draft
#: is then the thing to confirm, and there is nothing to report.
_NOBODY_HOLDS = frozenset(
    {'document_assistant_cannot_commit', 'documents_approval_workflow_missing'}
)


def _plain(text: str) -> str:
    return ' '.join(text.split()).lower()


async def _supplier_async(db: AsyncSession, org_id: UUID, supplier: str) -> UUID | None:
    """The partner the paper names, or a refusal saying who it may be.

    ``None`` where the organization keeps no partners.
    """
    if not await core_api.organizations.is_module_enabled_async(db, org_id, 'partners'):
        return None
    found = await core_api.partners.list_identified_by_async(db, org_id, supplier)
    if len(found) == 1:
        return found[0].id
    if found:
        raise ServiceRejectionError(
            'receipt_supplier_ambiguous',
            supplier=supplier,
            partners='; '.join(
                ', '.join(part for part in (p.name, p.tax_id, p.code) if part)
                for p in found
            ),
        )
    first_word = supplier.split()[0]
    similar = [
        partner.name
        for partner_id in (
            await core_api.partners.ids_named_like_async(db, org_id, first_word)
        )[:_CANDIDATES]
        if (partner := await core_api.partners.get_async(db, org_id, partner_id))
        and partner.is_active
    ]
    if similar:
        raise ServiceRejectionError(
            'receipt_supplier_unknown',
            sentence_key='receipt_supplier_unknown_similar',
            supplier=supplier,
            partners='; '.join(similar),
        )
    raise ServiceRejectionError('receipt_supplier_unknown', supplier=supplier)


def _press_key(partner_id: UUID | None, data: ReceiptToPrepareDTO) -> str:
    """The key of one supplier's one document, whatever its case and spacing."""
    supplier = str(partner_id) if partner_id else _plain(data.supplier)
    text = f'supplier-document\n{supplier}\n{_plain(data.document_number)}'
    return hashlib.sha256(text.encode()).hexdigest()


async def _written_by_hand_async(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None, number: str
) -> Document | None:
    """A standing receipt of the same supplier's document that somebody typed."""
    if partner_id is None:
        return None
    reference = func.lower(
        func.regexp_replace(func.trim(Document.external_reference), r'\s+', ' ', 'g')
    )
    found = await db.scalar(
        select(Document.id)
        .where(
            Document.organization_id == org_id,
            Document.type == dt.IN,
            Document.partner_id == partner_id,
            Document.status != DocumentStatus.CANCELLED.value,
            reference == _plain(number),
        )
        .order_by(Document.created_at, Document.id)
        .limit(1)
    )
    return await get_or_raise(db, org_id, found) if found else None


async def _product_async(
    db: AsyncSession, org_id: UUID, line: ReceiptLineToPrepareDTO, position: int
) -> ProductTemplateDTO | None:
    """The product a line names by id, barcode or SKU; never by its name."""
    if line.product_template_id is not None:
        product = await core_api.product_templates.get_async(
            db, org_id, line.product_template_id
        )
        if product is None:
            raise ServiceRejectionError('receipt_line_product_unknown', line=position)
        return product
    product = None
    if line.barcode:
        product = await core_api.product_templates.lookup_by_barcode_async(
            db, org_id, line.barcode
        )
    if product is None and line.sku:
        product = await core_api.product_templates.lookup_by_sku_async(
            db, org_id, line.sku
        )
    return product


async def _line_async(
    db: AsyncSession, org_id: UUID, line: ReceiptLineToPrepareDTO, position: int
) -> DocumentLineCreate:
    product = await _product_async(db, org_id, line, position)
    unit = (line.unit or '').strip()
    uom = await core_api.uoms.get_by_symbol_async(db, unit, org_id) if unit else None
    if unit and uom is None:
        raise ServiceRejectionError(
            'receipt_line_unit_unknown', line=position, unit=unit
        )
    return DocumentLineCreate(
        product_template_id=product.id if product else None,
        name=line.name,
        barcode=line.barcode,
        sku=line.sku,
        expected_quantity=line.quantity,
        uom_id=uom.id if uom else None,
        batch_number=line.batch_number,
        expiry_date=line.expiry_date,
        # The line takes the product's name, so the paper's own words are kept
        # for the person who checks the match.
        notes=line.name
        if product and _plain(product.name) != _plain(line.name)
        else None,
    )


async def _submit_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID, user_id: UUID
) -> str | None:
    """Send the draft to whoever approves; why it stays a draft when it does.

    In a savepoint, so a refusal costs the submission and not the draft.
    """
    try:
        async with db.begin_nested():
            await confirm_document(db, org_id, doc_id, user_id)
    except ServiceRejectionError as refused:
        if refused.key in _NOBODY_HOLDS:
            return None
        return refused.sentence(get_current_lang())
    except InterceptorError as refused:
        return str(refused)
    return None


async def prepare_receipt_async(
    db: AsyncSession, org_id: UUID, data: ReceiptToPrepareDTO, user_id: UUID
) -> PreparedReceiptDTO:
    """Write a supplier's document down as one receipt, moving no stock.

    The same supplier's document prepared again, or typed by hand before, is
    answered with the receipt that already stands for it. Flushes; the caller
    commits.
    """
    partner_id = await _supplier_async(db, org_id, data.supplier)
    press_key = _press_key(partner_id, data)
    # The lock of the key covers the look-up by hand-typed number too.
    made = await document_of_press(
        db, org_id, press_key
    ) or await _written_by_hand_async(db, org_id, partner_id, data.document_number)
    if made is not None:
        return await _answer_async(db, org_id, made, already_prepared=True)

    lines = [
        await _line_async(db, org_id, line, position)
        for position, line in enumerate(data.lines, 1)
    ]
    notes = [data.notes] if data.notes else []
    if partner_id is None:
        notes.insert(0, data.supplier)
    doc = await create_document(
        db,
        org_id,
        DocumentCreate(
            type=dt.IN,
            partner_id=partner_id,
            target_location_id=data.location_id,
            external_reference=' '.join(data.document_number.split()),
            notes='\n'.join(notes) or None,
            lines=lines,
        ),
        user_id,
        post_key=press_key,
    )
    doc_id = doc.id
    draft_reason = None
    if all(line.product_template_id for line in lines) and await is_assistant_async(
        db, org_id, user_id
    ):
        draft_reason = await _submit_async(db, org_id, doc_id, user_id)
        doc = await get_or_raise(db, org_id, doc_id)
    answer = await _answer_async(db, org_id, doc)
    answer.draft_reason = draft_reason
    for line in answer.lines:
        if line.product_template_id is None and line.name:
            line.candidates = [
                ProductCandidateDTO(
                    id=product.id,
                    name=product.name,
                    sku=product.sku,
                    barcode=product.barcode,
                )
                for product in await core_api.product_templates.search_ranked_async(
                    db, org_id, line.name, limit=_CANDIDATES
                )
            ]
    return answer


async def prepared_receipt_async(
    db: AsyncSession, org_id: UUID, document_id: UUID
) -> PreparedReceiptDTO | None:
    """What became of a receipt, or ``None`` for an id that names none."""
    receipt = await db.scalar(
        select(Document.id).where(
            Document.id == document_id,
            Document.organization_id == org_id,
            Document.type == dt.IN,
        )
    )
    if receipt is None:
        return None
    return await _answer_async(db, org_id, await get_or_raise(db, org_id, receipt))


async def _rejection_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> tuple[bool, str | None]:
    """Whether a person said no to the receipt, and the reason they gave.

    A cancelled receipt was refused. A draft was when the last step of its
    journal says so; one taken back to be corrected waits again.
    """
    if doc.status == DocumentStatus.DRAFT.value:
        last_step = await db.scalar(
            select(DocumentStatusChange.status)
            .where(
                DocumentStatusChange.organization_id == org_id,
                DocumentStatusChange.document_id == doc.id,
            )
            .order_by(
                DocumentStatusChange.position.desc(), DocumentStatusChange.id.desc()
            )
            .limit(1)
        )
        if last_step != REJECTED:
            return False, None
    elif doc.status != DocumentStatus.CANCELLED.value:
        return False, None
    for entry in await core_api.audit_log.list_for_target_async(
        db, org_id, AuditTargetType.DOCUMENT, doc.id
    ):
        if (entry.snapshot or {}).get('new_status') == doc.status:
            if doc.status == DocumentStatus.CANCELLED.value:
                return True, (entry.meta_data or {}).get('reason_text')
            return True, entry.reason
    return True, None


async def _answer_async(
    db: AsyncSession, org_id: UUID, doc: Document, *, already_prepared: bool = False
) -> PreparedReceiptDTO:
    rejected, reason = await _rejection_async(db, org_id, doc)
    waiting = doc.status in {
        DocumentStatus.DRAFT.value,
        DocumentStatus.PENDING_APPROVAL.value,
    }
    units = {
        uom_id: uom.symbol
        for uom_id in {line.uom_id for line in doc.lines if line.uom_id}
        if (uom := await core_api.uoms.get_async(db, uom_id, org_id))
    }
    return PreparedReceiptDTO(
        id=doc.id,
        number=None if is_temporary_number(doc.number) else doc.number,
        supplier_document_number=doc.external_reference,
        status=doc.status,
        outcome='rejected' if rejected else 'waiting' if waiting else 'approved',
        rejection_reason=reason,
        created_at=doc.created_at,
        already_prepared=already_prepared,
        lines=[
            PreparedReceiptLineDTO(
                line_number=line.line_number,
                name=line.name,
                quantity=line.expected_quantity,
                unit=units.get(line.uom_id) if line.uom_id else None,
                batch_number=line.batch_number,
                expiry_date=line.expiry_date,
                product_template_id=line.product_template_id,
            )
            for line in doc.lines
        ],
    )
