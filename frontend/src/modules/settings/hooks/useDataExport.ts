import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/hooks/queries/keys";
import { dataExportApi } from "@/modules/settings/api/dataExport";
import { useAppMutation } from "@/lib/api/mutationFactory";

const LOOK_AGAIN_MS = 2000;

export function useDataExport() {
  return useQuery({
    queryKey: queryKeys.organization.dataExport,
    queryFn: () => dataExportApi.latest(),
    // A copy expires and another administrator may ask for one.
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? LOOK_AGAIN_MS : false,
  });
}

export function useStartDataExport() {
  return useAppMutation(
    () => dataExportApi.start(),
    (queryClient, job) => {
      queryClient.setQueryData(queryKeys.organization.dataExport, job);
    },
  );
}
