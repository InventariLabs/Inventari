"""Journal entries for acts on a purchase order other than create and confirm.

Each is an UPDATE on the order whose ``before``/``after`` name only what moved,
beside the order's number and, for an act that is not a field change, a word
for what happened.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.public_api import core_api
from app.core.settings_diff import changed_settings_snapshot, journal_config_change

from .models import PurchaseOrder, ReorderRule


def _plain(value: Decimal) -> str:
    """A number without trailing zeros, never in exponent form.

    ``normalize()`` alone turns 10 into ``1E+1``, and the reader prints what
    is stored.
    """
    return format(value.normalize(), 'f')


def _line_state(line: Any, rule_shelves: dict[UUID, str | None]) -> dict[str, Any]:
    """One line with everything an edit can set on it, as data.

    Parts, not a sentence, so the reader words it in their own language: name
    and quantity always, the rest only when the line has it, so a change to any
    one field prints differently. References are written by name (product, unit
    symbol, the reorder rule's shelf), never by id.
    """
    state: dict[str, Any] = {
        'name': line.name,
        'quantity': _plain(line.quantity_ordered),
    }
    if line.unit_price is not None:
        state['unit_price'] = _plain(line.unit_price)
    if line.tax_rate is not None:
        state['tax_rate'] = _plain(line.tax_rate)
    if line.product_template is not None:
        state['product'] = line.product_template.name
    if line.uom is not None:
        state['unit'] = line.uom.symbol
    if line.source_reorder_rule_id is not None:
        state['reorder_rule'] = rule_shelves.get(line.source_reorder_rule_id) or ''
    if line.notes:
        state['notes'] = line.notes
    return state


async def _rule_shelves(
    db: AsyncSession, org_id: UUID, po: PurchaseOrder
) -> dict[UUID, str | None]:
    """The shelf each reorder rule on the order's lines watches, by rule id."""
    rule_ids = {
        line.source_reorder_rule_id
        for line in po.lines
        if line.source_reorder_rule_id is not None
    }
    if not rule_ids:
        return {}
    rules = await db.scalars(
        select(ReorderRule).where(
            ReorderRule.organization_id == org_id, ReorderRule.id.in_(rule_ids)
        )
    )
    return {
        rule.id: rule.storage_location.name if rule.storage_location else None
        for rule in rules
    }


def not_delivered_state(po: PurchaseOrder) -> list[dict[str, str]]:
    """What each line still owes when an order is closed, as data.

    Lines received in full are left out; an entry names the line's order unit
    when it has one.
    """
    missing: list[dict[str, str]] = []
    for line in po.lines:
        remaining = line.quantity_ordered - (line.quantity_received or Decimal('0'))
        if remaining <= 0:
            continue
        name = line.name or (
            line.product_template.name if line.product_template is not None else ''
        )
        entry: dict[str, str] = {'name': name, 'quantity': _plain(remaining)}
        if line.uom is not None and line.uom.symbol:
            entry['unit'] = line.uom.symbol
        missing.append(entry)
    return missing


async def edit_state(
    db: AsyncSession, org_id: UUID, po: PurchaseOrder
) -> dict[str, Any]:
    """What an edit can move, as the journal will print it.

    The supplier's name is read in this transaction and stored, so renaming
    the partner later does not rewrite the entry.
    """
    partner = (
        await core_api.partners.get_async(db, org_id, po.partner_id)
        if po.partner_id
        else None
    )
    shelves = await _rule_shelves(db, org_id, po)
    return {
        'number': po.number,
        'partner_id': po.partner_id,
        'partner_name': partner.name if partner else None,
        'scheduled_date': po.scheduled_date,
        'currency': po.currency,
        'notes': po.notes,
        'lines': [_line_state(line, shelves) for line in po.lines],
    }


async def journal_order_act(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    po: PurchaseOrder,
    *,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    act: dict[str, Any] | None = None,
) -> None:
    """Write one UPDATE entry on *po* for an act in the caller's transaction.

    ``before`` and ``after`` hold the same keys; only those whose value moved
    are written. ``act`` names an act that moves nothing (an e-mail, a stage
    approval) and is written even then. An edit that changed nothing writes no
    entry.
    """
    before = before or {}
    after = after or {}
    # The comparison every journalled configuration write uses: numbers as
    # numbers, empty text as unfilled. No secret lives on an order to mask.
    moved = changed_settings_snapshot(before, after, frozenset())
    if moved is None and not act:
        return
    snapshot: dict[str, Any] = {'number': po.number, **(act or {})}
    if moved is not None:
        snapshot.update(moved)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.PURCHASE_ORDER,
        target_id=po.id,
        snapshot=snapshot,
    )


def pricelist_state(entry: Any) -> dict[str, Any]:
    """A supplier's price as the journal prints it, the unit with its symbol."""
    return {
        'unit_price': entry.unit_price,
        'currency': entry.currency,
        'uom_id': entry.uom_id,
        'uom_symbol': entry.uom.symbol if entry.uom else None,
        'min_quantity': entry.min_quantity,
        'valid_from': entry.valid_from,
        'valid_to': entry.valid_to,
        'notes': entry.notes,
    }


def reorder_state(rule: Any) -> dict[str, Any]:
    """A reorder rule's thresholds and its preferred supplier, by name."""
    return {
        'min_quantity': rule.min_quantity,
        'max_quantity': rule.max_quantity,
        'safety_stock': rule.safety_stock,
        'preferred_partner_id': rule.preferred_partner_id,
        'preferred_partner_name': (
            rule.preferred_partner.name if rule.preferred_partner else None
        ),
        'notes': rule.notes,
    }


async def journal_pricelist_change(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    entry: Any,
    *,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    """Journal a supplier price change; it steers every later order.

    Supplier and product identify the entry, so every entry names both.
    """
    await journal_config_change(
        db,
        org_id,
        user_id,
        module='purchase_orders',
        subject='pricelist',
        keys={
            'unit_price',
            'currency',
            'uom_id',
            'uom_symbol',
            'min_quantity',
            'valid_from',
            'valid_to',
            'notes',
        },
        before=before,
        after=after,
        context={
            'partner_id': entry.partner_id,
            'partner_name': entry.partner.name if entry.partner else None,
            'product_template_id': entry.product_template_id,
            'product_template_name': (
                entry.product_template.name if entry.product_template else None
            ),
        },
    )


async def journal_reorder_rule_change(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    rule: Any,
    *,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    """Journal a reorder rule change; it decides the next replenishment.

    Shelf and product identify the rule, so every entry names both.
    """
    await journal_config_change(
        db,
        org_id,
        user_id,
        module='purchase_orders',
        subject='reorder-rule',
        keys={
            'min_quantity',
            'max_quantity',
            'safety_stock',
            'preferred_partner_id',
            'preferred_partner_name',
            'notes',
        },
        before=before,
        after=after,
        context={
            'location_id': rule.storage_location_id,
            'location_name': rule.storage_location.name
            if rule.storage_location
            else None,
            'product_template_id': rule.product_template_id,
            'product_template_name': (
                rule.product_template.name if rule.product_template else None
            ),
        },
    )
