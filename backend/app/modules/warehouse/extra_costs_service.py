"""Freight, duty and insurance, spread over the goods they arrived with, so
stock value includes the cost of getting the goods there.

Only while the receipt is unposted: once the cost layers are written the goods
may have left, and reposting or a price-difference account would need a general
ledger, which this product deliberately lacks.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Protocol
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._stock_executor_helpers import _executed_quantity
from .models import (
    Document,
    DocumentExtraCost,
    DocumentLine,
    DocumentStatus,
    ExtraCostAllocation,
)

#: The states in which the goods are not yet on the books, so a cost added
#: now still reaches every unit it belongs to.
OPEN_STATES = frozenset(
    {
        DocumentStatus.DRAFT,
        DocumentStatus.PENDING_APPROVAL,
        DocumentStatus.CONFIRMED,
    }
)

_CENT = Decimal('0.01')

#: The unit category a quantity is itself a weight in.
WEIGHT_UOM_CATEGORY = 'Weight'


class AllocatableLine(Protocol):
    """The fields an allocation reads off a line.

    A protocol, not the ORM class, so the arithmetic can be tested on its own.
    """

    id: UUID
    unit_price: Decimal | None
    product_template_id: UUID | None


def _planned_quantity(line: DocumentLine) -> Decimal:
    """The received quantity, or the expected one for a draft's preview."""
    return line.done_quantity or line.expected_quantity


class ExtraCostRefusedError(ServiceRejectionError):
    """The cost cannot be taken; the key says why."""


def _quantise(value: Decimal) -> Decimal:
    return value.quantize(_CENT, rounding=ROUND_HALF_UP)


def _weights(
    lines: Sequence[AllocatableLine],
    method: str,
    weight_by_line: dict[UUID, Decimal],
    quantity_of: Callable[[Any], Decimal],
) -> tuple[dict[UUID, Decimal], str]:
    """``({line_id: weight}, method actually used)``.

    Value or weight allocation with nothing to weigh by (an unpriced delivery, no
    product weights) falls back to quantity, and says so.
    """

    def _by_quantity() -> dict[UUID, Decimal]:
        return {line.id: quantity_of(line) for line in lines}

    if method == ExtraCostAllocation.QUANTITY:
        return _by_quantity(), ExtraCostAllocation.QUANTITY

    if method == ExtraCostAllocation.VALUE:
        weights = {
            line.id: quantity_of(line) * (line.unit_price or Decimal('0'))
            for line in lines
        }
    else:
        weights = {line.id: weight_by_line.get(line.id, Decimal('0')) for line in lines}

    if sum(weights.values(), start=Decimal('0')) <= 0:
        return _by_quantity(), ExtraCostAllocation.QUANTITY
    return weights, method


def allocate(
    amount: Decimal,
    lines: Sequence[AllocatableLine],
    method: str,
    weight_by_line: dict[UUID, Decimal] | None = None,
    quantity_of: Callable[[Any], Decimal] = _executed_quantity,
) -> tuple[dict[UUID, Decimal], str]:
    """Spread one invoice over the lines: ``({line_id: share}, method used)``.

    Shares add up to the amount to the cent; the remainder lands on the last
    line, as in Odoo and ERPNext, so a delivery prices the same there and here.
    """
    weights, used = _weights(lines, method, weight_by_line or {}, quantity_of)
    total_weight = sum(weights.values(), start=Decimal('0'))
    if total_weight <= 0 or not lines:
        return {}, used

    shares = {
        line_id: _quantise(amount * weight / total_weight)
        for line_id, weight in weights.items()
    }
    remainder = amount - sum(shares.values(), start=Decimal('0'))
    if remainder != 0:
        last = lines[-1].id
        shares[last] = shares[last] + remainder
    return shares, used


async def list_async(
    db: AsyncSession, organization_id: UUID, document_id: UUID
) -> list[DocumentExtraCost]:
    rows = await db.scalars(
        select(DocumentExtraCost)
        .where(
            DocumentExtraCost.organization_id == organization_id,
            DocumentExtraCost.document_id == document_id,
        )
        .order_by(DocumentExtraCost.created_at.asc())
    )
    return list(rows.all())


async def log_cost_change_async(
    db: AsyncSession,
    organization_id: UUID,
    doc: Document,
    *,
    user_id: UUID | None,
    snapshot: dict[str, object],
) -> None:
    """One journal row for the receipt's cost change: an update of the receipt."""
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot=snapshot,
    )


def assert_open(doc: Document) -> None:
    """Refuse a cost on a receipt that is already on the books."""
    if doc.status in OPEN_STATES:
        return
    raise ExtraCostRefusedError('extra_cost_document_posted')


def assert_currency(doc: Document, currency: str | None) -> None:
    """The cost is in the document's currency, or names none.

    No conversion at a rate nobody recorded. A document without a currency means
    the organization's, so a cost naming one mismatches it too.
    """
    if currency == doc.currency or currency is None:
        return
    raise ExtraCostRefusedError('extra_cost_currency_mismatch')


async def add_async(
    db: AsyncSession,
    organization_id: UUID,
    doc: Document,
    *,
    kind: str,
    amount: Decimal,
    currency: str | None,
    allocation_method: str,
    note: str | None,
    user_id: UUID | None,
) -> DocumentExtraCost:
    assert_open(doc)
    assert_currency(doc, currency)
    cost = DocumentExtraCost(
        organization_id=organization_id,
        document_id=doc.id,
        kind=kind,
        amount=amount,
        currency=currency,
        allocation_method=allocation_method,
        note=note,
        created_by=user_id,
    )
    db.add(cost)
    await db.flush()
    # Journalled with kind and amount, so the document's total has an author.
    await log_cost_change_async(
        db,
        organization_id,
        doc,
        user_id=user_id,
        snapshot={
            'number': doc.number,
            'cost_added': str(amount),
            'cost_kind': kind,
            'amount': str(amount),
            'currency': currency or doc.currency,
            'allocation_method': allocation_method,
        },
    )
    return cost


async def delete_async(
    db: AsyncSession,
    organization_id: UUID,
    doc: Document,
    cost_id: UUID,
    *,
    user_id: UUID | None = None,
) -> bool:
    assert_open(doc)
    cost = await db.scalar(
        select(DocumentExtraCost).where(
            DocumentExtraCost.id == cost_id,
            DocumentExtraCost.organization_id == organization_id,
            DocumentExtraCost.document_id == doc.id,
        )
    )
    if cost is None:
        return False
    # The row is about to be gone: kind and amount travel in the snapshot.
    await log_cost_change_async(
        db,
        organization_id,
        doc,
        user_id=user_id,
        snapshot={
            'number': doc.number,
            'cost_removed': str(cost.amount),
            'cost_kind': cost.kind,
            'amount': str(cost.amount),
            'currency': cost.currency or doc.currency,
            'allocation_method': cost.allocation_method,
        },
    )
    await db.delete(cost)
    await db.flush()
    return True


async def _weight_by_line_async(
    db: AsyncSession,
    organization_id: UUID,
    lines: Sequence[Any],
    quantity_of: Callable[[Any], Decimal],
) -> dict[UUID, Decimal]:
    """What each line weighs, all in the reference unit of weight.

    A line counted in a unit of weight says it itself. Any other takes its product's
    unit weight, for as many stock units as the line's unit holds; a line that
    neither says is left out.
    """
    categories = await core_api.uoms.list_categories_for_org_async(db, organization_id)
    weight_categories = {c.id for c in categories if c.name == WEIGHT_UOM_CATEGORY}
    units = {
        unit.id: unit
        for unit in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    cards = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        list({ln.product_template_id for ln in lines if ln.product_template_id}),
    )
    weights: dict[UUID, Decimal] = {}
    for line in lines:
        card = cards.get(line.product_template_id)
        stock_unit = units.get(card.uom_id) if card and card.uom_id else None
        unit = units.get(line.uom_id) if line.uom_id else stock_unit
        if unit and unit.category_id in weight_categories:
            weights[line.id] = quantity_of(line) * unit.factor
        elif card and card.weight_value:
            count, _ = core_api.uoms.convert_quantity(
                quantity_of(line), unit, stock_unit
            )
            measure = units.get(card.weight_uom_id) if card.weight_uom_id else None
            weights[line.id] = (
                count
                * Decimal(str(card.weight_value))
                * (measure.factor if measure else Decimal('1'))
            )
    return weights


async def surcharges_async(
    db: AsyncSession, doc: Document, *, planned: bool = False
) -> tuple[dict[UUID, Decimal], list[str]]:
    """``({line_id: total surcharge}, methods that had to fall back)``.

    Each cost is spread by its own method and the shares are summed.
    """
    costs = await list_async(db, doc.organization_id, doc.id)
    if not costs:
        return {}, []

    quantity_of = _planned_quantity if planned else _executed_quantity
    lines = [line for line in doc.lines if quantity_of(line) > 0]
    if not lines:
        return {}, []

    weight_by_line = await _weight_by_line_async(
        db, doc.organization_id, lines, quantity_of
    )
    totals: dict[UUID, Decimal] = {}
    fallbacks: list[str] = []
    for cost in costs:
        shares, used = allocate(
            Decimal(cost.amount),
            lines,
            cost.allocation_method,
            weight_by_line,
            quantity_of,
        )
        if used != cost.allocation_method:
            fallbacks.append(cost.allocation_method)
        for line_id, share in shares.items():
            totals[line_id] = totals.get(line_id, Decimal('0')) + share
    return totals, fallbacks
