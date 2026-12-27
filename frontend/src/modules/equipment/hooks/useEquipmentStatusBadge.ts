import { equipmentApi } from "@/modules/equipment/api/equipment";
import { queryKeys } from "@/hooks/queries/keys";
import { useLauncherStatusBadge } from "@/modules/shared/hooks/useLauncherStatusBadge";

/**
 * The launcher tile's warranty-alert badge, as far ahead as the module's
 * settings say, so it matches the overview. Null while loading or at zero; a
 * `failed` badge on error.
 */
export function useEquipmentStatusBadge() {
  return useLauncherStatusBadge({
    queryKey: queryKeys.equipment.warrantyBadge,
    queryFn: () => equipmentApi.getWarrantyAlerts(),
    labelKey: "equipment:statusBadge.warrantyAlerts",
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    extractCount: (data) => data.length,
  });
}
