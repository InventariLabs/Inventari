import { useLocationsById } from "@/module-sdk";
import { locationChoiceOf } from "@/modules/warehouse/locationChoices";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";

/**
 * The places a floor screen's lines name, and the call that reads them.
 *
 * The shelf picker of a row searches a stock flow's set — what may hold
 * stock, never a place a module owns — so the floor cannot aim a pallet at a
 * server rack the office form would not offer either. The places read here
 * are only the ones the lines already name (their code, whether anything
 * stands below them), by id.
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
