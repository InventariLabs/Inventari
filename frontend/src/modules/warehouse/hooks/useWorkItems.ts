import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { usersApi } from "@/lib/api/admin";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { invalidation } from "@/lib/api/invalidation";
import { documentsApi } from "@/modules/warehouse/api/documents";
import type { WorkItem } from "@/modules/warehouse/types";
import { useQueuedSearchParams } from "@/module-sdk";

/** Give a task to a person, or nobody. With `onlyIfUnassigned` a task somebody
 * took first is refused, not taken from them. */
export function useAssignWorkItem() {
  return useAppMutation(
    (vars: {
      sourceKind: string;
      sourceId: string;
      assigneeId: string | null;
      onlyIfUnassigned?: boolean;
    }) =>
      documentsApi.assignWorkItem(
        vars.sourceKind,
        vars.sourceId,
        vars.assigneeId,
        { onlyIfUnassigned: vars.onlyIfUnassigned },
      ),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

/** Begin the count a due schedule asks for. */
export function useStartCount() {
  return useAppMutation(documentsApi.startCount, (qc) => {
    invalidation.documents(qc);
  });
}

/** Add a task of your own to the list. */
export function useCreateCustomWorkItem() {
  return useAppMutation(documentsApi.createCustomWorkItem, (qc) => {
    invalidation.documents(qc);
  });
}

/** Tick a custom task off. */
export function useSetCustomWorkItemDone() {
  return useAppMutation(
    (vars: { id: string; done: boolean }) =>
      documentsApi.setCustomWorkItemDone(vars.id, vars.done),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

/** Remove a custom task. */
export function useDeleteCustomWorkItem() {
  return useAppMutation(documentsApi.deleteCustomWorkItem, (qc) => {
    invalidation.documents(qc);
  });
}

/** This week's measures for the strip above the work board. */
export function useWorkMeasures(refetchInterval?: number) {
  return useModuleQuery("warehouse", {
    queryKey: [...queryKeys.documents.all, "work-measures"],
    queryFn: documentsApi.workMeasures,
    refetchInterval,
  });
}

/** Put away goods waiting in a receiving area. */
export function usePutAwayWorkItem(errorFallback: string) {
  return useAppMutation(
    documentsApi.putAwayWorkItem,
    (qc) => {
      invalidation.documents(qc);
      invalidation.storages(qc);
    },
    { errorFallback },
  );
}

/** The reserve move a replenishment alert proposes, with its lines prepared. */
export function useReplenishmentProposal(ruleId: string) {
  return useModuleQuery("warehouse", {
    queryKey: queryKeys.documents.replenishmentProposal(ruleId),
    queryFn: () => documentsApi.getReplenishmentProposal(ruleId),
  });
}

/** Post the proposed reserve move — the one-step transfer it prepared. */
export function usePostReplenishmentProposal() {
  return useAppMutation(documentsApi.postReplenishmentProposal, (qc) => {
    invalidation.documents(qc);
    invalidation.storages(qc);
    // The replenishment screen's own cache would keep offering the alert.
    qc.invalidateQueries({
      queryKey: queryKeys.purchaseOrders.replenishmentAlerts(),
    });
  });
}

/** Opens the task the address names (the board links here), then drops the
 * parameter. A task past the loaded page is found by `loadAll`. */
export function useOpenReplenishmentLink(
  tasks: WorkItem[],
  total: number,
  onOpen: (item: WorkItem) => void,
  loadAll: () => void,
) {
  const [searchParams, writeParams] = useQueuedSearchParams();
  const replenishId = searchParams.get("replenish");
  useEffect(() => {
    if (!replenishId) return;
    const task = tasks.find(
      (row) =>
        row.source_kind === "replenishment" && row.source_id === replenishId,
    );
    if (!task) {
      if (tasks.length < total) loadAll();
      return;
    }
    onOpen(task);
    writeParams((next) => next.delete("replenish"));
  }, [replenishId, tasks, total, writeParams, onOpen, loadAll]);
}

/**
 * Who a task can be given to, by the grant its action needs. The cache holds
 * full member records, the shape other readers of this key expect, so the
 * `{ id, name }` view is made here. Nobody is offered until holders are known,
 * and a failure of either call is reported.
 */
export function useAssignableMembers(enabled: boolean) {
  const members = useQuery({
    queryKey: queryKeys.users.orgMembers,
    queryFn: () => usersApi.getOrgMembers(),
    enabled,
    staleTime: 30_000,
  });
  const holders = useQuery({
    queryKey: [...queryKeys.documents.all, "work-item-assignees"],
    queryFn: documentsApi.workItemAssignees,
    enabled,
    staleTime: 30_000,
  });
  const named = useMemo(() => {
    if (!members.data) return undefined;
    const byId = new Map(
      members.data.map((member) => [
        member.id,
        member.full_name || member.email,
      ]),
    );
    return byId;
  }, [members.data]);
  const byPermission = useMemo(() => {
    if (!named || !holders.data) return undefined;
    return Object.fromEntries(
      Object.entries(holders.data.byPermission).map(([grant, ids]) => [
        grant,
        ids
          .filter((id) => named.has(id))
          .map((id) => ({ id, name: named.get(id) ?? id })),
      ]),
    );
  }, [named, holders.data]);
  const data = useMemo(() => {
    if (!named || !holders.data) return undefined;
    const allowed = new Set(holders.data.userIds);
    return [...named.entries()]
      .filter(([id]) => allowed.has(id))
      .map(([id, name]) => ({ id, name }));
  }, [named, holders.data]);
  return {
    data,
    byPermission,
    isError: members.isError || holders.isError,
  };
}
