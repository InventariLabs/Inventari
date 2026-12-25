"""An assistant prepares; a person changes the stock.

Every door that states a quantity, moves goods or closes a document ends in one
of a few writers, and those writers ask here. So a door added later refuses an
assistant without having heard of one. Nothing plugs into this: a module that
could let an assistant through would make the rule no rule.
"""

from __future__ import annotations

from app.core.audit_actor import assistant_is_acting
from app.core.exceptions import ForbiddenRejectionError


def refuse_stock_change_by_assistant() -> None:
    """Refuse the stock change in hand when an assistant's key asked for it."""
    if assistant_is_acting():
        raise ForbiddenRejectionError('assistant_cannot_change_stock')
