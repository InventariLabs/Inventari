import { useLocationsById } from "@/module-sdk";
import type { WarehouseDocument } from "@/modules/warehouse/types";

/**
 * Where each line of an adjustment corrects the stock. A count of a rack posts
 * one adjustment whose lines stand on different shelves, so the header's one
 * place cannot tell them apart. No other document type says it here.
 */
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
