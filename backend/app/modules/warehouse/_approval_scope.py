"""What an active document workflow holds, told in advance.

The approvals screen asks before a workflow is switched on and shows it while
on. It must match the approvals module's gate (``document_sign_off``): a profile
naming nothing holds every confirmed document; a type list or threshold filters.
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from .approval_service import required_types
from .document_profile_service import get_profile, resolve_document_currency

if TYPE_CHECKING:
    from app.modules.approvals.approvals_api import WorkflowScope


async def describe_document_approval_scope(
    db: AsyncSession, org_id: UUID
) -> WorkflowScope:
    """What a document workflow holds under this organization's profile.

    Read-only: with no profile row the default's answer is given (it names
    nothing), and the row is not created.
    """
    # Asked only by the approvals module, so it is there to import from.
    from app.modules.approvals.approvals_api import (
        WorkflowScope,
        WorkflowScopeCondition,
    )

    profile = await get_profile(db, org_id)
    if profile is None:
        return WorkflowScope(holds='all')

    types = required_types(profile)
    threshold = profile.approval_threshold
    if not types and threshold is None:
        return WorkflowScope(holds='all')

    conditions: list[WorkflowScopeCondition] = []
    settings: list[str] = []
    if types:
        conditions.append(
            WorkflowScopeCondition(kind='document_types', document_types=types)
        )
        settings.append('approval_required_for_types')
    if threshold is not None:
        threshold_currency = await resolve_document_currency(db, org_id, profile)
        # The gate holds an unpriced document too, so the sentence says so.
        conditions.append(
            WorkflowScopeCondition(
                kind='value_above',
                amount=threshold,
                currency=threshold_currency,
                unpriced_included=True,
            )
        )
        # With no exchange rates a document priced in another currency is always
        # held, as under the purchase-order settings.
        if threshold_currency is not None:
            conditions.append(
                WorkflowScopeCondition(
                    kind='foreign_currency', currency=threshold_currency
                )
            )
        settings.append('approval_threshold')
    return WorkflowScope(
        holds='some', conditions=conditions, required_by_settings=settings
    )
