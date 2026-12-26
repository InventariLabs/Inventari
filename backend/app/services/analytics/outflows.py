"""What a history row or a cost layer says left stock: a use or a disposal.

A use and a disposal are history actions, and their cost layers carry the same
word as their reason. A deletion says it through its reason on the ``DELETED``
row (``DELETION_REASON_ACTIONS``); its layer carries no reason. Reports read
both here, so a record counts the same whichever way it left, and a deletion
taken back counts as nothing.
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
    """True for the quantity changes a write-off (scrap) document posted.

    They have the same shape as a receipt's or an issue's, so the document type
    tells them apart. A correction of a write-off counts too; both are read as a
    signed disposal by :func:`outflow_quantity`.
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

    Damage is included only when *actions* names it: the generic disposals leave
    a damaged deletion out, as they leave out a damaged layer.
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
    something (a row not saying how much counts), and nobody restored it since.
    """
    later = aliased(ItemHistory)
    counted = and_(
        # One list so the organization's action index serves it.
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
    # A correction of a write-off is signed the other way, so a full undo nets
    # to nothing.
    return or_(counted, scrap_disposal(history))


def _deletion_layers(organization_id: UUID, actions: tuple[str, ...]) -> Select[Any]:
    """The cost layers of the deletions that count as *actions*: for each, the
    record's last outgoing layer without a reason just before its row."""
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
