import { useAppMutation } from "@/lib/api/mutationFactory";
import { useQuery } from "@tanstack/react-query";
import { documentApprovalApi } from "@/modules/warehouse/api/documents";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";

export function useApproveDocument() {
  return useAppMutation(
    ({ docId, notes }: { docId: string; notes?: string }) =>
      documentApprovalApi.approve(docId, notes),
    (qc, _data, variables) => {
      invalidation.documents(qc, variables.docId);
      invalidation.approvals(qc);
    },
  );
}

export function useRequestDocumentApproval() {
  return useAppMutation(
    ({ docId, notes }: { docId: string; notes?: string }) =>
      documentApprovalApi.requestApproval(docId, notes),
    (qc, _data, variables) => {
      invalidation.documents(qc, variables.docId);
      invalidation.approvals(qc);
    },
  );
}

export function useRejectDocument() {
  return useAppMutation(
    ({ docId, notes }: { docId: string; notes?: string }) =>
      documentApprovalApi.reject(docId, notes),
    (qc, _data, variables) => {
      invalidation.documents(qc, variables.docId);
      invalidation.approvals(qc);
    },
  );
}

export function useTakeBackDocument() {
  return useAppMutation(
    ({ docId }: { docId: string }) => documentApprovalApi.takeBack(docId),
    (qc, _data, variables) => {
      invalidation.documents(qc, variables.docId);
      invalidation.approvals(qc);
    },
  );
}

/**
 * The latest approval request for a document. Pass `enabled: false` with the
 * approvals module off.
 */
export function useDocumentApproval(
  docId: string | undefined,
  options?: { enabled?: boolean },
) {
  const enabled = (options?.enabled ?? true) && Boolean(docId);
  return useQuery({
    queryKey: queryKeys.documents.approval(docId ?? ""),
    queryFn: () => documentApprovalApi.get(docId ?? ""),
    enabled,
    staleTime: 15_000,
  });
}

/**
 * Whether confirming would send the document to approval, asked of the backend
 * so the rule is not defined twice. Pass `enabled: false` with the approvals
 * module off.
 */
export function useDocumentApprovalRequirement(
  docId: string | undefined,
  options?: { enabled?: boolean },
) {
  const enabled = (options?.enabled ?? true) && Boolean(docId);
  return useQuery({
    queryKey: queryKeys.documents.approvalRequirement(docId ?? ""),
    queryFn: () => documentApprovalApi.getRequirement(docId ?? ""),
    enabled,
    staleTime: 15_000,
  });
}
