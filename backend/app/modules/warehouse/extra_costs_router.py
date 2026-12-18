"""Freight, duty and insurance on a receipt — CRUD and a preview of the effect.

The preview is the point of the screen: a person has to see that the unit
cost becomes 12.00 instead of 10.00 *before* they post, because after that
the answer is a refusal.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import catalogue_refusal
from app.core.modules import require_module
from app.core.public_api import core_api

from . import cost_variance_service as variances_svc
from . import document_types as dt
from . import extra_costs_service as svc
from ._document_workflow_crud import _get_doc_for_update
from .extra_costs_service import _planned_quantity
from .schemas import (
    CostVarianceCreate,
    CostVarianceOut,
    ExtraCostCreate,
    ExtraCostLinePreview,
    ExtraCostOut,
    ExtraCostsView,
)

if TYPE_CHECKING:
    from .models import Document

router = APIRouter(dependencies=[Depends(require_module('warehouse'))])


async def _view(db: AsyncSession, doc: Document) -> ExtraCostsView:
    costs = await svc.list_async(db, doc.organization_id, doc.id)
    surcharges, fell_back = await svc.surcharges_async(db, doc, planned=True)
    variances = await variances_svc.list_for_document_async(
        db, doc.organization_id, doc.id
    )

    lines = []
    for line in doc.lines:
        quantity = _planned_quantity(line)
        if quantity <= 0:
            continue
        surcharge = surcharges.get(line.id, Decimal('0'))
        unit_after: Decimal | None = None
        if quantity > 0 and (line.unit_price is not None or surcharge):
            unit_after = (line.unit_price or Decimal('0')) + surcharge / quantity
        lines.append(
            ExtraCostLinePreview(
                line_id=line.id,
                product_name=line.name,
                quantity=quantity,
                uom_id=line.uom_id,
                uom_symbol=line.uom.symbol if line.uom else None,
                unit_price=line.unit_price,
                surcharge=surcharge,
                unit_cost_after=unit_after,
            )
        )

    return ExtraCostsView(
        costs=[
            ExtraCostOut.model_validate(cost, from_attributes=True) for cost in costs
        ],
        total=sum((Decimal(cost.amount) for cost in costs), start=Decimal('0')),
        currency=doc.currency,
        editable=doc.status in svc.OPEN_STATES,
        fell_back=fell_back,
        lines=lines,
        variances=[
            CostVarianceOut.model_validate(item, from_attributes=True).model_copy(
                update={'currency': item.currency or doc.currency}
            )
            for item in variances
        ],
        variance_total=sum(
            (Decimal(item.amount) for item in variances), start=Decimal('0')
        ),
    )


@router.get('/{doc_id}/extra-costs', response_model=ExtraCostsView)
async def list_extra_costs(
    doc_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ExtraCostsView:
    """The costs on this receipt, and what they do to each line."""
    doc = await _get_doc_for_update(db, org_id, doc_id)
    return await _view(db, doc)


@router.post(
    '/{doc_id}/extra-costs',
    response_model=ExtraCostsView,
    status_code=status.HTTP_201_CREATED,
)
async def add_extra_cost(
    doc_id: UUID,
    data: ExtraCostCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
    _: None = require_permission('warehouse:manage'),
) -> ExtraCostsView:
    """Add a cost to an unposted receipt."""
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if not dt.is_receipt(doc.type):
        raise catalogue_refusal('extra_cost_not_a_receipt')
    # A refusal of the service (``ExtraCostRefusedError``) is keyed; the
    # global handler answers it with its code.
    await svc.add_async(
        db,
        org_id,
        doc,
        kind=data.kind.value,
        amount=data.amount,
        currency=data.currency,
        allocation_method=data.allocation_method.value,
        note=data.note,
        user_id=current_user.id,
    )
    await db.commit()
    doc = await _get_doc_for_update(db, org_id, doc_id)
    return await _view(db, doc)


@router.delete('/{doc_id}/extra-costs/{cost_id}', response_model=ExtraCostsView)
async def delete_extra_cost(
    doc_id: UUID,
    cost_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
    _: None = require_permission('warehouse:manage'),
) -> ExtraCostsView:
    """Take a cost off an unposted receipt."""
    doc = await _get_doc_for_update(db, org_id, doc_id)
    await svc.delete_async(db, org_id, doc, cost_id, user_id=current_user.id)
    await db.commit()
    doc = await _get_doc_for_update(db, org_id, doc_id)
    return await _view(db, doc)


@router.post(
    '/{doc_id}/cost-variances',
    response_model=ExtraCostsView,
    status_code=status.HTTP_201_CREATED,
)
async def add_cost_variance(
    doc_id: UUID,
    data: CostVarianceCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
    _: None = require_permission('warehouse:manage'),
) -> ExtraCostsView:
    """Record a delivery cost that reached no product.

    The choice a posted receipt gives instead of the refusal: the amount is
    kept with its reason and reported, and the stock value does not move.
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if not dt.is_receipt(doc.type):
        raise catalogue_refusal('extra_cost_not_a_receipt')
    await variances_svc.add_async(
        db,
        org_id,
        doc,
        kind=data.kind.value,
        amount=data.amount,
        currency=data.currency,
        reason=data.reason,
        occurred_on=data.occurred_on
        or await core_api.organizations.today_async(db, org_id),
        user_id=current_user.id,
    )
    await db.commit()
    doc = await _get_doc_for_update(db, org_id, doc_id)
    return await _view(db, doc)


@router.delete('/{doc_id}/cost-variances/{variance_id}', response_model=ExtraCostsView)
async def delete_cost_variance(
    doc_id: UUID,
    variance_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
    _: None = require_permission('warehouse:manage'),
) -> ExtraCostsView:
    """Remove a recorded variance."""
    doc = await _get_doc_for_update(db, org_id, doc_id)
    await variances_svc.delete_async(
        db, org_id, doc, variance_id, user_id=current_user.id
    )
    await db.commit()
    doc = await _get_doc_for_update(db, org_id, doc_id)
    return await _view(db, doc)
