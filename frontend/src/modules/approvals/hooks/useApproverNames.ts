import { useCallback, useMemo } from "react";

import { useOrgMembers } from "@/modules/approvals/hooks/useOrgMembers";

/**
 * Names of a stage's approvers; an id the member list does not know is left out,
 * so a caller given no name counts instead.
 */
export function useApproverNames() {
  const { data, isError, error, refetch } = useOrgMembers();
  const byId = useMemo(
    () =>
      new Map((data ?? []).map((u) => [u.id, u.full_name || u.email] as const)),
    [data],
  );
  const namesOf = useCallback(
    (ids: readonly string[]) =>
      ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .join(", "),
    [byId],
  );
  return {
    namesOf,
    error: isError ? error : null,
    retry: () => void refetch(),
  };
}
