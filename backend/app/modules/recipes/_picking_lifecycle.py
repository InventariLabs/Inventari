"""Ends a picking session and puts its stock back: on cancel, on recipe delete and on
a recipe edit.

Starting a session is not a reason: an unfinished one is handed back to be finished,
because ending it would return the ingredients of a cooked meal to the shelf.
"""

from __future__ import annotations

import logging
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError

from ._picking_undo import _restore_consumption, lock_stock_to_restore
from .models import PickingSession, PickingSessionItem

logger = logging.getLogger(__name__)

_TERMINAL_REASONS = {'cancel', 'recipe_delete', 'recipe_edit'}


async def terminate_session(
    db: AsyncSession,
    session: PickingSession,
    reason: Literal['cancel', 'recipe_delete', 'recipe_edit'],
) -> None:
    """Terminate a picking session and restore all the stock it consumed.

    *session* must be attached to *db*, and the caller owns the commit. ``reason`` goes
    into each item's history and the application log, never into the user's note.
    """
    if reason not in _TERMINAL_REASONS:
        raise ServiceRejectionError('picking_terminate_reason_invalid', reason=reason)

    picked_result = await db.execute(
        select(PickingSessionItem).where(
            PickingSessionItem.session_id == session.id,
            PickingSessionItem.status == 'picked',
        )
    )
    picked_items = list(picked_result.scalars().all())

    await lock_stock_to_restore(db, session.organization_id, picked_items)
    for item in picked_items:
        await _restore_consumption(
            db,
            session.organization_id,
            item,
            session.user_id,
            history_changes={
                'reason': 'recipe_picking_cancelled',
                'picking_session_id': str(session.id),
                'ingredient_name': item.ingredient_name,
                'terminated': reason,
            },
        )
        item.status = 'pending'
        item.item_id = None
        item.quantity_consumed = None
        item.picked_items = None
        item.chosen_quantity = None
        item.consumed_cost = None

    # The reason stays out of the session's note: that field holds the cook's own
    # words.
    session.status = 'cancelled'

    logger.info(
        'Terminated picking session %s (reason=%s, restored %d picked items)',
        session.id,
        reason,
        len(picked_items),
    )
