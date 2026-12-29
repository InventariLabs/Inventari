import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { queryKeys } from "@/hooks/queries/keys";
import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  requestsApi,
  type GoodsRequestCreate,
} from "@/modules/warehouse/api/requests";

export const REQUESTS_PAGE_SIZE = 20;

/** The reader's own requests, newest first. */
export function useMyRequests(offset: number) {
  return useQuery({
    queryKey: queryKeys.documents.requests(offset),
    queryFn: () => requestsApi.list(offset, REQUESTS_PAGE_SIZE),
  });
}

export function useCreateRequest() {
  const { t } = useTranslation("warehouse");
  return useAppMutation(
    (body: GoodsRequestCreate) => requestsApi.create(body),
    (queryClient) => {
      // A request is a warehouse document: the lists of those change too.
      queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
    },
    { errorFallback: t("requests.sendFailed") },
  );
}
