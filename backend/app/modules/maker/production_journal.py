"""How a run is written down: its journal entries, and its quantities in words."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ProductTemplateDTO,
    UserContextDTO,
)
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import get_unit_label, stated_quantity

from .models import ProductionOrder


async def journal_opened(
    db: AsyncSession,
    order: ProductionOrder,
    user: UserContextDTO,
    copied_from: str | None = None,
) -> None:
    """Journal the opening, so a draft never fulfilled reads as "planned, then
    dropped". A copy names the order it was copied from."""
    output = await core_api.product_templates.get_async(
        db, order.organization_id, order.output_template_id
    )
    snapshot: dict[str, object] = {
        'name': order.number,
        'status': 'DRAFT',
        'output': output.name if output else None,
        'planned_qty': str(stored_qty(order.planned_qty)),
        **await quantity_unit(db, order.organization_id, output),
    }
    if copied_from is not None:
        snapshot['copied_from'] = copied_from
    await core_api.audit_log.log_action_async(
        db,
        organization_id=order.organization_id,
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot=snapshot,
    )


async def journal_closed(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    old_status: str,
    actual_qty: Decimal,
    total_cost: Decimal,
) -> None:
    """Journal the run itself; the QUANTITY_CHANGE rows the item bridge writes
    are its consequences and do not say why the stock moved."""
    output = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    org = await core_api.organizations.get_async(db, organization_id)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': old_status,
            'new_status': 'COMPLETED',
            'output': output.name if output else None,
            'quantity': stored_qty(actual_qty),
            **await quantity_unit(db, organization_id, output),
            'total_cost': quantise(total_cost, 2),
            'currency': org.currency if org else None,
        },
    )


async def stated_with_unit(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder, qty: Decimal
) -> str:
    """*qty* as a refusal says it: in the reader's number format, with the
    output product's unit, so "7" is never a bare number."""
    template = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    symbol = await unit_symbol(db, organization_id, template)
    stated = stated_quantity(stored_qty(qty))
    return f'{stated} {get_unit_label(symbol)}' if symbol else stated


async def unit_symbol(
    db: AsyncSession, organization_id: UUID, template: ProductTemplateDTO | None
) -> str | None:
    """The symbol of the unit *template* is kept in, when it names one."""
    if template is None or template.uom_id is None:
        return None
    uom = await core_api.uoms.get_async(db, template.uom_id, organization_id)
    return uom.symbol if uom else None


async def quantity_unit(
    db: AsyncSession, organization_id: UUID, output: ProductTemplateDTO | None
) -> dict[str, str]:
    """``quantity_unit`` for an entry that journals a run's quantity."""
    symbol = await unit_symbol(db, organization_id, output)
    return {'quantity_unit': symbol} if symbol else {}


def stored_qty(qty: Decimal) -> Decimal:
    """A quantity as the column keeps it (``Numeric(12, 3)``), so the journal
    records the digits the database holds, not the ones a form posted."""
    return quantise(qty, 3)
