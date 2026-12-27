import { useQuery } from "@tanstack/react-query";
import { usersApi } from "@/lib/api/admin";
import { queryKeys } from "@/hooks/queries/keys";
import { approvalsApi } from "@/modules/approvals/api/approvals";

/**
 * Members including assistants, who can submit and be named as requesters;
 * pickers of deciders leave them out.
 */
export function useOrgMembers() {
  return useQuery({
    // Own entry: other screens' list under the members key is people only.
    queryKey: [...queryKeys.users.orgMembers, "with-assistants"],
    queryFn: () => usersApi.getOrgMembers({ include_assistants: true }),
    staleTime: 30_000,
  });
}

/** Only for the approver picker, to mark people a stage could not rely on. */
export function usePeopleWhoCanDecide(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.approvals.workflows, "approvers"],
    queryFn: () => approvalsApi.listPeopleWhoCanDecide(),
    enabled,
    staleTime: 30_000,
  });
}
