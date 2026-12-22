"""What a history row or a cost layer says left stock: a use or a disposal.

A use and a disposal are their own history actions, and their cost layers carry
the same word as their reason. A deleted record says it through the reason it
was deleted with (``DELETION_REASON_ACTIONS``), on the ``DELETED`` history row;
its cost layer carries no reason. Reports read both here, so a record counts the
same whichever way it left, every deletion on file included, and nothing in the
history is rewritten. A deletion that was taken back counts as nothing.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, case, exists, func, or_, select
from sqlalchemy.orm import aliased

from app.models.item_history import (
    DAMAGE_REASON,
    DELETION_REASON_ACTIONS,
    ItemAction,
    ItemHistory,
)
from app.models.stock_valuation_layer import StockValuationLayer

#: A deletion posts its cost layer and then writes its history row, in one
#: transaction: the layer is never older than this beside the row.
_WRITTEN_WITHIN = timedelta(minutes=1)


def scrap_disposal(history: Any = ItemHistory) -> ColumnElement[bool]:
    """True for the quantity changes a write-off document posted.

    A scrap takes goods off a shelf through the items door, which writes
    ``QUANTITY_CHANGED`` with ``reason`` ``document_execution`` — the same
    shape a receipt and an issue write. The document type is what tells the
    three apart. A correction of a write-off is the same movement the other
    way: less scrapped puts goods back, more scraps them, and both are read
    as a signed disposal by :func:`outflow_quantity`.
    """
    changes = history.changes
    return and_(
        history.action == ItemAction.QUANTITY_CHANGED.value,
        changes['reason'].as_string() == 'document_execution',
        or_(
            changes['document_type'].as_string() == 'SCRAP',
            and_(
                changes['document_type'].as_string() == 'CORRECTION',
                changes['corrects_document_type'].as_string() == 'SCRAP',
            ),
        ),
    )


def deletion_reasons_for(actions: tuple[str, ...]) -> tuple[str, ...]:
    """The deletion reasons that mean one of *actions*.

    Damage is a disposal only for a reader that names it: asking for the
    generic disposals alone leaves a damaged deletion out, as it leaves out
    a damaged layer.
    """
    return tuple(
        reason
        for reason, action in DELETION_REASON_ACTIONS.items()
        if action in actions and (reason != DAMAGE_REASON or DAMAGE_REASON in actions)
    )


def outflow_action() -> ColumnElement[str]:
    """What a history row counts as: its own action, or its deletion reason's."""
    reason = ItemHistory.changes['reason'].as_string()
    return case(
        (
            ItemHistory.action == ItemAction.DELETED.value,
            case(DELETION_REASON_ACTIONS, value=reason),
        ),
        (scrap_disposal(), ItemAction.DISPOSED.value),
        else_=ItemHistory.action,
    )


def outflow_quantity() -> ColumnElement[float]:
    """How much left: ``qty`` on a use or a disposal, the whole record's
    quantity on a deletion, and the signed change a write-off document made."""
    return case(
        (
            ItemHistory.action == ItemAction.DELETED.value,
            ItemHistory.changes['old_quantity'].as_float(),
        ),
        (
            scrap_disposal(),
            func.coalesce(ItemHistory.changes['old'].as_float(), 0)
            - func.coalesce(ItemHistory.changes['new'].as_float(), 0),
        ),
        else_=ItemHistory.changes['qty'].as_float(),
    )


def left_as(
    actions: tuple[str, ...], history: Any = ItemHistory
) -> ColumnElement[bool]:
    """True for the history rows that count as one of *actions*.

    A deletion counts when its reason means one of them, the record still held
    something, and nobody restored it since. A row that does not say how much
    it held counts as an event.
    """
    later = aliased(ItemHistory)
    counted = and_(
        # Said as one list so the organization's action index serves it.
        history.action.in_((*actions, ItemAction.DELETED.value)),
        or_(
            history.action != ItemAction.DELETED.value,
            and_(
                history.changes['reason']
                .as_string()
                .in_(deletion_reasons_for(actions)),
                func.coalesce(history.changes['old_quantity'].as_float(), 1) > 0,
                ~exists()
                .where(
                    later.item_id == history.item_id,
                    later.action == ItemAction.RESTORED.value,
                    later.created_at >= history.created_at,
                )
                .correlate(history),
            ),
        ),
    )
    if ItemAction.DISPOSED.value not in actions:
        return counted
    # A write-off is a disposal whatever row it wrote; a correction of one is
    # the same disposal signed the other way, so a full undo nets to nothing.
    return or_(counted, scrap_disposal(history))


def _deletion_layers(organization_id: UUID, actions: tuple[str, ...]) -> Select[Any]:
    """The cost layers posted by the deletions that count as *actions*: for
    each, the last outgoing layer without a reason that the record got just
    before its row."""
    history = aliased(ItemHistory)
    layer = aliased(StockValuationLayer)
    return (
        select(layer.id)
        .join(
            history,
            and_(
                history.item_id == layer.item_id,
                layer.created_at <= history.created_at,
                layer.created_at >= history.created_at - _WRITTEN_WITHIN,
            ),
        )
        .where(
            history.organization_id == organization_id,
            history.action == ItemAction.DELETED.value,
            layer.organization_id == organization_id,
            layer.direction == 'OUT',
            layer.reason.is_(None),
            left_as(actions, history),
        )
        .distinct(history.id)
        .order_by(history.id, layer.created_at.desc())
    )


def layer_left_as(
    organization_id: UUID, actions: tuple[str, ...]
) -> ColumnElement[bool]:
    """True for the outgoing cost layers that count as one of *actions*."""
    return or_(
        StockValuationLayer.reason.in_(actions),
        and_(
            StockValuationLayer.reason.is_(None),
            StockValuationLayer.id.in_(_deletion_layers(organization_id, actions)),
        ),
    )
