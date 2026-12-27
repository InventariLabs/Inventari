import { useLocationsById } from "@/module-sdk";
import type { WarehouseDocument } from "@/modules/warehouse/types";

/** Where each line of an adjustment corrects stock: a rack count posts lines on
 * different shelves. No other type says it here. */
export function useAdjustmentLinePlaces(document: WarehouseDocument) {
  const adjustment = document.type === "ADJUSTMENT";
  const { byId } = useLocationsById(
    adjustment
      ? document.lines.map((line) => line.target_location_id ?? "")
      : [],
  );
  return (line: WarehouseDocument["lines"][number]): string | null =>
    (adjustment && byId.get(line.target_location_id ?? "")?.name) || null;
}
