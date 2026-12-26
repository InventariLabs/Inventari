"""Pointing a record at the product card it belongs to.

The ledger is keyed by product, so a record without a card has to be bound
before it can land in it. Quantity, identity and unit stay the record's own,
with two exceptions: a record that names no unit takes its card's, and one
kept in a different unit is restated into the card's once somebody confirmed
the difference, as on create. Unconfirmed, the unit gate refuses it, so the
ledger, which counts in the card's unit, never reads a record against itself.

The binding leaves an item-history row and an organization-journal entry
naming the card.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.item import Item
from app.models.item_history import CARD_UNITS_PER_PREVIOUS_UNIT, ItemAction
from app.models.uom import Uom
from app.services._product_template_reads import get_template_for_org_async
from app.services.audit_service import audit_value, log_action_async

from ._stock_quant import apply_quantity_change_async
from ._unit_choice import (
    keep_in_card_unit_async,
    log_unit_chosen_over_template_async,
    refuse_unconfirmed_unit_difference_async,
)
from .history import log_history_async


async def _restate_record_into_card_unit_async(
    db: AsyncSession,
    item: Item,
    template: Any,
    *,
    confirmed: bool,
) -> dict[str, Any] | None:
    """Restate a confirmed unit difference into the card's unit, in place.

    Quantity and unit price are converted the way create restates an entry.
    Returns the numbers as they now stand, with the previous unit and the
    conversion factor, or None when there was no confirmed difference. A
    difference that cannot be converted is refused before anything is written.
    """
    if (
        not confirmed
        or template.uom_id is None
        or item.uom_id is None
        or item.uom_id == template.uom_id
    ):
        return None
    restated: dict[str, Any] = {
        'previous_uom_id': item.uom_id,
        'quantity': item.quantity,
        'purchase_price': item.purchase_price,
        'uom_id': item.uom_id,
    }
    restated['factor'] = await keep_in_card_unit_async(
        db, restated, template, product_name=item.name
    )
    await apply_quantity_change_async(
        db,
        item,
        restated['quantity'],
        old_quantity=item.quantity,
        post_the_change=False,
    )
    item.purchase_price = restated['purchase_price']
    item.uom_id = restated['uom_id']
    return restated


async def bind_item_to_template_async(
    db: AsyncSession,
    item: Item,
    organization_id: UUID,
    template_id: UUID,
    *,
    user_id: UUID | None = None,
    source_document_id: UUID | None = None,
    unit_confirmed_over_template: bool = False,
) -> None:
    """Point *item* at the card *template_id*, with the paper that says so.

    The link, the record's history and the organization's journal are written
    in the caller's open transaction.

    A unit difference is refused unless *unit_confirmed_over_template*, which
    restates the record into the card's unit before the opening balance, the
    delivery or the ledger conversions read it.
    """
    template = await get_template_for_org_async(db, organization_id, template_id)
    if template is None:
        raise ServiceRejectionError('product_template_not_found')
    if item.template_id == template.id:
        return

    # The card's unit is the reference (AGENTS.md §4).
    entered_quantity = item.quantity
    previous_uom_id = item.uom_id
    await refuse_unconfirmed_unit_difference_async(
        db,
        template_uom_id=template.uom_id,
        chosen_uom_id=item.uom_id,
        product_name=item.name,
        confirmed=unit_confirmed_over_template,
    )

    previous_template_id = item.template_id
    previous_name: str | None = None
    if previous_template_id is not None:
        previous = await get_template_for_org_async(
            db, organization_id, previous_template_id
        )
        previous_name = previous.name if previous is not None else None

    old: dict[str, object] = {'template_id': audit_value(previous_template_id)}
    new: dict[str, object] = {'template_id': audit_value(template.id)}
    before: dict[str, object] = {'template_id': previous_name}
    after: dict[str, object] = {'template_id': template.name}
    fields = ['template_id']
    # The record joins the card's group on its shelf, whose anchor its foreign
    # key names; the lock creates the anchor and holds both groups.
    from app.services._stock_quant_ops import lock_stock_async

    keys = [(template.id, item.storage_location_id)]
    if previous_template_id is not None:
        keys.append((previous_template_id, item.storage_location_id))
    await lock_stock_async(db, organization_id, keys=keys)
    restated = await _restate_record_into_card_unit_async(
        db, item, template, confirmed=unit_confirmed_over_template
    )
    item.template_id = template.id
    if item.uom_id is None and template.uom_id is not None:
        unit = await db.get(Uom, template.uom_id)
        old['uom_id'] = None
        new['uom_id'] = audit_value(template.uom_id)
        before['uom_id'] = None
        after['uom_id'] = unit.symbol if unit is not None else None
        fields.append('uom_id')
        item.uom_id = template.uom_id
    if restated is not None:
        # The row names the old unit and the new one, so the history does not
        # read as a silent relabel.
        previous_uom = await db.get(Uom, previous_uom_id)
        unit = await db.get(Uom, template.uom_id)
        old['uom_id'] = audit_value(previous_uom_id)
        new['uom_id'] = audit_value(template.uom_id)
        before['uom_id'] = previous_uom.symbol if previous_uom else None
        after['uom_id'] = unit.symbol if unit else None
        fields.append('uom_id')
    await db.flush()

    changes: dict[str, object] = {'old': old, 'new': new}
    if restated is not None:
        changes[CARD_UNITS_PER_PREVIOUS_UNIT] = str(restated['factor'])
    await log_history_async(
        db,
        item,
        ItemAction.UPDATED,
        changes,
        user_id=user_id,
        source_document_id=source_document_id,
    )
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        snapshot={
            'name': item.name,
            'before': before,
            'after': after,
            'fields': fields,
        },
    )
    if restated is not None:
        # As create does: what was held, in what unit, and what is kept now.
        await log_unit_chosen_over_template_async(
            db,
            item,
            ItemAction.UPDATED,
            template_uom_id=template.uom_id,
            chosen_uom_id=previous_uom_id,
            entered_quantity=entered_quantity,
            user_id=user_id,
        )
