from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO

from . import services
from ._services_requirement import first_stage_verdict_async
from .approvals_dtos import (
    ApprovalRequestDTO,
    ApprovalWorkflowDTO,
    FirstStageVerdictDTO,
)
from .exceptions import ApprovalError, ApprovalRequiredError
from .schemas import WorkflowScope, WorkflowScopeCondition
from .target_decisions import (
    TargetDecision,
    TargetDecisionListener,
    TargetDecisionRefusedError,
    register_target_decision_listener,
)
from .target_scopes import (
    TargetScopeProvider,
    fixed_target_scope,
    register_target_scope_provider,
)
from .target_summaries import (
    TargetLinesProvider,
    TargetSearchProvider,
    TargetSummaryProvider,
    register_target_lines_provider,
    register_target_search_provider,
    register_target_summary_provider,
)


class ApprovalsAPI:
    @staticmethod
    def register_target_summary_provider(
        target_type: str, provider: TargetSummaryProvider
    ) -> None:
        """Describe your own target type in the approvals queue.

        Call it at import time: ``on_startup`` runs per organisation and would
        miss service-side calls. The provider takes ``(db, org_id, target_ids)``
        and maps ids to Pydantic summaries, omitting those it does not recognise.
        Without one the queue shows the bare identifier.
        """
        register_target_summary_provider(target_type, provider)

    @staticmethod
    def register_target_lines_provider(
        target_type: str, provider: TargetLinesProvider
    ) -> None:
        """Show an approver the lines of your target beside the decision.

        Call it at import time. The provider takes ``(db, org_id, target_id)``
        and returns, in your own order, mappings with ``name``, ``quantity``,
        ``uom_symbol`` and ``unit_price`` (the last two may be ``None``).
        Without one the request shows its summary alone.
        """
        register_target_lines_provider(target_type, provider)

    @staticmethod
    def register_target_search_provider(
        target_type: str, provider: TargetSearchProvider
    ) -> None:
        """Let the approvals queue's search find your target by its name.

        Call it at import time. The provider takes ``(db, org_id, text)`` and
        returns the ids of the targets whose card shows that text. Without one
        the search matches your requests by their identifier only.
        """
        register_target_search_provider(target_type, provider)

    @staticmethod
    def register_target_decision_listener(
        target_type: str, listener: TargetDecisionListener
    ) -> None:
        """Hear how the requests about your own target type ended.

        Call it at import time. The listener takes ``(db, TargetDecision)``, runs
        inside the deciding transaction and must not commit. Without one a
        decision changes only the request, so a parked target stays parked.
        """
        register_target_decision_listener(target_type, listener)

    @staticmethod
    def register_target_scope_provider(
        target_type: str, provider: TargetScopeProvider
    ) -> None:
        """Say what a workflow for your own target type would hold.

        Call it at import time. The provider takes ``(db, org_id)`` and must give
        the same answer as your approval gate: the workflow screen shows it to an
        administrator before they switch a workflow on. Without one the screen
        says nothing about scope.
        """
        register_target_scope_provider(target_type, provider)

    @staticmethod
    def fixed_target_scope(scope: WorkflowScope) -> TargetScopeProvider:
        """A scope provider for a target type whose rule no setting changes."""
        return fixed_target_scope(scope)

    @staticmethod
    async def get_active_workflow(
        db: AsyncSession, org_id: UUID, target_type: str
    ) -> ApprovalWorkflowDTO | None:
        result = await services.get_active_workflow(db, org_id, target_type)
        if result is None:
            return None
        return ApprovalWorkflowDTO.model_validate(result)

    @staticmethod
    async def first_stage_verdict(
        db: AsyncSession, org_id: UUID, target_type: str, requester_id: UUID
    ) -> FirstStageVerdictDTO | None:
        """Whether a request raised now could be decided at every stage.

        For a screen to say before the click. Names the first stage nobody can
        decide. ``None`` when no request would be raised: no active workflow, or
        one that does not hold this requester.
        """
        verdict = await first_stage_verdict_async(db, org_id, target_type, requester_id)
        if verdict is None:
            return None
        return FirstStageVerdictDTO(
            solvable=verdict.solvable,
            undecidable_reason=verdict.undecidable_reason,
            stage_label=verdict.stage_label,
        )

    @staticmethod
    async def requester_exempt(
        db: AsyncSession, org_id: UUID, target_type: str, requester_id: UUID | None
    ) -> bool:
        """Whether the active workflow for this target type leaves the person out.

        Every module's approval rule asks this first: somebody the workflow does
        not hold needs no approval, whatever the module's settings say. ``False``
        with no active workflow, and for an unknown requester.
        """
        return await services.requester_exempt_async(
            db, org_id, target_type, requester_id
        )

    @staticmethod
    async def documents_needing_approval_async(
        db: AsyncSession,
        org_id: UUID,
        documents: Sequence[tuple[UUID, UUID | None]],
    ) -> set[UUID]:
        """Which documents lack an approval they need, so a list offers no start.

        ``documents`` pairs each document id with whoever submitted it (for a
        confirmed document, its confirmer). The rule is the one the confirmation
        and the posting apply, and an approval in force satisfies it.
        """
        from .document_gate import (
            documents_needing_approval_async as _documents_needing_approval,
        )

        required = await _documents_needing_approval(db, org_id, documents)
        return required - await services.approved_targets_async(
            db, org_id, 'document', required
        )

    @staticmethod
    async def create_workflow(
        db: AsyncSession,
        org_id: UUID,
        target_type: str,
        name: str,
        stages: list[dict[str, Any]],
        is_active: bool = False,
        requester_scope: dict[str, Any] | None = None,
        created_by: UUID | None = None,
    ) -> ApprovalWorkflowDTO:
        """Save a workflow, switched off by default, or rewrite the existing one.

        It holds nothing until somebody who knows what it will hold switches it
        on. ``requester_scope`` is whose submissions it holds; ``None`` means
        everyone on a new workflow and no change on an existing one.
        """
        result = await services.create_workflow(
            db,
            org_id,
            target_type,
            name,
            stages,
            is_active,
            requester_scope,
            created_by=created_by,
        )
        return ApprovalWorkflowDTO.model_validate(result)

    @staticmethod
    async def update_workflow(
        db: AsyncSession,
        org_id: UUID,
        workflow_id: UUID,
        name: str | None = None,
        stages: list[dict[str, Any]] | None = None,
        is_active: bool | None = None,
        released_by: UUID | None = None,
        requester_scope: dict[str, Any] | None = None,
    ) -> ApprovalWorkflowDTO:
        result = await services.update_workflow(
            db,
            org_id,
            workflow_id,
            name,
            stages,
            is_active,
            released_by,
            requester_scope=requester_scope,
        )
        return ApprovalWorkflowDTO.model_validate(result)

    @staticmethod
    async def delete_workflow(
        db: AsyncSession,
        org_id: UUID,
        workflow_id: UUID,
        released_by: UUID | None = None,
    ) -> dict[str, Any]:
        """Delete a workflow, or archive it when requests were raised under it.

        Returns ``{'archived': bool, 'requests_kept': int}``.
        """
        return await services.delete_workflow(db, org_id, workflow_id, released_by)

    @staticmethod
    async def request_approval(
        db: AsyncSession,
        org_id: UUID,
        target_type: str,
        target_id: UUID,
        created_by: UUID,
        meta_data: dict[str, Any] | None = None,
    ) -> ApprovalRequestDTO:
        result = await services.request_approval(
            db, org_id, target_type, target_id, created_by, meta_data
        )
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def approve_stage(
        db: AsyncSession,
        org_id: UUID,
        request_id: UUID,
        approver_id: UUID,
        notes: str | None = None,
    ) -> ApprovalRequestDTO:
        result = await services.approve_stage(
            db, org_id, request_id, approver_id, notes
        )
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def reject_request(
        db: AsyncSession,
        org_id: UUID,
        request_id: UUID,
        approver_id: UUID,
        notes: str | None = None,
    ) -> ApprovalRequestDTO:
        result = await services.reject_request(
            db, org_id, request_id, approver_id, notes
        )
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def cancel_request(
        db: AsyncSession,
        org_id: UUID,
        request_id: UUID,
        cancelled_by: UUID,
        *,
        cascade: bool = False,
    ) -> ApprovalRequestDTO:
        """Withdraw an open request.

        Pass ``cascade=True`` when the target itself is being cancelled or
        deleted: only a direct withdrawal is limited to the requester.
        """
        result = await services.cancel_request(
            db, org_id, request_id, cancelled_by, cascade=cascade
        )
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def check_and_block(
        db: AsyncSession,
        org_id: UUID,
        target_type: str,
        target_id: UUID,
        *,
        require_workflow: bool = False,
    ) -> None:
        """Refuse unless this target has the approval it needs.

        Pass ``require_workflow`` when the target is already known to be under a
        control: a missing workflow then refuses instead of letting the act by.
        """
        await services.check_and_block(
            db, org_id, target_type, target_id, require_workflow=require_workflow
        )

    @staticmethod
    async def consume_approval(
        db: AsyncSession,
        org_id: UUID,
        target_type: str,
        target_id: UUID,
        consumed_by: UUID,
    ) -> bool:
        """Spend the target's newest unconsumed approval, so it authorises one act.

        For a one-shot approval: one grant must not open every later checkout of
        an asset. A target whose approval is a state of the record need not call
        it. Call it after ``check_and_block``, in the caller's transaction: it
        does not commit. Returns whether an approval was spent.
        """
        return await services.consume_approval(
            db, org_id, target_type, target_id, consumed_by
        )

    @staticmethod
    async def find_active_request(
        db: AsyncSession, org_id: UUID, target_type: str, target_id: UUID
    ) -> ApprovalRequestDTO | None:
        """Return the open request (PENDING or IN_PROGRESS) for a target, if any.

        A query, not a guard: to enforce approval use ``check_and_block``.
        """
        result = await services.find_active_request(db, org_id, target_type, target_id)
        if result is None:
            return None
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def get_request(
        db: AsyncSession, org_id: UUID, request_id: UUID
    ) -> ApprovalRequestDTO | None:
        result = await services.get_request(db, org_id, request_id)
        if result is None:
            return None
        return ApprovalRequestDTO.model_validate(result)

    @staticmethod
    async def get_request_enriched(
        db: AsyncSession,
        org_id: UUID,
        request_id: UUID,
        viewer_id: UUID | None = None,
        viewer_has_approve_grant: bool | None = None,
        viewer_has_read_grant: bool | None = None,
    ) -> dict[str, Any] | None:
        """A request with workflow stages, user names and target summary resolved.

        ``viewer_can_decide`` is answered for ``viewer_id`` only when both grants
        are passed too, as the decision door counts them; otherwise it is null.
        """
        return await services.get_request_enriched(
            db,
            org_id,
            request_id,
            viewer_id=viewer_id,
            viewer_has_approve_grant=viewer_has_approve_grant,
            viewer_has_read_grant=viewer_has_read_grant,
        )

    @staticmethod
    async def require_decision_possible_on_target(
        db: AsyncSession,
        org_id: UUID,
        target_type: str,
        target_id: UUID,
        user: UserContextDTO,
    ) -> None:
        """Guard for a target's own approve and reject doors.

        Admits the approve grant, and a person named on the open stage who holds
        the read grant. Anyone else gets the 403 of the generic decision door.
        """
        from .router import require_decision_possible_on_target

        await require_decision_possible_on_target(
            db, org_id, target_type, target_id, user
        )

    @staticmethod
    async def list_requests(
        db: AsyncSession,
        org_id: UUID,
        target_type: str | None = None,
        status: str | None = None,
        target_id: UUID | None = None,
        pending_for_user_id: UUID | None = None,
    ) -> list[ApprovalRequestDTO]:
        results = await services.list_requests(
            db,
            org_id,
            target_type,
            status,
            target_id,
            pending_for_user_id=pending_for_user_id,
        )
        return [ApprovalRequestDTO.model_validate(r) for r in results]

    @staticmethod
    async def notify_rejection_async(
        db: AsyncSession,
        *,
        org_id: UUID,
        doc_id: UUID,
        request_id: UUID,
        requester_id: UUID,
        reason: str | None,
    ) -> None:
        """Tell the requester their request was rejected. Best-effort, never raises."""
        from ._services_notify import notify_rejection_async as _impl

        await _impl(
            db,
            org_id=org_id,
            doc_id=doc_id,
            request_id=request_id,
            requester_id=requester_id,
            reason=reason,
        )

    @staticmethod
    async def notify_approval_async(
        db: AsyncSession,
        *,
        org_id: UUID,
        doc_id: UUID,
        request_id: UUID,
        requester_id: UUID,
        notes: str | None,
    ) -> None:
        """Tell the requester their request was approved. Best-effort, never raises."""
        from ._services_notify import notify_approval_async as _impl

        await _impl(
            db,
            org_id=org_id,
            doc_id=doc_id,
            request_id=request_id,
            requester_id=requester_id,
            notes=notes,
        )


approvals_api = ApprovalsAPI()

__all__ = [
    'approvals_api',
    'ApprovalError',
    'ApprovalRequiredError',
    'TargetDecision',
    'TargetDecisionRefusedError',
    'WorkflowScope',
    'WorkflowScopeCondition',
]
