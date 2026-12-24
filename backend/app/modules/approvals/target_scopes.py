"""Providers that say what a workflow for a target type would hold.

Whether something waits for an approval is the asking module's decision, never
the engine's (``docs/purpose/approvals.md``), so the module that owns the gate
registers a provider at import time. Without one the workflow list shows no
scope rather than guessing.
"""

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from .exceptions import ApprovalScopeChangedError, ApprovalScopeRequiredError
from .schemas import WorkflowScope

TargetScopeProvider = Callable[[AsyncSession, UUID], Awaitable[WorkflowScope]]

_PROVIDERS: dict[str, TargetScopeProvider] = {}


def register_target_scope_provider(
    target_type: str, provider: TargetScopeProvider
) -> None:
    """Claim the scope question for one target type, replacing any earlier provider."""
    _PROVIDERS[target_type] = provider


def fixed_target_scope(scope: WorkflowScope) -> TargetScopeProvider:
    """A provider for a target type whose rule no setting changes.

    Equipment checkouts, for one: an active workflow holds every checkout.
    """

    async def _provider(*_: object) -> WorkflowScope:
        return scope

    return _provider


async def describe_scope_async(
    db: AsyncSession, org_id: UUID, target_type: str
) -> WorkflowScope | None:
    """What a workflow for ``target_type`` holds, or ``None`` when nobody says."""
    provider = _PROVIDERS.get(target_type)
    if provider is None:
        return None
    return await provider(db, org_id)


async def ensure_scope_unchanged_async(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    expected: WorkflowScope | None,
) -> None:
    """Refuse when what a workflow would hold is not what the reader was shown.

    Compared as values, so ``"100.00"`` matches ``Decimal('100')``. A missing
    ``expected`` is refused too, unless the target type has no scope to show.
    """
    current = await describe_scope_async(db, org_id, target_type)
    if current is None:
        return
    if expected is None:
        raise ApprovalScopeRequiredError.translated('approval_scope_required')
    if current != expected:
        raise ApprovalScopeChangedError.translated('approval_scope_changed')
