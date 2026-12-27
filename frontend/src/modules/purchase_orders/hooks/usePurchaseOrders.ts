import { useQuery, useMutation } from "@tanstack/react-query";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { purchaseOrdersApi } from "@/modules/purchase_orders/api/purchase-orders";
import type {
  PurchaseOrder,
  PurchaseOrderCreate,
  PurchaseOrderUpdate,
  PurchaseOrderListParams,
  PurchaseOrderListResponse,
  POSettings,
  POSettingsUpdate,
} from "@/modules/purchase_orders/types/purchase-orders";
import type { TargetApprovalRequest as ApprovalRequest } from "@/lib/moduleRegistry";
import type { LinkedReceipt } from "@/modules/purchase_orders/api/purchase-orders";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

export function usePurchaseOrders(params: PurchaseOrderListParams = {}) {
  const queryParams = {
    ...params,
    limit: params.limit ?? 50,
    offset: params.offset ?? 0,
  };
  return useModuleQuery<PurchaseOrderListResponse>("purchase_orders", {
    queryKey: queryKeys.purchaseOrders.list(queryParams),
    queryFn: () => purchaseOrdersApi.getAll(queryParams),
  });
}

export function usePurchaseOrder(id: string) {
  return useQuery<PurchaseOrder>({
    queryKey: queryKeys.purchaseOrders.detail(id),
    queryFn: () => purchaseOrdersApi.getById(id),
    enabled: Boolean(id),
  });
}

export function useLinkedReceipts(poId: string) {
  return useQuery<LinkedReceipt[]>({
    queryKey: queryKeys.purchaseOrders.linkedReceipts(poId),
    queryFn: () => purchaseOrdersApi.getLinkedReceipts(poId),
    enabled: Boolean(poId),
  });
}

export function usePendingQuantities(
  poId: string,
  enabled: boolean,
): Record<string, string> | undefined {
  const { data } = useQuery<Record<string, string>>({
    queryKey: queryKeys.purchaseOrders.pendingQuantities(poId),
    queryFn: () => purchaseOrdersApi.getPendingQuantities(poId),
    enabled: Boolean(poId) && enabled,
    staleTime: 5_000,
  });
  return data;
}

export function useCreatePurchaseOrder() {
  return useAppMutation<PurchaseOrder, PurchaseOrderCreate>(
    purchaseOrdersApi.create,
    (qc) => {
      invalidation.purchaseOrders(qc);
    },
  );
}

export function useUpdatePurchaseOrder() {
  return useAppMutation<
    PurchaseOrder,
    { id: string; data: PurchaseOrderUpdate }
  >(
    ({ id, data }) => purchaseOrdersApi.update(id, data),
    (qc, _, { id }) => {
      invalidation.purchaseOrders(qc, id);
    },
  );
}

export function useConfirmPurchaseOrder() {
  return useAppMutation<PurchaseOrder, string>(
    purchaseOrdersApi.confirm,
    (qc, _, id) => {
      invalidation.purchaseOrders(qc, id);
      // Confirming can raise an approval request; the order page's card reads that
      // list.
      invalidation.approvals(qc);
    },
  );
}

export function useCancelPurchaseOrder() {
  return useAppMutation<PurchaseOrder, string>(
    purchaseOrdersApi.cancel,
    (qc, _, id) => {
      invalidation.purchaseOrders(qc, id);
      // Cancelling withdraws the open request and marks its notice read.
      invalidation.notifications(qc);
    },
  );
}

export function useClosePurchaseOrder() {
  return useAppMutation<PurchaseOrder, string>(
    purchaseOrdersApi.close,
    (qc, _, id) => {
      invalidation.purchaseOrders(qc, id);
    },
  );
}

export function useSendPoEmail() {
  return useMutation<
    { status: string; message: string },
    Error,
    { poId: string; lang?: string }
  >({
    mutationFn: ({ poId, lang }) => purchaseOrdersApi.sendEmail(poId, lang),
  });
}

export function useDownloadPoPdf() {
  return useMutation<Blob, Error, { poId: string; lang?: string }>({
    mutationFn: ({ poId, lang }) => purchaseOrdersApi.getPdf(poId, lang),
  });
}

export function usePOSettings() {
  return useQuery<POSettings>({
    queryKey: queryKeys.purchaseOrders.settings(),
    queryFn: () => purchaseOrdersApi.getPOSettings(),
  });
}

export function useUpdatePOSettings() {
  return useAppMutation<POSettings, POSettingsUpdate>(
    purchaseOrdersApi.updatePOSettings,
    (qc) => {
      qc.invalidateQueries({
        queryKey: queryKeys.purchaseOrders.settings(),
      });
    },
  );
}

/**
 * Approval requests on purchase orders, under the approvals list's own key:
 * one cache entry, refreshed by `invalidation.approvals`.
 */
export function usePOApprovalRequests() {
  return useModuleQuery("approvals", {
    queryKey: [
      ...queryKeys.approvals.requests,
      "list",
      { target_type: "purchase_order" },
    ] as const,
    queryFn: () => purchaseOrdersApi.listApprovalRequests(),
  });
}

/**
 * Whether a request would land, asked of its own endpoint: the workflow list is
 * filtered by `approvals:read`. `undefined` if unanswerable (loading, error,
 * module off); only `false` means refused.
 */
export function usePOApprovalWorkflowConfigured(): boolean | undefined {
  const approvalsEnabled = useEnabledModulesOptional().includes("approvals");
  const { data, isSuccess } = useQuery({
    queryKey: queryKeys.approvals.workflowConfigured("purchase_order"),
    queryFn: () => purchaseOrdersApi.getApprovalWorkflowConfigured(),
    enabled: approvalsEnabled,
  });
  if (!isSuccess) return undefined;
  return data.configured;
}

/**
 * What confirming would do for this user and whether anyone could decide. Also
 * asked for a parked order, as Request approval is offered again once withdrawn;
 * with a request still open the server answers nothing. `undefined` with
 * approvals off or for later statuses.
 */
export function usePOApprovalRequirement(
  po: Pick<PurchaseOrder, "id" | "status"> | null,
) {
  const approvalsEnabled = useEnabledModulesOptional().includes("approvals");
  const { data } = useQuery({
    queryKey: queryKeys.purchaseOrders.approvalRequirement(po?.id ?? ""),
    queryFn: () => purchaseOrdersApi.getApprovalRequirement(po?.id ?? ""),
    enabled:
      approvalsEnabled &&
      (po?.status === "DRAFT" || po?.status === "PENDING_APPROVAL"),
    staleTime: 15_000,
  });
  return data;
}

export function useRequestPOApproval() {
  return useAppMutation<ApprovalRequest, string>(
    purchaseOrdersApi.requestApproval,
    (qc, _, poId) => {
      invalidation.purchaseOrders(qc, poId);
      // The approval slot reads the shared requests list, so refresh it too.
      invalidation.approvals(qc);
    },
  );
}

export function useApprovePO() {
  return useAppMutation<ApprovalRequest, { poId: string; notes?: string }>(
    ({ poId, notes }) => purchaseOrdersApi.approvePO(poId, notes),
    (qc, _, { poId }) => {
      invalidation.purchaseOrders(qc, poId);
      invalidation.approvals(qc);
    },
  );
}

export function useRejectPO() {
  return useAppMutation<ApprovalRequest, { poId: string; notes?: string }>(
    ({ poId, notes }) => purchaseOrdersApi.rejectPO(poId, notes),
    (qc, _, { poId }) => {
      invalidation.purchaseOrders(qc, poId);
      invalidation.approvals(qc);
    },
  );
}
