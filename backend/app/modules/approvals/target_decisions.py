"""Listeners that hear how a request about their target was settled.

The engine never touches another module's tables, so the module that owns the
target registers a listener for its type at import time and moves the target
itself. Without one a decision changes only the request.

The listener runs inside the deciding transaction, so what it writes commits or
rolls back with the decision. It must not commit.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True)
class TargetDecision:
    """How one request about one target ended."""

    organization_id: UUID
    target_type: str
    target_id: UUID
    request_id: UUID
    # The request's new status: APPROVED, REJECTED or CANCELLED.
    outcome: str
    requester_id: UUID
    # Who decided, when known; the target's own journal names them as the actor.
    decided_by: UUID | None = None
    # What the decider wrote, when they wrote anything.
    notes: str | None = None
    # CANCELLED because the workflow was switched off: the target goes on as if
    # no approval had been asked. A withdrawal never means that.
    released: bool = False


class TargetDecisionRefusedError(Exception):
    """Raised by a listener whose follow-up is what the decision promised.

    An approval granted to post a document means nothing if the posting fails.
    Wrapped in this exception, the failure refuses the decision: the original
    error reaches the person deciding, and the whole transaction rolls back.
    """

    def __init__(self, cause: Exception) -> None:
        super().__init__(str(cause))
        self.cause = cause


TargetDecisionListener = Callable[[AsyncSession, TargetDecision], Awaitable[None]]

_LISTENERS: dict[str, TargetDecisionListener] = {}


def register_target_decision_listener(
    target_type: str, listener: TargetDecisionListener
) -> None:
    """Claim the decisions on one target type, replacing any earlier listener."""
    _LISTENERS[target_type] = listener


async def notify_target_decided(db: AsyncSession, decision: TargetDecision) -> None:
    """Tell the owner of the target how the request about it ended.

    A listener that fails does not undo the decision, unless it raises
    ``TargetDecisionRefusedError``.
    """
    listener = _LISTENERS.get(decision.target_type)
    if listener is None:
        return
    try:
        await listener(db, decision)
    except TargetDecisionRefusedError as refusal:
        # Not ``from refusal``: its ``__cause__`` is already this cause, and a
        # cycle would hang any walk down the chain (the retry middleware's
        # SQLSTATE lookup).
        raise refusal.cause from None
    except Exception as exc:  # noqa: BLE001 — a decision is never lost over a follow-up
        logger.warning(
            '[Approvals] %s listener failed for %s (%s): %s',
            decision.target_type,
            decision.target_id,
            decision.outcome,
            exc,
        )
