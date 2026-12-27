import { useLocationsById } from "@/module-sdk";
import { locationChoiceOf } from "@/modules/warehouse/locationChoices";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";

/**
 * The places a floor screen's lines already name, read by id: their code, and
 * whether anything stands below them. A row's shelf picker searches on its own,
 * over what may hold stock and never a place a module owns.
 */
export function useLineLocations(
  lines: Pick<
    WmsReceiveLine,
    "planned_location_id" | "suggested_location_id" | "target_location_id"
  >[],
) {
  const { byId, isError, error, refetch } = useLocationsById(
    lines.flatMap((line) => [
      line.planned_location_id,
      line.suggested_location_id,
      line.target_location_id,
    ]),
  );
  return {
    choices: [...byId.values()].map(locationChoiceOf),
    tree: { isError, error, refetch },
  };
}
