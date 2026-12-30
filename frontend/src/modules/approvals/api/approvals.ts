import type { components } from "@/types/api-generated";
import { api, getEveryPage } from "@/lib/api/client";
import type { WithServerDefaults } from "@/types/request";

export type StageDefinition = components["schemas"]["StageDefinition"];

export type ApprovalWorkflow = components["schemas"]["WorkflowSchema"];

export type ApprovalDecision = components["schemas"]["ApprovalDecisionSchema"];

/** What the target's module says about it; document-only fields are optional. */
export interface ApprovalTargetSummary {
  id: string;
  number: string;
  type?: string | null;
  partner_name: string | null;
  total_value: string | null;
  currency: string | null;
  lines_count: number;
  source_location_name?: string | null;
  target_location_name?: string | null;
  // Document: submitted by the one-step action to be posted, so approving moves
  // the stock at once.
  posts_on_approval?: boolean;
  // equipment_checkout: names the specific unit (`number` is the asset name).
  serial_number?: string | null;
  // purchase_order: the expected delivery; document: the planned day.
  scheduled_date?: string | null;
}

/**
 * The schema with `target_summary` (a free dict on the wire) and
 * `undecidable_reason` (a string) narrowed to what the backend fills.
 */
export type ApprovalRequest = Omit<
  components["schemas"]["ApprovalRequestSchema"],
  "target_summary" | "undecidable_reason"
> & {
  target_summary?: ApprovalTargetSummary | null;
  undecidable_reason?: UndecidableReason | null;
};

/**
 * Why nobody could decide a stage: nobody holds the grant for an open stage, the
 * named people cannot see approvals, or an open stage's only holder is the
 * requester, who may not decide their own.
 */
export type UndecidableReason =
  | "no_approver_in_organization"
  | "named_approvers_cannot_decide"
  | "only_the_requester_can_decide";

export type WorkflowCreate = components["schemas"]["WorkflowCreate"];

export type WorkflowUpdate = components["schemas"]["WorkflowUpdate"];

/** What a caller sends: the unsaid defaults stay the server's, a PATCH leaves what it omits unchanged. */
export type WorkflowCreateInput = WithServerDefaults<
  WorkflowCreate,
  "allow_undecidable_stages" | "is_active"
>;
export type WorkflowUpdateInput = Partial<WorkflowUpdate>;

interface ApprovalRequestListResponse {
  items: ApprovalRequest[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

/** A workflow that already carries decisions is archived, not removed. */
export type WorkflowDeletionResult =
  components["schemas"]["WorkflowDeletionResult"];

/** What switching a workflow off would release, and what still demands approval. */
export type WorkflowWaiting = components["schemas"]["WorkflowWaiting"];

/** Whether a request for this target type would land anywhere. */
export type WorkflowConfigured = components["schemas"]["WorkflowConfigured"];

/**
 * The API's code for a stage nobody could decide: the save offers to go ahead,
 * so it must tell this conflict apart without reading translated text.
 */
export const STAGE_UNSOLVABLE_CODE = "APPROVAL_STAGE_UNSOLVABLE";

/**
 * Targets' own decide routes, which move the target in the same step; the
 * generic stage endpoint would leave a document in PENDING_APPROVAL. The routes
 * are spelled here: importing the warehouse or purchase-order clients would
 * break the build where either module is absent.
 */
export const targetDecisionApi: Record<
  string,
  {
    approve: (targetId: string, notes?: string) => Promise<unknown>;
    reject: (targetId: string, notes?: string) => Promise<unknown>;
  }
> = {
  document: {
    approve: async (id, notes) =>
      (await api.post(`/approvals/documents/${id}/approve`, { notes })).data,
    reject: async (id, notes) =>
      (await api.post(`/approvals/documents/${id}/reject`, { notes })).data,
  },
  purchase_order: {
    approve: async (id, notes) =>
      (await api.post(`/purchase-orders/${id}/approve`, { notes })).data,
    reject: async (id, notes) =>
      (await api.post(`/purchase-orders/${id}/reject`, { notes })).data,
  },
};

export const approvalsApi = {
  listWorkflows: async (): Promise<ApprovalWorkflow[]> => {
    return getEveryPage<ApprovalWorkflow>("/approvals/workflows");
  },

  /**
   * Whether a request would land (an active workflow with a stage). Open to any
   * member without `approvals:read`: a requester may lack it and would get an
   * empty, filtered workflow list.
   */
  getWorkflowConfigured: async (
    targetType: string,
  ): Promise<WorkflowConfigured> => {
    const response = await api.get<WorkflowConfigured>(
      "/approvals/workflows/configured",
      { params: { target_type: targetType } },
    );
    return response.data;
  },

  /**
   * The members who could decide a stage naming them (the save's own test), and
   * those who could decide an open one.
   */
  listPeopleWhoCanDecide: async (): Promise<
    components["schemas"]["WorkflowApprovers"]
  > => {
    const response = await api.get<components["schemas"]["WorkflowApprovers"]>(
      "/approvals/workflows/approvers",
    );
    return response.data;
  },

  createWorkflow: async (
    data: WorkflowCreateInput,
  ): Promise<ApprovalWorkflow> => {
    const response = await api.post<ApprovalWorkflow>(
      "/approvals/workflows",
      data,
    );
    return response.data;
  },

  updateWorkflow: async (
    id: string,
    data: WorkflowUpdateInput,
  ): Promise<ApprovalWorkflow> => {
    const response = await api.patch<ApprovalWorkflow>(
      `/approvals/workflows/${id}`,
      data,
    );
    return response.data;
  },

  getWorkflowWaiting: async (id: string): Promise<WorkflowWaiting> => {
    const response = await api.get<WorkflowWaiting>(
      `/approvals/workflows/${id}/waiting`,
    );
    return response.data;
  },

  deleteWorkflow: async (id: string): Promise<WorkflowDeletionResult> => {
    const response = await api.delete<WorkflowDeletionResult>(
      `/approvals/workflows/${id}`,
    );
    return response.data;
  },

  listRequests: async (params?: {
    target_type?: string;
    status?: string;
    search?: string;
    offset?: number;
    limit?: number;
  }): Promise<ApprovalRequestListResponse> => {
    const response = await api.get<ApprovalRequestListResponse>(
      "/approvals/requests",
      { params },
    );
    return response.data;
  },

  /** Every request of the given states: a queue grouped by who decides cannot
   *  be cut into pages. */
  listEveryRequest: async (params: {
    status: string;
    search?: string;
  }): Promise<ApprovalRequest[]> => {
    return getEveryPage<ApprovalRequest>("/approvals/requests", params);
  },

  getRequest: async (id: string): Promise<ApprovalRequest> => {
    const response = await api.get<ApprovalRequest>(
      `/approvals/requests/${id}`,
    );
    return response.data;
  },

  requestApproval: async (
    targetType: string,
    targetId: string,
  ): Promise<ApprovalRequest> => {
    const response = await api.post<ApprovalRequest>("/approvals/requests", {
      target_type: targetType,
      target_id: targetId,
    });
    return response.data;
  },

  approveStage: async (
    id: string,
    notes?: string,
  ): Promise<ApprovalRequest> => {
    const response = await api.post<ApprovalRequest>(
      `/approvals/requests/${id}/approve`,
      { notes },
    );
    return response.data;
  },

  rejectRequest: async (
    id: string,
    notes?: string,
  ): Promise<ApprovalRequest> => {
    const response = await api.post<ApprovalRequest>(
      `/approvals/requests/${id}/reject`,
      { notes },
    );
    return response.data;
  },

  cancelRequest: async (id: string): Promise<ApprovalRequest> => {
    const response = await api.post<ApprovalRequest>(
      `/approvals/requests/${id}/cancel`,
    );
    return response.data;
  },
};
