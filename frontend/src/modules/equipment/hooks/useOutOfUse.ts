import { useMemo, useState } from "react";
import type { Item } from "@/types";
import { getEquipmentMeta } from "@/modules/equipment/components/assetUtils";
import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";
import { useFailedInspection } from "@/modules/equipment/hooks/useInspections";

/**
 * What an asset's card shows and offers while a failed inspection holds the
 * asset out of use.
 */
export function useOutOfUse(itemId: string, item: Item | undefined) {
  const failed = useFailedInspection(
    itemId,
    Boolean(item && getEquipmentMeta(item).status === "OUT_OF_USE"),
  );
  const [recording, setRecording] = useState<InspectionTerm | null>(null);
  const record = useMemo(
    () => (failed ? () => setRecording(failed) : undefined),
    [failed],
  );
  return { failed, recording, record, close: () => setRecording(null) };
}
