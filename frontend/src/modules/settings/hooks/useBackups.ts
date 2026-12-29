import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { backupsApi, type Backups } from "@/lib/api/admin";
import { useAppMutation } from "@/lib/api/mutationFactory";

const LOOK_AGAIN_MS = 3000;

/** Whether a backup is waiting to be made or being made now. */
export const isBackingUp = (backups: Backups) =>
  backups.is_responding && (backups.is_ordered || backups.is_running);

export function useBackups(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.admin.backups,
    queryFn: () => backupsApi.get(),
    enabled,
    // The backup service works on its own, whatever this browser last saw.
    staleTime: 0,
    refetchInterval: ({ state }) =>
      state.data && isBackingUp(state.data) ? LOOK_AGAIN_MS : false,
  });
}

export function useOrderBackup() {
  return useAppMutation(
    () => backupsApi.order(),
    (queryClient, backups) => {
      queryClient.setQueryData(queryKeys.admin.backups, backups);
    },
  );
}
