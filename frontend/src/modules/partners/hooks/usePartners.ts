import { useQueries } from "@tanstack/react-query";
import { useModules } from "@/contexts/ModulesContext";
import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  partnersApi,
  type PartnersListParams,
} from "@/modules/partners/api/partners";
import type { Partner, PartnerCreate, PartnerUpdate } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";

export function usePartners(params?: PartnersListParams) {
  return useModuleQuery("partners", {
    queryKey: [...queryKeys.partners.all, params],
    queryFn: () => partnersApi.list(params),
  });
}

/**
 * One partner by id. Do not look one up in `usePartners()`: it lists the active ones up
 * to a page size, so a deactivated partner or one past the page would be missing.
 */
export function usePartner(
  id: string | null | undefined,
  initialData?: Partner,
) {
  return useModuleQuery("partners", {
    queryKey: queryKeys.partners.detail(id ?? ""),
    queryFn: () => partnersApi.getById(id as string),
    initialData,
    extraEnabled: !!id,
  });
}

/**
 * What stands at the partner's places: still the organization's stock, valued at its
 * own cost, and offered to nobody else.
 */
export function usePartnerStock(id: string) {
  return useModuleQuery("partners", {
    queryKey: queryKeys.partners.stock(id),
    queryFn: () => partnersApi.getStock(id),
  });
}

/**
 * The names of the partners a screen points at. Each is read by id, sharing the cache
 * of `usePartner`, so one past the first page of a list still gets its name. A partner
 * that cannot be read is left out, and the caller shows its fallback.
 */
export function usePartnerNames(
  ids: readonly (string | null | undefined)[],
): Map<string, string> {
  const { isModuleEnabled } = useModules();
  const enabled = isModuleEnabled("partners");
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  return useQueries({
    queries: wanted.map((id) => ({
      queryKey: queryKeys.partners.detail(id),
      queryFn: () => partnersApi.getById(id),
      enabled,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, i) =>
          result.data ? [[wanted[i], result.data.name] as const] : [],
        ),
      ),
  });
}

export function useCreatePartner() {
  return useAppMutation(
    (data: PartnerCreate) => partnersApi.create(data),
    (qc) => {
      invalidation.partners(qc);
    },
  );
}

export function useUpdatePartner() {
  return useAppMutation(
    ({ id, data }: { id: string; data: PartnerUpdate }) =>
      partnersApi.update(id, data),
    (qc) => {
      invalidation.partners(qc);
    },
  );
}

export function useDeactivatePartner() {
  return useAppMutation(
    (id: string) => partnersApi.deactivate(id),
    (qc) => {
      invalidation.partners(qc);
    },
  );
}

export function useActivatePartner() {
  return useAppMutation(
    (id: string) => partnersApi.activate(id),
    (qc) => {
      invalidation.partners(qc);
    },
  );
}

export function useImportPartners() {
  return useAppMutation(
    ({
      file,
      mapping,
      defaultType,
    }: {
      file: File;
      mapping: unknown;
      defaultType: string;
    }) => partnersApi.importPartners(file, mapping, defaultType),
    (qc) => {
      invalidation.partners(qc);
    },
  );
}
