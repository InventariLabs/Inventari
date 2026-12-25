import { useQuery } from "@tanstack/react-query";
import { usersApi } from "@/lib/api/admin";
import { queryKeys } from "@/hooks/queries/keys";
import { approvalsApi } from "@/modules/approvals/api/approvals";

/**
 * The organization's members, assistants among them: an assistant submits
 * things, so its name has to be found and it can be named as a requester. A
 * picker of people who decide leaves it out.
 */
export function useOrgMembers() {
  return useQuery({
    // Its own entry under the members' key: the list other screens hold under
    // that key is people only.
    queryKey: [...queryKeys.users.orgMembers, "with-assistants"],
    queryFn: () => usersApi.getOrgMembers({ include_assistants: true }),
    staleTime: 30_000,
  });
}

/**
 * Who among the members could decide a stage that names them. Asked only by
 * the picker that names approvers, so a person who cannot see approvals is
 * marked before the save refuses a stage that names only such people.
 */
export function usePeopleWhoCanDecide(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.approvals.workflows, "approvers"],
    queryFn: () => approvalsApi.listPeopleWhoCanDecide(),
    enabled,
    staleTime: 30_000,
  });
}
