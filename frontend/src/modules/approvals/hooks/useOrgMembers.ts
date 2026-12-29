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

const peopleWhoCanDecide = {
  queryKey: [...queryKeys.approvals.workflows, "approvers"],
  queryFn: () => approvalsApi.listPeopleWhoCanDecide(),
  staleTime: 30_000,
};

/** For the approver picker, to mark people a stage could not rely on. */
export function usePeopleWhoCanDecide(enabled: boolean) {
  return useQuery({
    ...peopleWhoCanDecide,
    select: (people) => people.user_ids,
    enabled,
  });
}

/** How many could decide a stage that names nobody. */
export function useOpenStageDeciderCount(enabled: boolean): number | undefined {
  return useQuery({
    ...peopleWhoCanDecide,
    select: (people) => people.open_user_ids.length,
    enabled,
  }).data;
}
