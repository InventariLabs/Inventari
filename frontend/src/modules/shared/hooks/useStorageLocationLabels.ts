import { useMemo } from "react";
import { useAtPartnerName, useLocationsById } from "@/module-sdk";
import { getStorageLocationPath } from "@/utils/helpers";

/**
 * Names a place by its path, as the pickers do: two shelves called "Shelf 1"
 * under different warehouses would otherwise read as one.
 *
 * The places are looked up by the ids the caller shows, archived ones included,
 * because a row can stand on a shelf since put away. A row whose place cannot
 * be named, or not yet, keeps the name it came with. A place at a partner says
 * so beside its path: its goods are offered to nobody else.
 */
export function useStorageLocationLabels(
  ids: ReadonlyArray<string | null | undefined>,
): (
  id: string | null | undefined,
  fallbackName: string | null | undefined,
) => string | null {
  const { byId } = useLocationsById(ids);
  const atPartner = useAtPartnerName();

  return useMemo(
    () => (id, fallbackName) => {
      const location = id ? byId.get(id) : undefined;
      if (!location) return fallbackName ?? null;
      const path = getStorageLocationPath(location);
      return location.at_partner_name
        ? atPartner(path, location.at_partner_name)
        : path;
    },
    [byId, atPartner],
  );
}
