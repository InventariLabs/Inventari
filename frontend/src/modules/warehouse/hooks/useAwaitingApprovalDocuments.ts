import {
  useQuery,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import { useCallback } from "react";

import { queryKeys } from "@/hooks/queries/keys";
import { documentsApi } from "@/modules/warehouse/api/documents";

const DEFAULT_LIMIT = 50;

/**
 * Documents awaiting the user's approval. Pass `enabled: false` with approvals
 * off (the endpoint would answer empty). The key always holds offset and limit
 * (0/50), so the badge and page one share a cache entry.
 */
export function useAwaitingApprovalDocuments(options?: {
  enabled?: boolean;
  offset?: number;
  limit?: number;
}) {
  const queryClient = useQueryClient();
  const offset = options?.offset ?? 0;
  const limit = options?.limit ?? DEFAULT_LIMIT;

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.documents.awaitingApproval,
    });
  }, [queryClient]);

  const query = useQuery({
    queryKey: queryKeys.documents.awaitingApprovalPage(offset, limit),
    queryFn: () => documentsApi.listAwaitingMyApproval({ offset, limit }),
    enabled: options?.enabled ?? true,
    staleTime: 15_000,
    refetchOnWindowFocus: "always",
    placeholderData: keepPreviousData,
  });

  return Object.assign(query, { invalidate });
}
