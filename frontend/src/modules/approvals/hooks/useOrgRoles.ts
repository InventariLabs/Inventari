import { useQuery } from "@tanstack/react-query";
import { rolesApi } from "@/lib/api/admin";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * GET /api/v1/roles needs SYSTEM_CONFIG_WRITE, so consumers must tolerate a
 * 403 (see `DEFAULT_ROLE_FALLBACK` in ApprovalWorkflowEditor.tsx).
 */
export function useOrgRoles() {
  return useQuery({
    queryKey: queryKeys.users.orgRoles,
    queryFn: () => rolesApi.list(),
    staleTime: 60_000,
    retry: false,
  });
}
