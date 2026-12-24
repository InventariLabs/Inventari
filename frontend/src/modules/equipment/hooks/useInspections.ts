import { keepPreviousData } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import {
  equipmentInspectionsApi,
  type InspectionPlanInput,
  type InspectionPlanQuery,
  type InspectionRecordForm,
  type InspectionTermQuery,
} from "@/modules/equipment/api/equipment_inspections";

export function useInspectionTerms(query: InspectionTermQuery, enabled = true) {
  return useModuleQuery("equipment", {
    queryKey: queryKeys.equipment.inspections.terms(query),
    queryFn: () => equipmentInspectionsApi.listTerms(query),
    // One asset's terms are never drawn on another asset's card.
    placeholderData: query.item_id ? undefined : keepPreviousData,
    extraEnabled: enabled,
  });
}

/** The failed inspection that holds an asset out of use; undefined otherwise. */
export function useFailedInspection(itemId: string, outOfUse: boolean) {
  const { data } = useInspectionTerms(
    { item_id: itemId, limit: 500 },
    outOfUse && Boolean(itemId),
  );
  return outOfUse ? data?.items.find((term) => term.failed) : undefined;
}

export function useInspectionPlans(query: InspectionPlanQuery, enabled = true) {
  return useModuleQuery("equipment", {
    queryKey: queryKeys.equipment.inspections.plans(query),
    queryFn: () => equipmentInspectionsApi.listPlans(query),
    placeholderData: keepPreviousData,
    extraEnabled: enabled,
  });
}

/** Creates a plan, or saves the one named by `planId`. */
export function useSaveInspectionPlan(planId?: string) {
  const { t } = useTranslation("equipment");
  return useAppMutation(
    (data: InspectionPlanInput) =>
      planId
        ? equipmentInspectionsApi.updatePlan(planId, data)
        : equipmentInspectionsApi.createPlan(data),
    (qc) => {
      invalidation.equipment(qc);
    },
    { errorFallback: t("inspections.plan_save_failed") },
  );
}

/** A recorded result can change an asset's status, so its card is read again. */
export function useRecordInspection() {
  const { t } = useTranslation("equipment");
  return useAppMutation(
    (data: InspectionRecordForm) => equipmentInspectionsApi.record(data),
    (qc) => {
      invalidation.equipment(qc);
    },
    { errorFallback: t("inspections.record_failed") },
  );
}
