import { useModuleQuery, useAppMutation } from "@/module-sdk";
import type { QueryClient } from "@tanstack/react-query";

import {
  customerPageApi,
  type CatalogueRowsUpdate,
  type CatalogueThings,
} from "../api/customerPage";
import { queryKeys } from "../queryKeys";

const MODULE = "rentals";

/** How many requests one screenful of a list holds. */
export const REQUESTS_PER_PAGE = 50;

function invalidateRentals(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.rentals.all });
}

export function useRequests(closed: boolean, page = 0) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.rentals.requests(closed, page),
    queryFn: () =>
      customerPageApi.requests({
        closed,
        limit: REQUESTS_PER_PAGE,
        offset: page * REQUESTS_PER_PAGE,
      }),
  });
}

/** One request, for the booking that accepts it. */
export function useRequest(id: string | null) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.rentals.request(id ?? ""),
    queryFn: () => customerPageApi.request(id as string),
    extraEnabled: Boolean(id),
  });
}

export function useRequestAnswer(id: string | null) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.rentals.requestAnswer(id ?? ""),
    queryFn: () => customerPageApi.answer(id as string),
    extraEnabled: Boolean(id),
  });
}

export function useDeclineRequest() {
  return useAppMutation(customerPageApi.decline, invalidateRentals);
}

export function useDeleteRequest() {
  return useAppMutation(customerPageApi.remove, invalidateRentals);
}

export function useCatalogueSettings() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.rentals.catalogueSettings(),
    queryFn: customerPageApi.settings,
  });
}

export function useSaveCatalogueSettings() {
  return useAppMutation(customerPageApi.saveSettings, invalidateRentals);
}

export function useCatalogueThings() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.rentals.catalogueThings(),
    queryFn: customerPageApi.things,
  });
}

export function useUpdateCatalogueThings() {
  return useAppMutation(
    (data: CatalogueRowsUpdate) => customerPageApi.updateThings(data),
    (qc, things: CatalogueThings) => {
      qc.setQueryData(queryKeys.rentals.catalogueThings(), things);
    },
  );
}
