import { useQuery } from "@tanstack/react-query";

import { useAppMutation } from "@/lib/api/mutationFactory";
import { invalidation } from "@/lib/api/invalidation";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

import {
  approvalsApi,
  type WorkflowCreateInput,
  type WorkflowUpdateInput,
} from "@/modules/approvals/api/approvals";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";

export function useApprovalWorkflows() {
  return useModuleQuery("approvals", {
    queryKey: queryKeys.approvals.workflows,
    queryFn: () => approvalsApi.listWorkflows(),
    // Rows depend on other modules' settings, which never invalidate this key, so
    // re-read on show and focus.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

/**
 * The server's answer to whether a request would land, not the list's
 * (filtered by `approvals:read`). Treat only `false` as "would be refused";
 * `undefined` leaves it to the API.
 */
export function useIsWorkflowConfigured(
  targetType: string,
): boolean | undefined {
  const approvalsEnabled = useEnabledModulesOptional().includes("approvals");
  const { data, isSuccess } = useQuery({
    queryKey: queryKeys.approvals.workflowConfigured(targetType),
    queryFn: () => approvalsApi.getWorkflowConfigured(targetType),
    enabled: approvalsEnabled,
  });
  if (!isSuccess) return undefined;
  return data.configured;
}

export function useCreateWorkflow() {
  return useAppMutation(
    (data: WorkflowCreateInput) => approvalsApi.createWorkflow(data),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.workflows });
    },
  );
}

export function useUpdateWorkflow() {
  return useAppMutation(
    ({ id, data }: { id: string; data: WorkflowUpdateInput }) =>
      approvalsApi.updateWorkflow(id, data),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.workflows });
      // Switching off releases open requests and clears their notices.
      invalidation.notifications(qc);
    },
  );
}

export function useDeleteWorkflow() {
  return useAppMutation(
    (id: string) => approvalsApi.deleteWorkflow(id),
    (qc, _data, id) => {
      // Not the deleted workflow's "waiting" entry: the closing dialog still holds
      // it, and a refetch would 404.
      const waitingKey = queryKeys.approvals.workflowWaiting(id);
      qc.invalidateQueries({
        queryKey: queryKeys.approvals.workflows,
        predicate: (query) =>
          JSON.stringify(query.queryKey) !== JSON.stringify(waitingKey),
      });
      // Switching off releases open requests and clears their notices.
      invalidation.notifications(qc);
    },
  );
}

/** Counted when the dialog opens, so it names real numbers. */
export function useWorkflowWaiting(id: string | null) {
  return useQuery({
    queryKey: queryKeys.approvals.workflowWaiting(id ?? ""),
    queryFn: () => approvalsApi.getWorkflowWaiting(id as string),
    enabled: id !== null,
    // A count read minutes ago is not the count that will be released.
    staleTime: 0,
    gcTime: 0,
  });
}
