import { useMemo } from "react";
import { useLocationsById } from "@/module-sdk";

/**
 * A location's name by id, asking only for `ids`; an unknown id keeps the name
 * the API sent. Not translated here: the stored name is already localised (see
 * `StorageLocationDeclaration.translations`).
 */
export function useLocationLabel(
  ids: ReadonlyArray<string | null | undefined>,
): (
  locationId: string | null | undefined,
  rawName: string | null | undefined,
) => string | null {
  // `usage: "all"` reaches other modules' and virtual locations, which a row may
  // stand in; pickers take a narrower list. While missing or failed, rows keep
  // the API's name.
  const { byId } = useLocationsById(ids);

  const nameById = useMemo(
    () => new Map([...byId].map(([id, place]) => [id, place.name])),
    [byId],
  );

  return useMemo(
    () => (locationId, rawName) =>
      (locationId ? nameById.get(locationId) : undefined) ?? rawName ?? null,
    [nameById],
  );
}
