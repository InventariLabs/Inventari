import { useCallback } from "react";
import { useLocationOffer, useLocationsById } from "@/module-sdk";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import type {
  QuarantineHold,
  WarehouseDocument,
  WorkItem,
} from "@/modules/warehouse/types";

/**
 * What a document form needs about places before a picker opens (the count and
 * first two offered, the search source's name), asked of the server instead of
 * a list of every location.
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
 * Names every place a document page prints by path, from one lookup; a place
 * not answered yet keeps the server's name.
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

/** The places of a screen's tasks and quarantine holds, by path, from one
 * lookup: `byPath` for a task, `holdByPath` for a hold. */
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
