from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.exceptions import ServiceRejectionError

from .target_types import TargetType


class StageDefinition(BaseModel):
    """One stage of a workflow: its name and the people who decide it.

    An empty ``approver_user_ids`` is an open stage, decided by anyone who
    holds the approve grant.
    """

    # Stored stages may also carry ``role``, a label with no authority; it is
    # neither read nor returned.

    order: int
    label: str
    approver_user_ids: list[UUID] = []


class WorkflowScopeCondition(BaseModel):
    """One filter a module's settings put on what a workflow holds.

    ``document_types``: the types always held. ``value_above``: whatever is worth
    more than ``amount`` in ``currency`` and, with ``unpriced_included``, whatever
    has no value. ``foreign_currency``: whatever is priced in another currency
    than the limit, and so cannot be compared with it.
    """

    kind: Literal['document_types', 'value_above', 'foreign_currency']
    document_types: list[str] = []
    amount: Decimal | None = None
    currency: str | None = None
    unpriced_included: bool = False


class WorkflowScope(BaseModel):
    """What an active workflow for a target type holds.

    ``all`` with no ``required_by_settings``: the module's settings name nothing,
    so the workflow holds everything. ``nothing``: it holds nothing until the
    settings ask. ``required_by_settings`` names the settings that demand an
    approval whatever the workflow.
    """

    holds: Literal['all', 'some', 'nothing']
    conditions: list[WorkflowScopeCondition] = []
    required_by_settings: list[str] = []


class RequesterScope(BaseModel):
    """Whose submissions a workflow holds: everyone, or the people and roles named.

    Role ids are those of the roles list, built-in levels included. Anybody
    else's submission goes through without an approval. ``everyone: false`` with
    nobody named is refused; to hold nobody, switch the workflow off.
    """

    everyone: bool
    user_ids: list[UUID] = []
    role_ids: list[UUID] = []

    @model_validator(mode='after')
    def _names_somebody(self) -> 'RequesterScope':
        if self.everyone and (self.user_ids or self.role_ids):
            raise ServiceRejectionError('approval_requester_scope_everyone_with_names')
        if not self.everyone and not (self.user_ids or self.role_ids):
            raise ServiceRejectionError('approval_requester_scope_names_nobody')
        return self


class RequesterLabel(BaseModel):
    """One person or role a workflow holds, named for the card that lists it."""

    kind: Literal['user', 'role']
    id: UUID
    name: str
    #: A built-in level, whose name the screen translates.
    is_system: bool = False


_EXPECTED_SCOPE_DESCRIPTION = (
    'The scope the switch-on dialog showed: the `scope` of the workflow as '
    'the workflow list returns it. {when} wherever the target type says what '
    'a workflow holds (422 `APPROVAL_SCOPE_REQUIRED`, naming this field, '
    'otherwise), so a script cannot bring a workflow into force under a rule '
    'it never read. The server answers 409 `APPROVAL_SCOPE_CHANGED` when the '
    'live scope differs. Not needed for a target type with no scope '
    'provider, for switching off, or for editing a workflow that is already '
    'on. The scope is readable from the list only, so a client creates the '
    'workflow off, reads its scope, then switches it on.'
)


class WorkflowCreate(BaseModel):
    target_type: TargetType
    name: str = Field(max_length=200)
    stages: list[StageDefinition]
    #: Off by default: whoever switches it on must know what it will hold.
    is_active: bool = False
    #: Whose submissions it holds. No default: the administrator must choose.
    requester_scope: RequesterScope
    #: Save a stage nobody could decide, which is refused otherwise.
    allow_undecidable_stages: bool = False
    expected_scope: WorkflowScope | None = Field(
        default=None,
        description=_EXPECTED_SCOPE_DESCRIPTION.format(
            when='Required with `is_active: true`'
        ),
    )


class WorkflowUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    stages: list[StageDefinition] | None = None
    is_active: bool | None = None
    requester_scope: RequesterScope | None = None
    allow_undecidable_stages: bool = False
    expected_scope: WorkflowScope | None = Field(
        default=None,
        description=_EXPECTED_SCOPE_DESCRIPTION.format(
            when='Required when the update switches an inactive workflow on'
        ),
    )


class WaitingRequestSchema(BaseModel):
    """One open request standing on a workflow, named the way its owner names it."""

    request_id: UUID
    target_type: str
    target_id: UUID
    #: The target's number or name, from the module that owns it.
    label: str


class WorkflowSchema(BaseModel):
    id: UUID
    organization_id: UUID
    target_type: str
    name: str
    stages: list[StageDefinition]
    is_active: bool
    requester_scope: RequesterScope
    created_at: datetime
    updated_at: datetime | None = None
    # Set when the workflow was deleted with history behind it: it is off the
    # list and frozen, and its requests still read it.
    archived_at: datetime | None = None
    # Whether every stage has somebody who could decide it and, if not, why the
    # first one does not. Filled by the list only; ``None`` elsewhere.
    solvable: bool | None = None
    undecidable_reason: str | None = None
    # What the workflow holds, or would once switched on. Filled by the list, for
    # a target type with a scope provider.
    scope: WorkflowScope | None = None
    # The people and roles ``requester_scope`` names. Filled by the list; empty
    # for a workflow that holds everyone.
    requesters: list[RequesterLabel] = []
    # The open requests parked on a dead end. Filled by the list, for dead ends
    # only.
    waiting_requests: list[WaitingRequestSchema] = []

    model_config = ConfigDict(from_attributes=True)


class WorkflowConfigured(BaseModel):
    """Whether a request for this target type would find a workflow with stages.

    When ``false``, a request is refused: no active workflow
    (``APPROVAL_NO_ACTIVE_WORKFLOW``) or one with no stages
    (``APPROVAL_WORKFLOW_NO_STAGES``).
    """

    configured: bool


class WorkflowApprovers(BaseModel):
    """The members of the organization who could decide a stage."""

    #: Could decide a stage that names them.
    user_ids: list[UUID]
    #: Could decide an open stage, which names nobody.
    open_user_ids: list[UUID]


class ApprovalDecisionSchema(BaseModel):
    id: UUID
    stage_order: int
    approver_id: UUID | None = None
    approver_name: str | None = None
    status: str
    notes: str | None = None
    decided_at: datetime | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TargetLineSchema(BaseModel):
    """One line of what is to be approved, in the target's own order."""

    name: str
    quantity: Decimal
    uom_symbol: str | None = None
    unit_price: Decimal | None = None


class ApprovalRequestSchema(BaseModel):
    id: UUID
    organization_id: UUID
    workflow_id: UUID
    target_type: str
    target_id: UUID
    status: str
    current_stage: int
    total_stages: int
    created_by: UUID
    created_by_name: str | None = None
    cancelled_by: UUID | None = None
    cancelled_at: datetime | None = None
    meta_data: dict[str, Any] | None = None
    workflow_stages: list[StageDefinition] | None = None
    decisions: list[ApprovalDecisionSchema] = []
    created_at: datetime
    target_summary: dict[str, Any] | None = None
    # Filled by the single-request read only, for a target type with a lines
    # provider; a page of requests stays light.
    target_lines: list[TargetLineSchema] | None = None
    # Whether the person reading this can decide now. ``None`` when the endpoint
    # names no viewer.
    viewer_can_decide: bool | None = None
    # Whether the current stage has somebody who could decide it and, if not,
    # why. ``None`` for a request that is not waiting on anyone.
    solvable: bool | None = None
    undecidable_reason: str | None = None

    model_config = ConfigDict(from_attributes=True)


class ApproveRequest(BaseModel):
    notes: str | None = None


class RejectRequest(BaseModel):
    notes: str | None = None


class AskForApproval(BaseModel):
    notes: str | None = None


class RequestApproval(BaseModel):
    target_type: str
    target_id: UUID
    meta_data: dict[str, Any] | None = None


class WaitingOnTarget(BaseModel):
    """How many requests of one kind of target wait on a workflow."""

    target_type: str
    count: int


class WorkflowWaiting(BaseModel):
    """What switching a workflow off would release, and what still demands it.

    ``settings_requiring_approval`` names the settings that keep demanding an
    approval of the released items, with no workflow left to carry it out.
    """

    total: int
    waiting: list[WaitingOnTarget]
    settings_requiring_approval: list[str]


class WorkflowDeletionResult(BaseModel):
    """Whether a deleted workflow was removed or archived.

    ``archived`` means requests were raised under it, so it is kept, frozen and
    off the list. ``requests_kept`` counts those requests.
    """

    archived: bool
    requests_kept: int


class DocumentApprovalRequirement(BaseModel):
    """Whether confirming this document would send it to the approval queue."""

    approval_required: bool
    #: ``True`` when the profile sets a value limit and the document has no
    #: value to compare with it, so a screen can say what is missing.
    value_unknown: bool = False
    #: ``False`` with ``approval_required`` means the server refuses the
    #: confirmation: the profile demands an approval no workflow can carry out.
    workflow_configured: bool = False
    #: ``False`` when a request by the person asking would reach a stage nobody
    #: could decide, so confirming would park the document there.
    approval_solvable: bool = True
    #: Why, in the stable codes the approvals module uses for a dead end.
    undecidable_reason: str | None = None
    #: What the stage that nobody can decide is called.
    undecidable_stage: str | None = None
