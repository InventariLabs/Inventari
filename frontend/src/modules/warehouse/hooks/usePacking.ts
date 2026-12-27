import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { queryKeys } from "@/hooks/queries/keys";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { packingApi, type PackingView } from "@/modules/warehouse/api/packing";

/** The dispatch's packages, and what of each line is left to pack. */
export function usePacking(documentId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.documents.packing(documentId),
    queryFn: () => packingApi.get(documentId),
    enabled: enabled && Boolean(documentId),
  });
}

/** One door for every packing write. The answer replaces the cached view; the
 * variable is the write itself, so "open a package, then scan" is one mutation.
 * */
export function usePackingWrite(documentId: string) {
  const { t } = useTranslation("warehouse");
  return useAppMutation(
    (write: () => Promise<PackingView>) => write(),
    (queryClient, view) => {
      queryClient.setQueryData(queryKeys.documents.packing(documentId), view);
    },
    { errorFallback: t("packing.errors.writeFailed") },
  );
}
