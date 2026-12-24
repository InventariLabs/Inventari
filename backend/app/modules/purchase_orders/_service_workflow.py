"""Workflow operations for Purchase Orders: confirm, cancel, receipt creation.

Events are written to the outbox in the caller's transaction, so listeners only
see committed state.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, ReceiptLineFromPODTO
from app.core.contracts.events import (
    PurchaseOrderCancelledPayload,
    PurchaseOrderConfirmedPayload,
    ReceiptCreatedFromPOPayload,
)
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.money import line_amounts
from app.core.public_api import core_api
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_partner_type_label,
)
from app.modules.approvals.approvals_api import approvals_api
from app.modules.approvals.exceptions import ApprovalError
from app.modules.warehouse.warehouse_api import warehouse_api
from app.schemas.partner import SUPPLIER_ROLE_TYPES

from . import _notification_labels as _labels
from ._journal import journal_order_act, not_delivered_state
from ._service_crud import get_purchase_order

# Re-export.
from ._service_po_completion import recalculate_po_quantities  # noqa: F401
from ._service_settings import get_po_settings
from .events import PurchaseOrderEvent
from .models import POSettings, PurchaseOrder, PurchaseOrderLine
from .schemas import LinkedReceiptSchema, PurchaseOrderApprovalRequirement

logger = get_logger(__name__)

# canonical supplier role set lives in Core (app/schemas/partner.py).
_SUPPLIER_PARTNER_TYPES = SUPPLIER_ROLE_TYPES

# Active receipts reserve order-line capacity; they block cancel and close.
_OPEN_RECEIPT_STATUSES = frozenset({'DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'})


class POHasOpenReceiptsError(ValueError):
    """Cancel or close refused because of open receipts.

    Its own class so the router answers 409, not the 400 of a ``ValueError``.
    """

    def __init__(self, message: str, receipt_numbers: list[str]) -> None:
        super().__init__(message)
        self.receipt_numbers = receipt_numbers


def _po_line_remaining(
    po_line: PurchaseOrderLine,
    pending: dict[UUID, Decimal],
) -> Decimal:
    """What can still be received: ordered, less received and less what open
    receipts reserve."""
    received = po_line.quantity_received or Decimal('0')
    reserved = pending.get(po_line.id, Decimal('0'))
    return po_line.quantity_ordered - received - reserved


def po_net_total(po: PurchaseOrder) -> Decimal | None:
    """Net total of the order's lines, or ``None`` where it cannot be known.

    A line with no price is unknown, not zero (0.00 is a price), so an unpriced
    order is not waved through under every threshold. The approval rule and the
    approvals-queue card (``total_value``) both use this, so they agree; each
    line's net is rounded as the order states it.
    """
    total: Decimal = Decimal('0')
    for line in po.lines:
        if line.unit_price is None:
            return None
        total += line_amounts(line.quantity_ordered, line.unit_price, line.tax_rate).net
    return total


async def _is_approval_required(
    db: AsyncSession,
    org_id: UUID,
    settings: POSettings | None,
    po: PurchaseOrder,
    *,
    requester_id: UUID | None,
) -> bool:
    """Decide whether this PO must go through approval before confirmation.

    A requester the workflow does not name needs no approval, whatever the
    settings say. The threshold is in the organization's currency and there is
    no FX, so another currency always goes to approval (fail closed), as does a
    total nobody can state.

    A 0.00 threshold is a threshold: test ``is not None``, never truthiness.
    The comparison is ``>`` ("above this net total"), so a non-positive total
    passes. The warehouse threshold reads the same way.
    """
    if settings is None:
        return False
    if await approvals_api.requester_exempt(db, org_id, 'purchase_order', requester_id):
        return False
    if settings.approval_required:
        return True
    threshold = settings.approval_threshold
    if threshold is None:
        return False
    org = await core_api.organizations.get_async(db, org_id)
    org_currency = (org.currency if org else None) or 'USD'
    po_currency = po.currency or org_currency
    if po_currency != org_currency:
        return True
    total = po_net_total(po)
    # An unknown total is not below the limit.
    if total is None:
        return True
    return total > threshold


async def confirm_approval_requirement(
    db: AsyncSession, org_id: UUID, po: PurchaseOrder, requester_id: UUID
) -> PurchaseOrderApprovalRequirement:
    """What confirming or asking for approval would do, shown before the click.

    Uses the rule ``confirm_purchase_order`` obeys and the verdict the parked
    request would carry. A DRAFT gets the verdict even when the rule lets it
    through, since Request approval parks it anyway. So does a
    PENDING_APPROVAL order with no active request (withdrawn), with no rule
    asked, as it is not confirmed from there. Other orders have nothing to ask.
    """
    required = False
    if po.status == 'DRAFT':
        settings = await get_po_settings(db, org_id)
        required = await _is_approval_required(
            db, org_id, settings, po, requester_id=requester_id
        )
    elif po.status != 'PENDING_APPROVAL' or await approvals_api.find_active_request(
        db, org_id, 'purchase_order', po.id
    ):
        return PurchaseOrderApprovalRequirement(approval_required=False)
    verdict = await approvals_api.first_stage_verdict(
        db, org_id, 'purchase_order', requester_id
    )
    if verdict is None or verdict.solvable:
        return PurchaseOrderApprovalRequirement(approval_required=required)
    return PurchaseOrderApprovalRequirement(
        approval_required=required,
        approval_solvable=False,
        undecidable_reason=verdict.undecidable_reason,
        undecidable_stage=verdict.stage_label,
    )


async def _refuse_unusable_supplier(
    db: AsyncSession, org_id: UUID, po: PurchaseOrder
) -> Any:
    """The supplier control every road to CONFIRMED performs, approval included.

    Returns the partner, for the audit snapshot to name.
    """
    if not po.partner_id:
        raise ServiceRejectionError('po_supplier_required')

    partner = await core_api.partners.get_async(db, org_id, po.partner_id)
    if partner is not None:
        if not partner.is_active:
            raise ServiceRejectionError('po_partner_inactive', name=partner.name)
        if partner.type not in _SUPPLIER_PARTNER_TYPES:
            raise ServiceRejectionError(
                'po_partner_not_supplier',
                name=partner.name,
                partner_type=get_partner_type_label(partner.type),
            )
    return partner


async def _confirm_po_after_approval(
    db: AsyncSession,
    po: PurchaseOrder,
    user_id: UUID,
) -> None:
    """Flip PENDING_APPROVAL → CONFIRMED; the approver is ``confirmed_by``."""
    if po.status == 'PENDING_APPROVAL':
        await _refuse_unusable_supplier(db, po.organization_id, po)
        po.status = 'CONFIRMED'
        po.confirmed_by = user_id
        po.confirmed_at = datetime.now(UTC)
        await db.flush()


async def confirm_purchase_order(
    db: AsyncSession,
    org_id: UUID,
    po_id: UUID,
    user_id: UUID,
) -> PurchaseOrder:
    # Under the row's lock, like cancel: a confirmation decides on the status
    # a cancel or an edit in flight left.
    po = await get_purchase_order(db, org_id, po_id, for_update=True)
    if not po:
        raise ServiceRejectionError('purchase_order_not_found')

    if po.status != 'DRAFT':
        raise ServiceRejectionError('po_confirm_invalid_status')

    partner = await _refuse_unusable_supplier(db, org_id, po)

    # Without a workflow an approval request has nowhere to go. Refuse, naming
    # the missing piece: confirming anyway would make the setting an ornament.
    settings = await get_po_settings(db, org_id)
    approval_required = await _is_approval_required(
        db, org_id, settings, po, requester_id=user_id
    )

    if approval_required:
        workflow = await approvals_api.get_active_workflow(db, org_id, 'purchase_order')
        if workflow is None:
            raise ServiceRejectionError('po_approval_workflow_missing')
        po.status = 'PENDING_APPROVAL'
        try:
            request_obj = await approvals_api.request_approval(
                db,
                org_id,
                'purchase_order',
                po.id,
                user_id,
                meta_data={'auto_created': True, 'source': 'confirm_po'},
            )
        except ApprovalError as exc:
            # The request may have been moved to a terminal state by a
            # concurrent actor — surface a clean business error.
            raise ServiceRejectionError('po_approval_race_condition') from exc
        if request_obj.status == 'APPROVED':
            await _confirm_po_after_approval(db, po, user_id)
            # PO is CONFIRMED — same event as the direct path below.
            payload_obj = PurchaseOrderConfirmedPayload(
                po_id=str(po.id),
                po_number=po.number,
                organization_id=str(org_id),
            )
            await core_api.events.emit_transactional_async(
                db, PurchaseOrderEvent.CONFIRMED, payload_obj
            )
        await db.flush()
        await db.refresh(po)
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.PURCHASE_ORDER,
            target_id=po.id,
            snapshot={
                'number': po.number,
                'new_status': po.status,
                'approval_gate': True,
            },
        )
        return po

    po.status = 'CONFIRMED'
    po.confirmed_by = user_id
    po.confirmed_at = datetime.now(UTC)

    await db.flush()
    await db.refresh(po)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.PURCHASE_ORDER,
        target_id=po.id,
        snapshot={
            'number': po.number,
            'new_status': po.status,
            'partner_id': str(po.partner_id) if po.partner_id else None,
            # Named as in the create entry.
            'partner_name': partner.name if partner else None,
        },
    )

    # the event rides this transaction through the outbox
    payload_obj = PurchaseOrderConfirmedPayload(
        po_id=str(po.id),
        po_number=po.number,
        organization_id=str(org_id),
    )
    await core_api.events.emit_transactional_async(
        db, PurchaseOrderEvent.CONFIRMED, payload_obj
    )

    return po


async def cancel_purchase_order(
    db: AsyncSession,
    org_id: UUID,
    po_id: UUID,
    user_id: UUID,
) -> PurchaseOrder:
    # Lock PO row to prevent concurrent cancel races
    po = await get_purchase_order(db, org_id, po_id, for_update=True)
    if not po:
        raise ServiceRejectionError('purchase_order_not_found')

    if po.status == 'CANCELLED':
        raise ServiceRejectionError('po_already_cancelled')

    if po.status == 'COMPLETED':
        raise ServiceRejectionError('po_cancel_completed')

    if po.status == 'CONFIRMED':
        has_received = any(
            (po_line.quantity_received or Decimal('0')) > 0 for po_line in po.lines
        )
        if has_received:
            raise ServiceRejectionError('po_cancel_received_quantities')

        # A receipt left open, DRAFT or CONFIRMED, would let the order cancel
        # and later revive its quantity_received.
        linked_receipts = await list_linked_receipts(db, po.id, org_id)
        open_receipts = [
            r
            for r in linked_receipts
            if getattr(r, 'status', None) in _OPEN_RECEIPT_STATUSES
        ]
        if open_receipts:
            numbers = [
                getattr(r, 'number', None) or str(getattr(r, 'id', '?'))
                for r in open_receipts
            ]
            raise POHasOpenReceiptsError(
                get_error_message(
                    'po_cancel_open_receipts',
                    get_current_lang(),
                    numbers=', '.join(numbers),
                ),
                numbers,
            )

    previous_status = po.status
    po.status = 'CANCELLED'
    po.cancelled_by = user_id
    po.cancelled_at = datetime.now(UTC)

    # Best effort: a cancelled order should leave no active approval request.
    try:
        # A savepoint, so that a database error undoes the cleanup alone and
        # leaves the transaction the cancel commits in usable.
        async with db.begin_nested():
            active = await approvals_api.find_active_request(
                db, org_id, 'purchase_order', po_id
            )
            if active:
                await approvals_api.cancel_request(
                    db, org_id, active.id, user_id, cascade=True
                )
    except Exception:  # noqa: BLE001 — best-effort; the cancel itself succeeds
        logger.warning('Failed to cancel approval request for PO %s', po_id)

    await db.flush()
    await db.refresh(po)
    await journal_order_act(
        db,
        org_id,
        user_id,
        po,
        before={'status': previous_status},
        after={'status': po.status},
    )

    # the event rides this transaction through the outbox
    payload_obj = PurchaseOrderCancelledPayload(
        po_id=str(po.id),
        po_number=po.number,
        organization_id=str(org_id),
    )
    await core_api.events.emit_transactional_async(
        db, PurchaseOrderEvent.CANCELLED, payload_obj
    )

    return po


async def close_purchase_order(
    db: AsyncSession,
    org_id: UUID,
    po_id: UUID,
    user_id: UUID,
) -> PurchaseOrder:
    """Close a confirmed order with what arrived; the rest will not come.

    Posted receipts stay and outstanding quantities stop being expected.
    Refused while receipts are open. The journal records each line's quantity
    that will not arrive.
    """
    po = await get_purchase_order(db, org_id, po_id, for_update=True)
    if not po:
        raise ServiceRejectionError('purchase_order_not_found')

    if po.status != 'CONFIRMED':
        raise ServiceRejectionError('po_close_invalid_status')

    linked_receipts = await list_linked_receipts(db, po.id, org_id)
    open_receipts = [
        receipt
        for receipt in linked_receipts
        if getattr(receipt, 'status', None) in _OPEN_RECEIPT_STATUSES
    ]
    if open_receipts:
        numbers = [
            getattr(receipt, 'number', None) or str(getattr(receipt, 'id', '?'))
            for receipt in open_receipts
        ]
        raise POHasOpenReceiptsError(
            get_error_message(
                'po_close_open_receipts',
                get_current_lang(),
                numbers=', '.join(numbers),
            ),
            numbers,
        )

    previous_status = po.status
    not_delivered = not_delivered_state(po)
    po.status = 'CLOSED'
    await db.flush()
    await db.refresh(po)
    await journal_order_act(
        db,
        org_id,
        user_id,
        po,
        before={'status': previous_status},
        after={'status': po.status},
        act={'not_delivered': not_delivered} if not_delivered else None,
    )

    # An ending, as a cancel is: listeners that follow what is owed must hear it.
    payload_obj = PurchaseOrderCancelledPayload(
        po_id=str(po.id),
        po_number=po.number,
        organization_id=str(org_id),
    )
    await core_api.events.emit_transactional_async(
        db, PurchaseOrderEvent.CANCELLED, payload_obj
    )

    return po


async def _name_products_of_typed_lines(
    db: AsyncSession,
    org_id: UUID,
    po_lines: list[PurchaseOrderLine],
    chosen: dict[str, UUID],
) -> None:
    """Give each order line typed by hand the product its receiver named.

    A receipt takes only products into stock, and which product a typed line
    is (or a new one, with which unit) is for the receiver to say, not to be
    guessed from the name. The answer stays on the order line. A line without
    a valid one is refused, by number and name, before anything is written.
    """
    unnamed: list[PurchaseOrderLine] = []
    for po_line in po_lines:
        if po_line.product_template_id is not None:
            continue
        choice = chosen.get(str(po_line.id))
        product = (
            await core_api.product_templates.get_async(db, org_id, choice)
            if choice
            else None
        )
        if product is None:
            unnamed.append(po_line)
            continue
        po_line.product_template_id = product.id
    if unnamed:
        raise ServiceRejectionError(
            'document_receipt_lines_need_product',
            plural=len(unnamed),
            lines=', '.join(
                f'{po_line.line_number} ({po_line.name})' for po_line in unnamed
            ),
        )


async def create_receipt_from_po(
    db: AsyncSession,
    org_id: UUID,
    po_id: UUID,
    user_id: UUID,
    target_location_id: UUID,
    lines: list[dict[str, Any]] | None = None,
) -> Any:
    # Lock PO row to prevent concurrent receipt creation (TOCTOU race)
    result = await db.execute(
        select(PurchaseOrder)
        .where(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == org_id)
        .with_for_update()
    )
    po = result.scalars().first()
    if not po:
        raise ServiceRejectionError('purchase_order_not_found')

    if po.status != 'CONFIRMED':
        raise ServiceRejectionError('po_receipt_requires_confirmed')

    po_lines_map = {str(po_line.id): po_line for po_line in po.lines}

    # Open receipts count as taken, so two of them cannot over-receive:
    # quantity_received only reflects COMPLETED ones.
    pending = await warehouse_api.get_pending_receipt_quantities_async(
        db, org_id, [po_line.id for po_line in po.lines]
    )

    chosen: dict[str, UUID] = {}
    if lines is not None:
        # Sum duplicate po_line_id entries, or each would be checked against
        # the same remaining.
        aggregated: dict[str, Decimal] = {}
        for line_data in lines:
            po_line_id_str = str(line_data['po_line_id'])
            if line_data.get('product_template_id'):
                chosen[po_line_id_str] = line_data['product_template_id']
            if po_line_id_str not in po_lines_map:
                raise ServiceRejectionError(
                    'po_line_not_found', po_line_id=line_data['po_line_id']
                )
            aggregated[po_line_id_str] = aggregated.get(
                po_line_id_str, Decimal('0')
            ) + Decimal(line_data['quantity'])

        po_lines_to_receive = []
        for po_line_id_str, qty in aggregated.items():
            po_line = po_lines_map[po_line_id_str]
            remaining = _po_line_remaining(po_line, pending)
            if qty > remaining:
                raise ServiceRejectionError(
                    'po_receive_quantity_exceeds',
                    quantity=qty,
                    remaining=remaining,
                    line=po_line.line_number,
                )
            po_lines_to_receive.append((po_line, qty))
    else:
        po_lines_to_receive = []
        for po_line in po.lines:
            remaining = _po_line_remaining(po_line, pending)
            if remaining <= 0:
                continue
            po_lines_to_receive.append((po_line, remaining))

    await _name_products_of_typed_lines(
        db, org_id, [po_line for po_line, _ in po_lines_to_receive], chosen
    )
    doc_lines = []
    for po_line, receive_qty in po_lines_to_receive:
        line_name = po_line.name
        if not line_name and po_line.product_template_id:
            pt = await core_api.product_templates.get_async(
                db, org_id, po_line.product_template_id
            )
            if pt:
                line_name = pt.name
        doc_lines.append(
            ReceiptLineFromPODTO(
                product_template_id=po_line.product_template_id,
                name=line_name,
                quantity=receive_qty,
                unit_price=po_line.unit_price,
                uom_id=po_line.uom_id,
                tax_rate=po_line.tax_rate,
                notes=po_line.notes,
                source_po_line_id=po_line.id,
            )
        )

    # The PO number has its own reference row in the receipt, so only the
    # order's notes travel.
    po_notes = po.notes or ''

    doc = await warehouse_api.create_receipt_from_po_async(
        db=db,
        org_id=org_id,
        user_id=user_id,
        partner_id=po.partner_id,
        target_location_id=target_location_id,
        po_number=po.number,
        scheduled_date=po.scheduled_date,
        notes=po_notes,
        lines=doc_lines,
        currency=po.currency,
    )

    # quantity_received is not incremented here: it is recalculated when the
    # receipt completes (DOCUMENT_COMPLETED).

    # the event rides this transaction through the outbox
    payload_obj = ReceiptCreatedFromPOPayload(
        receipt_id=str(doc.id),
        receipt_number=doc.number,
        po_id=str(po.id),
        po_number=po.number,
        organization_id=str(org_id),
    )
    await core_api.events.emit_transactional_async(
        db, PurchaseOrderEvent.RECEIPT_CREATED_FROM_PO, payload_obj
    )
    if po.created_by:
        receipt_notification = await core_api.notifications.create_async(
            db,
            user_id=po.created_by,
            title=core_api.notifications.localize(
                _labels.RECEIPT_CREATED_TITLE, receipt=doc.number
            ),
            content=core_api.notifications.localize(
                _labels.RECEIPT_CREATED_CONTENT,
                receipt=doc.number,
                po=po.number,
            ),
            notification_type='info',
            link=f'/warehouse/documents/{doc.id}',
        )
        await core_api.notifications.publish_async(db, receipt_notification)
    return doc


async def list_linked_receipts(
    db: AsyncSession, po_id: UUID, org_id: UUID
) -> list[LinkedReceiptSchema]:
    """Every document with a line taken from this order, newest first.

    ``holds_owed_goods``: a receipt still expecting goods on an order line not
    yet received in full.
    """
    result = await db.execute(
        select(
            PurchaseOrderLine.id,
            PurchaseOrderLine.quantity_received < PurchaseOrderLine.quantity_ordered,
        ).where(PurchaseOrderLine.purchase_order_id == po_id)
    )
    rows = result.all()
    owed = {line_id for line_id, still_owed in rows if still_owed}
    documents = await warehouse_api.list_by_source_po_line_ids_async(
        db, org_id, [line_id for line_id, _ in rows]
    )
    return [
        LinkedReceiptSchema(
            id=doc.id,
            number=doc.number,
            type=doc.type,
            status=doc.status,
            created_at=doc.created_at,
            completed_at=doc.completed_at,
            holds_owed_goods=doc.type == 'IN'
            and any(
                line.source_po_line_id in owed
                and line.expected_quantity > line.done_quantity
                for line in doc.lines
            ),
        )
        for doc in documents
    ]
