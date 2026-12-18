import { useCallback } from "react";
import { useLocationOffer, useLocationsById } from "@/module-sdk";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import type {
  QuarantineHold,
  WarehouseDocument,
  WorkItem,
} from "@/modules/warehouse/types";

/**
 * The places a document form works with, asked of the server one question at
 * a time instead of read from a list of every location: what a stock flow
 * offers (a count and the first two, enough to take the only one there is),
 * and the name of the place the line search is limited to.
 *
 * The pickers search the places themselves; this is only what the form needs
 * to know before the reader opens one.
 */
export function useDocumentPlaces({
  stockLocationId,
}: {
  stockLocationId: string | null | undefined;
}) {
  const offer = useLocationOffer({ purpose: "stock" });
  const { byId: stockPlace } = useLocationsById([stockLocationId]);
  return {
    emptyReason: offer.emptyReason,
    locationsLoaded: offer.total !== undefined,
    onlyLocationId: offer.total === 1 ? (offer.first[0]?.id ?? null) : null,
    stockPlaceName: stockPlace.get(stockLocationId ?? "")?.name,
  };
}

/**
 * Names every place a document's page prints, its two ends and each line's
 * shelves, by path and from one lookup. Returns the function that rewrites
 * the document's place names; a place the lookup has not answered for keeps
 * the name the server sent.
 */
export function useDocumentByPath(doc: WarehouseDocument | undefined) {
  const placeName = useStorageLocationLabels([
    doc?.source_location_id,
    doc?.target_location_id,
    ...(doc?.lines ?? []).flatMap((line) => [
      line.planned_location_id,
      line.executed_location_id,
      line.source_location_id,
    ]),
  ]);
  return useCallback(
    (shown: WarehouseDocument): WarehouseDocument => ({
      ...shown,
      source_location_name: placeName(
        shown.source_location_id,
        shown.source_location_name,
      ),
      target_location_name: placeName(
        shown.target_location_id,
        shown.target_location_name,
      ),
      lines: shown.lines.map((line) => ({
        ...line,
        planned_location_name: placeName(
          line.planned_location_id,
          line.planned_location_name,
        ),
        executed_location_name: placeName(
          line.executed_location_id,
          line.executed_location_name,
        ),
        source_location_name: placeName(
          line.source_location_id,
          line.source_location_name,
        ),
      })),
    }),
    [placeName],
  );
}

/**
 * Names the places of a screen's tasks and quarantine holds by path, from one
 * lookup. A task rewritten by `byPath` says the same place in its sentence,
 * on its shelf line and in the sheet it opens; `holdByPath` does that for a
 * hold's row and its write-off.
 */
export function useTaskPlaces(
  tasks: ReadonlyArray<WorkItem>,
  quarantine?: { items: ReadonlyArray<QuarantineHold> },
) {
  const placeName = useStorageLocationLabels([
    ...tasks.map((task) => task.place_id),
    ...(quarantine?.items ?? []).map((hold) => hold.location_id),
  ]);
  const byPath = useCallback(
    (task: WorkItem): WorkItem => ({
      ...task,
      place: placeName(task.place_id, task.place),
    }),
    [placeName],
  );
  const holdByPath = useCallback(
    (hold: QuarantineHold): QuarantineHold => ({
      ...hold,
      location_name: placeName(hold.location_id, hold.location_name),
    }),
    [placeName],
  );
  return { byPath, holdByPath };
}
